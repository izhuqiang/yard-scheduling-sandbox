from datetime import datetime
from typing import Annotated, Literal
from pydantic import BaseModel, ConfigDict, Field, model_validator

Minute = Annotated[int, Field(ge=0, le=10080)]
Id = Annotated[str, Field(min_length=1, max_length=64)]


class Model(BaseModel):
    model_config = ConfigDict(extra="forbid")


class Vehicle(Model):
    id: Id
    eta: Minute
    target: Minute
    deadline: Minute | None = None
    location: Literal["gate", "service"] = "gate"
    role: Literal["fleet", "partner"] = "fleet"
    priority: int = 0
    added: bool = False


class Resource(Model):
    id: Id
    kind: Literal["bay", "crew"]
    windows: list[tuple[Minute, Minute]]


class Job(Model):
    id: Id
    name: str
    vehicles: list[Id] = Field(min_length=1)
    duration: int = Field(gt=0, le=10080)
    bays: list[Id] = Field(min_length=1)
    crews: list[Id] = Field(min_length=1)
    assigned_crew: Id | None = None
    after: list[Id] = []
    # Additional precedence edges used only by the fixed-order rule.
    baseline_after: list[Id] = []


class Slot(Model):
    job: Id
    start: Minute
    bay: Id
    crew: Id
    locked: bool = False


class Scenario(Model):
    name: str = Field(min_length=1)
    origin: datetime
    horizon: int = Field(default=480, ge=1, le=10080)
    now: Minute = 0
    capacity: int = Field(default=1, ge=0)
    travel: Minute = 8
    vehicles: list[Vehicle] = Field(min_length=1, max_length=100)
    resources: list[Resource] = Field(min_length=2, max_length=150)
    jobs: list[Job] = Field(min_length=1, max_length=300)
    original: list[Slot] = []
    # Actual upstream releases supplied with an advanced snapshot.
    releases: dict[str, Minute] = {}

    @model_validator(mode="after")
    def references(self):
        def index(items):
            keyed = {x.id: x for x in items}
            if len(keyed) != len(items):
                raise ValueError("同类对象 ID 重复")
            return keyed

        cars, res, jobs = map(index, (self.vehicles, self.resources, self.jobs))
        if self.now > self.horizon:
            raise ValueError("扰动超出场景时间窗")
        served = set()
        for r in self.resources:
            last = 0
            for a, b in r.windows:
                if a < last or a >= b or b > self.horizon:
                    raise ValueError(f"{r.id} 的开放区间无效")
                last = b
        for j in self.jobs:
            if j.assigned_crew is not None and j.assigned_crew not in j.crews:
                raise ValueError(f"{j.id} 指派的班组不具备作业资质")
            for ids, allowed in [
                (j.vehicles, cars),
                (j.bays, {r.id for r in res.values() if r.kind == "bay"}),
                (j.crews, {r.id for r in res.values() if r.kind == "crew"}),
                (j.after + j.baseline_after, jobs),
            ]:
                if len(set(ids)) != len(ids) or not set(ids).issubset(allowed):
                    raise ValueError(f"{j.id} 存在重复或无效引用：{ids}")
            served.update(j.vehicles)
        if served != set(cars):
            raise ValueError("每辆车至少关联一项作业")
        pending = {j.id: set(j.after + j.baseline_after) for j in self.jobs}
        while pending:
            ready = {k for k, v in pending.items() if not v}
            if not ready:
                raise ValueError("工序前置关系有环")
            pending = {k: v - ready for k, v in pending.items() if k not in ready}
        if len({a.job for a in self.original}) != len(self.original):
            raise ValueError("原计划作业重复")
        for a in self.original:
            j = jobs.get(a.job)
            if not j or a.bay not in j.bays or a.crew not in j.crews:
                raise ValueError(f"原计划分配无效：{a.job}")
            if (a.locked or a.start <= self.now) and j.assigned_crew not in (
                None,
                a.crew,
            ):
                raise ValueError(f"{a.job} 已冻结，不能更换班组")
        for car, release in self.releases.items():
            if (
                car not in cars
                or cars[car].location != "service"
                or not cars[car].eta <= release <= self.now
            ):
                raise ValueError("服务区实际放行记录无效")
        return self

    def frozen(self):
        return {a.job: a for a in self.original if a.locked or a.start <= self.now}


class Delay(Model):
    type: Literal["eta"]
    vehicle: Id
    eta: Minute


class Insert(Model):
    type: Literal["insert"]
    vehicles: list[Vehicle] = Field(min_length=1)
    jobs: list[Job] = Field(min_length=1)


class DispatchCrew(Model):
    type: Literal["crew"]
    job: Id
    crew: Id | None


class Request(Model):
    snapshot_id: str
    basis_run: str | None = None
    basis_plan: Literal["B", "C"] = "C"
    changes: list[Delay | Insert | DispatchCrew] = []
    at: Minute | None = None
    weight: float = Field(default=0.5, ge=0, le=1)
    seconds: float = Field(default=5, gt=0, le=60)
    cutoff: Minute | None = None


def derive(base, request):
    s = base.model_copy(deep=True)
    if request.at is not None:
        if request.at < s.now:
            raise ValueError("扰动时间不能早于快照")
        s.now = request.at
    for change in request.changes:
        if isinstance(change, Delay):
            car = next((v for v in s.vehicles if v.id == change.vehicle), None)
            if car is None:
                raise ValueError("车辆不存在")
            busy = {
                v
                for j in s.jobs
                if j.id in s.frozen() and s.frozen()[j.id].start <= s.now
                for v in j.vehicles
            }
            if (
                car.id in busy
                or car.id in s.releases
                or car.eta < s.now
                or change.eta < s.now
            ):
                raise ValueError("已发生的到达或开工时间不可修改")
            car.eta = change.eta
        elif isinstance(change, DispatchCrew):
            job = next((j for j in s.jobs if j.id == change.job), None)
            if job is None:
                raise ValueError("作业不存在")
            if job.id in s.frozen():
                raise ValueError(f"{job.id} 已开工或已锁定，不能修改派工")
            job.assigned_crew = change.crew
        else:
            if any(v.eta < s.now for v in change.vehicles):
                raise ValueError("新增车辆 ETA 早于扰动时间")
            s.vehicles.extend(
                v.model_copy(update={"added": True}) for v in change.vehicles
            )
            s.jobs.extend(change.jobs)
    return Scenario.model_validate(s.model_dump())
