from collections import defaultdict
import simpy
from .scheduling import arrival


def simulate(scene, slots, releases, cutoff, fixed=False):
    """Replay requests against independent resource, arrival and precedence state."""
    jobs = {j.id: j for j in scene.jobs}
    resources = {r.id: r for r in scene.resources}
    cars = {v.id: v for v in scene.vehicles}
    calendar, events = [], []
    expected = {
        v.id: {j.id for j in scene.jobs if v.id in j.vehicles} for v in scene.vehicles
    }
    allocated, completed = {}, set()
    arrived, at_service = set(), set()
    done_by_car = defaultdict(set)
    actual = []
    env = simpy.Environment()
    deviation = None
    frozen = scene.frozen()

    def emit(car, place, action, job=None, end=None):
        events.append(
            dict(
                time=env.now,
                seq=len(events),
                vehicle=car,
                location=place,
                action=action,
                job=job,
                end=end,
            )
        )

    for v in scene.vehicles:
        if v.location == "service":
            r = releases[v.id]
            if r > v.eta:
                calendar.extend([(v.eta, 2, "park", v.id), (r, 1, "release", v.id)])
            if scene.travel:
                calendar.append((r, 3, "drive", v.id))
        calendar.append((arrival(scene, v, releases), 4, "arrive", v.id))
    allocations = {a.job: a for a in slots}
    for a in slots:
        calendar.extend(
            [
                (a.start, 5, "start", a.job),
                (a.start + jobs[a.job].duration, 0, "finish", a.job),
            ]
        )

    def replay():
        nonlocal deviation
        for t, _, action, key in sorted(calendar):
            yield env.timeout(t - env.now)
            if action == "park":
                if len(at_service) >= scene.capacity:
                    deviation = f"{t} 分 · 服务区容量超限：{key}"
                    return
                at_service.add(key)
                emit(key, "service", "park")
            elif action == "release":
                at_service.discard(key)
            elif action == "drive":
                emit(key, "road", "drive", end=t + scene.travel)
            elif action == "arrive":
                arrived.add(key)
                emit(key, "gate", "queue")
            else:
                j, a = jobs[key], allocations[key]
                keys = [
                    ("bay", a.bay),
                    ("crew", a.crew),
                    *(("car", v) for v in j.vehicles),
                ]
                if action == "start":
                    historical = key in frozen and t <= scene.now
                    prerequisites = j.after + (
                        j.baseline_after if fixed and not historical else []
                    )
                    reason = next(
                        (str(k) + " 被占用" for k in keys if k in allocated), None
                    )
                    if not set(prerequisites) <= completed:
                        reason = "前置作业未完成"
                    if not set(j.vehicles) <= arrived:
                        reason = "车辆尚未到齐"
                    if a.bay not in j.bays or a.crew not in j.crews:
                        reason = "资源资质不匹配"
                    if j.assigned_crew and a.crew != j.assigned_crew:
                        reason = "与人工指派班组不符"
                    if key in frozen and (t, a.bay, a.crew) != (
                        frozen[key].start,
                        frozen[key].bay,
                        frozen[key].crew,
                    ):
                        reason = "冻结作业被移动"
                    if key not in frozen and t < scene.now:
                        reason = "新计划早于扰动时刻"
                    if any(
                        not any(
                            x <= t and t + j.duration <= y
                            for x, y in (resources[r].windows if r in resources else [])
                        )
                        for r in [a.bay, a.crew]
                    ):
                        reason = "超出资源日历"
                    if any(
                        cars[v].deadline is not None
                        and t + j.duration > cars[v].deadline
                        for v in j.vehicles
                    ):
                        reason = "超出硬截止"
                    if reason:
                        deviation = f"{t} 分 · {key}：{reason}"
                        return
                    for k in keys:
                        allocated[k] = key
                    actual.append(
                        dict(
                            **a.model_dump(),
                            end=t + j.duration,
                            name=j.name,
                            vehicles=j.vehicles,
                        )
                    )
                    for v in j.vehicles:
                        emit(v, a.bay, "work", key, t + j.duration)
                else:
                    for k in keys:
                        allocated.pop(k)
                    completed.add(key)
                    for v in j.vehicles:
                        done_by_car[v].add(key)
                        finished = done_by_car[v] == expected[v]
                        emit(
                            v,
                            "exit" if finished else "yard",
                            "depart" if finished else "wait",
                            key,
                        )

    env.process(replay())
    env.run()
    return actual, events, deviation


def summarize(scene, actual, events, window):
    previous = {a.job: a for a in scene.original}
    rows, totals = [], defaultdict(int)
    changed_cars = set()
    shift = 0
    for a in actual:
        old = previous.get(a["job"])
        if old and (a["start"], a["crew"], a["bay"]) != (old.start, old.crew, old.bay):
            shift += abs(a["start"] - old.start)
            changed_cars.update(a["vehicles"])
    for v in scene.vehicles:
        stream = [e for e in events if e["vehicle"] == v.id]
        waiting = dict(service=0, gate=0, yard=0)
        depart = None
        for i, e in enumerate(stream):
            if e["action"] == "depart":
                depart = e["time"]
            if e["location"] in waiting:
                until = stream[i + 1]["time"] if i + 1 < len(stream) else window
                waiting[e["location"]] += max(0, min(window, until) - e["time"])
        for k, n in waiting.items():
            totals[k] += n
        finished = depart is not None and depart <= window
        late = max(0, depart - v.target) if finished else 0
        totals["delay"] += late
        totals["max_delay"] = max(totals["max_delay"], late)
        totals["departed"] += finished
        rows.append(
            dict(
                id=v.id,
                eta=v.eta,
                target=v.target,
                role=v.role,
                added=v.added,
                departure=depart,
                wait=sum(waiting.values()),
                waiting=waiting,
                changed=v.id in changed_cars,
                jobs=[a for a in actual if v.id in a["vehicles"]],
            )
        )
    utilization = {}
    for r in scene.resources:
        if r.kind == "bay":
            available = sum(max(0, min(window, b) - a) for a, b in r.windows)
            used = sum(
                max(0, min(window, a["end"]) - a["start"])
                for a in actual
                if a["bay"] == r.id
            )
            utilization[r.id] = round(used / available, 3) if available else None
    metrics = dict(
        totals,
        wait=sum(totals[k] for k in ("service", "gate", "yard")),
        unfinished=len(rows) - totals["departed"],
        operations=sum(a["end"] <= window for a in actual),
        utilization=utilization,
        changed=sum(r["changed"] and not r["added"] for r in rows),
        added=sum(r["added"] for r in rows),
        shift=shift,
    )
    return metrics, rows
