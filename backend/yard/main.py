import asyncio
import json
from concurrent.futures import ProcessPoolExecutor
from contextlib import asynccontextmanager
from datetime import datetime, timezone
from uuid import uuid4
from typing import Literal
from fastapi import FastAPI, HTTPException, Query
from fastapi.staticfiles import StaticFiles
from sqlalchemy import select
from .domain import Request, Scenario, Slot, derive
from .storage import ROOT, assignments, connect, events, plans, runs, snapshots
from .worker import compute


async def consume(app):
    db = app.state.db
    while True:
        key, scenario, req = await app.state.queue.get()
        try:
            with db.begin() as c:
                c.execute(
                    runs.update().where(runs.c.id == key).values(status="running")
                )
            result = await asyncio.get_running_loop().run_in_executor(
                app.state.pool, compute, scenario, req.weight, req.seconds, req.cutoff
            )
            with db.begin() as c:
                for label, plan in result["plans"].items():
                    stream, slots = plan.pop("events"), plan.pop("assignments")
                    pid = c.execute(
                        plans.insert().values(run=key, label=label, summary=plan)
                    ).inserted_primary_key[0]
                    if stream:
                        c.execute(
                            events.insert(), [dict(plan=pid, **e) for e in stream]
                        )
                    if slots:
                        c.execute(
                            assignments.insert(),
                            [
                                dict(
                                    plan=pid,
                                    **{
                                        k: a[k]
                                        for k in ("job", "start", "end", "bay", "crew")
                                    },
                                )
                                for a in slots
                            ],
                        )
                c.execute(
                    runs.update()
                    .where(runs.c.id == key)
                    .values(status="done", window=result["window"])
                )
        except Exception as exc:
            with db.begin() as c:
                c.execute(
                    runs.update()
                    .where(runs.c.id == key)
                    .values(status="failed", error=str(exc))
                )
        finally:
            app.state.queue.task_done()


@asynccontextmanager
async def lifespan(app):
    app.state.db = connect()
    with app.state.db.begin() as c:
        c.execute(
            runs.update()
            .where(runs.c.status.in_(["running", "queued"]))
            .values(status="interrupted")
        )
    app.state.pool = ProcessPoolExecutor(1)
    app.state.queue = asyncio.Queue(32)
    runner = asyncio.create_task(consume(app))
    try:
        yield
    finally:
        runner.cancel()
        await asyncio.gather(runner, return_exceptions=True)
        app.state.pool.shutdown(cancel_futures=True)
        app.state.db.dispose()


app = FastAPI(title="场站动态排程沙盘", lifespan=lifespan)


def get_row(c, table, key):
    row = c.execute(select(table).where(table.c.id == key)).mappings().first()
    if not row:
        raise HTTPException(404, "记录不存在")
    return dict(row)


@app.get("/api/examples")
def examples():
    return {
        p.stem: json.loads(p.read_text(encoding="utf-8"))
        for p in sorted((ROOT / "scenarios").glob("*.json"))
    }


@app.post("/api/scenarios", status_code=201)
def create_scenario(scene: Scenario):
    key = uuid4().hex
    with app.state.db.begin() as c:
        c.execute(snapshots.insert().values(id=key, data=scene.model_dump(mode="json")))
    return {"id": key}


@app.get("/api/scenarios/{key}")
def scenario(key: str):
    with app.state.db.connect() as c:
        return get_row(c, snapshots, key)


@app.post("/api/runs", status_code=202)
async def submit(req: Request):
    if app.state.queue.full():
        raise HTTPException(429, "推演队列已满")
    with app.state.db.begin() as c:
        base = get_row(c, snapshots, req.snapshot_id)
        try:
            source = Scenario.model_validate(base["data"])
            if req.basis_run:
                previous = get_row(c, runs, req.basis_run)
                if (
                    req.at is None
                    or previous["snapshot"] != req.snapshot_id
                    or previous["status"] != "done"
                    or req.at > previous["window"]
                ):
                    raise ValueError("请选择同一快照中已完成推演的有效时刻")
                summary = c.execute(
                    select(plans.c.summary).where(
                        plans.c.run == req.basis_run, plans.c.label == req.basis_plan
                    )
                ).scalar_one()
                if not summary["available"]:
                    raise ValueError("所选方案无法作为已执行计划")
                locks = {a.job for a in source.original if a.locked}
                prior = {a["job"]: a for row in summary["rows"] for a in row["jobs"]}
                source.original = [
                    Slot(
                        job=k,
                        start=a["start"],
                        crew=a["crew"],
                        bay=a["bay"],
                        locked=k in locks,
                    )
                    for k, a in prior.items()
                ]
                source.releases = {
                    v: r for v, r in summary["releases"].items() if r <= req.at
                }
            scene = derive(source, req)
        except ValueError as e:
            raise HTTPException(422, str(e)) from e
        snapshot, key = req.snapshot_id, uuid4().hex
        data = scene.model_dump(mode="json")
        if req.changes or req.at is not None:
            snapshot = uuid4().hex
            c.execute(
                snapshots.insert().values(
                    id=snapshot, parent=req.snapshot_id, data=data
                )
            )
        c.execute(
            runs.insert().values(
                id=key,
                snapshot=snapshot,
                created=datetime.now(timezone.utc).isoformat(),
                params=dict(**req.model_dump(), rule_version="fifo-1"),
                status="queued",
            )
        )
    app.state.queue.put_nowait((key, data, req))
    return {"id": key, "snapshot_id": snapshot}


@app.get("/api/runs")
def history():
    with app.state.db.connect() as c:
        q = (
            select(
                runs.c.id,
                runs.c.status,
                runs.c.created,
                runs.c.params,
                snapshots.c.data["name"].as_string().label("name"),
            )
            .join(snapshots, runs.c.snapshot == snapshots.c.id)
            .order_by(runs.c.created.desc())
            .limit(100)
        )
        return list(c.execute(q).mappings())


@app.get("/api/runs/{key}")
def run(key: str):
    with app.state.db.connect() as c:
        data = get_row(c, runs, key)
        data["outcomes"] = {
            p.label: p.summary["status"]
            for p in c.execute(
                select(plans.c.label, plans.c.summary).where(plans.c.run == key)
            )
        }
        return data


@app.get("/api/runs/{key}/comparison")
def comparison(key: str):
    with app.state.db.connect() as c:
        job = get_row(c, runs, key)
        if job["status"] != "done":
            raise HTTPException(409, "推演结果尚未就绪")
        return dict(
            window=job["window"],
            plans={
                p.label: p.summary
                for p in c.execute(
                    select(plans.c.label, plans.c.summary).where(plans.c.run == key)
                )
            },
        )


@app.get("/api/runs/{key}/events")
def stream(
    key: str,
    plan: Literal["B", "C"],
    start: int = Query(0, ge=0),
    end: int = Query(10080, ge=0),
):
    with app.state.db.connect() as c:
        job = get_row(c, runs, key)
        if job["status"] != "done":
            raise HTTPException(409, "推演结果尚未就绪")
        q = (
            select(events)
            .join(plans)
            .where(
                plans.c.run == key,
                plans.c.label == plan,
                events.c.time.between(start, end),
            )
            .order_by(events.c.time, events.c.seq)
        )
        return [
            {k: v for k, v in row.items() if k not in ("id", "plan")}
            for row in c.execute(q).mappings()
        ]


dist = ROOT / "frontend" / "dist"
if dist.is_dir():
    app.mount("/", StaticFiles(directory=dist, html=True), name="console")
