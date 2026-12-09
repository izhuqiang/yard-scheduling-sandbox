from collections import defaultdict
from ortools.sat.python import cp_model
from .domain import Slot


def arrival(scene, vehicle, releases):
    if vehicle.location == "gate":
        return vehicle.eta
    return releases[vehicle.id] + scene.travel


def direct_releases(scene):
    return {
        v.id: scene.releases.get(v.id, max(v.eta, scene.now))
        for v in scene.vehicles
        if v.location == "service"
    }


def baseline(scene):
    cars = {v.id: v for v in scene.vehicles}
    jobs = {j.id: j for j in scene.jobs}
    windows = {r.id: r.windows for r in scene.resources}
    releases = direct_releases(scene)
    occupied = defaultdict(list)
    assigned = {}
    blocked = []

    def reserve(j, slot):
        assigned[j.id] = slot
        for key in [
            ("bay", slot.bay),
            ("crew", slot.crew),
            *(("car", v) for v in j.vehicles),
        ]:
            occupied[key].append((slot.start, slot.start + j.duration))

    frozen = scene.frozen()
    for key, slot in frozen.items():
        reserve(jobs[key], slot)
    todo = [j for j in scene.jobs if j.id not in assigned]
    while todo:
        ready = [
            j for j in todo if all(p in assigned for p in j.after + j.baseline_after)
        ]
        if not ready:
            blocked.extend(
                {
                    "job": j.id,
                    "reason": "前置作业未排入："
                    + "、".join(j.after + j.baseline_after),
                }
                for j in todo
            )
            break

        def rank(j):
            return (
                max(arrival(scene, cars[v], releases) for v in j.vehicles),
                -max(cars[v].priority for v in j.vehicles),
                min(j.vehicles),
                j.id,
            )

        job = min(ready, key=rank)
        todo.remove(job)
        earliest = max(
            [
                scene.now,
                *(arrival(scene, cars[v], releases) for v in job.vehicles),
                *(
                    assigned[p].start + jobs[p].duration
                    for p in job.after + job.baseline_after
                ),
            ]
        )
        latest = min(
            [
                scene.horizon,
                *(
                    cars[v].deadline
                    for v in job.vehicles
                    if cars[v].deadline is not None
                ),
            ]
        )
        # A future commitment can also impose an upper bound on its predecessors.
        for other in scene.jobs:
            prior_order = (
                other.after
                if other.id in frozen and assigned[other.id].start <= scene.now
                else other.after + other.baseline_after
            )
            if other.id in assigned and job.id in prior_order:
                latest = min(latest, assigned[other.id].start)
        best = None
        for bay in job.bays:
            for crew in [job.assigned_crew] if job.assigned_crew else job.crews:
                busy = sorted(
                    occupied["bay", bay]
                    + occupied["crew", crew]
                    + [span for v in job.vehicles for span in occupied["car", v]]
                )
                for a, b in windows[bay]:
                    for c, d in windows[crew]:
                        t, end = max(a, c, earliest), min(b, d, latest)
                        for x, y in busy:
                            if x >= t + job.duration:
                                break
                            if y > t:
                                t = y
                        if t + job.duration <= end:
                            choice = (t, bay, crew)
                            best = min(best, choice) if best else choice
        if best:
            t, bay, crew = best
            reserve(job, Slot(job=job.id, start=t, bay=bay, crew=crew))
        else:
            blocked.append(
                {
                    "job": job.id,
                    "reason": "可用时段或截止时间不足："
                    + " / ".join(job.bays + job.crews),
                }
            )
    return (
        "partial" if blocked else "feasible",
        list(assigned.values()),
        releases,
        blocked,
    )


def optimize(scene, weight, seconds):
    m = cp_model.CpModel()
    H = scene.horizon
    intervals = defaultdict(list)
    starts, ends, choices = {}, {}, {}
    cars = {v.id: v for v in scene.vehicles}
    release, gate, stays = {}, {}, []
    for v in scene.vehicles:
        if v.location == "gate":
            gate[v.id] = v.eta
            continue
        r = m.new_int_var(0, H, f"release_{v.id}")
        wait = m.new_int_var(0, H, f"service_{v.id}")
        stays.append(m.new_interval_var(v.eta, wait, r, f"stay_{v.id}"))
        if v.id in scene.releases:
            m.add(r == scene.releases[v.id])
        else:
            m.add(r >= scene.now)
        release[v.id], gate[v.id] = r, r + scene.travel
    if stays:
        m.add_cumulative(stays, [1] * len(stays), scene.capacity)
    for r in scene.resources:
        previous = 0
        for a, b in [*r.windows, (H, H)]:
            if previous < a:
                intervals[r.kind, r.id].append(
                    m.new_fixed_size_interval_var(previous, a - previous, "off")
                )
            previous = b
    frozen = scene.frozen()
    original = {a.job: a for a in scene.original}
    changes = []
    for j in scene.jobs:
        s = starts[j.id] = m.new_int_var(0, H, j.id)
        e = ends[j.id] = m.new_int_var(0, H, j.id + "_end")
        work = m.new_interval_var(s, j.duration, e, j.id + "_work")
        for v in j.vehicles:
            intervals["car", v].append(work)
            m.add(s >= gate[v])
        if j.id not in frozen:
            m.add(s >= scene.now)
        else:
            m.add(s == frozen[j.id].start)
        for kind, ids in [("bay", j.bays), ("crew", j.crews)]:
            flags = {}
            for rid in ids:
                flag = m.new_bool_var(f"{j.id}_{rid}")
                flags[rid] = flag
                intervals[kind, rid].append(
                    m.new_optional_interval_var(s, j.duration, e, flag, rid)
                )
            m.add_exactly_one(flags.values())
            choices[j.id, kind] = flags
            if kind == "crew" and j.assigned_crew:
                m.add(flags[j.assigned_crew] == 1)
            if j.id in frozen:
                m.add(flags[getattr(frozen[j.id], kind)] == 1)
            if j.id in original:
                changes.append(15 * (1 - flags[getattr(original[j.id], kind)]))
        if j.id in original:
            shift = m.new_int_var(0, 10080, "shift")
            m.add_abs_equality(shift, s - original[j.id].start)
            changes.append(shift)
    for j in scene.jobs:
        for p in j.after:
            m.add(starts[j.id] >= ends[p])
    for group in intervals.values():
        m.add_no_overlap(group)
    efficiency, departures, entry_wait = [], [], []
    for v in scene.vehicles:
        related = [j for j in scene.jobs if v.id in j.vehicles]
        dep = m.new_int_var(0, H, "depart")
        m.add_max_equality(dep, [ends[j.id] for j in related])
        first = m.new_int_var(0, H, "first")
        m.add_min_equality(first, [starts[j.id] for j in related])
        if v.deadline is not None:
            m.add(dep <= v.deadline)
        late = m.new_int_var(0, H, "delay")
        m.add_max_equality(late, [0, dep - v.target])
        # Fixed reference: one minute of change/wait, two for delay,
        # fifteen minutes per changed resource. Constant work/travel drops out.
        efficiency.extend([dep, 2 * late])
        entry_wait.append(first - gate[v.id])
        departures.append(dep)
    w = round(100 * weight)
    primary = w * sum(efficiency) + (100 - w) * sum(changes)
    bound = 2 * H * len(cars) + 1
    m.minimize(primary * bound + sum(departures) + sum(entry_wait))
    solver = cp_model.CpSolver()
    solver.parameters.max_time_in_seconds = seconds
    solver.parameters.num_search_workers = 1
    status = solver.solve(m)
    names = {
        cp_model.OPTIMAL: "optimal",
        cp_model.FEASIBLE: "feasible",
        cp_model.INFEASIBLE: "infeasible",
        cp_model.UNKNOWN: "timeout",
        cp_model.MODEL_INVALID: "model_error",
    }
    if status not in (cp_model.OPTIMAL, cp_model.FEASIBLE):
        return names[status], [], {}, []

    def resource(job, kind):
        return next(k for k, flag in choices[job, kind].items() if solver.value(flag))

    slots = [
        Slot(
            job=j.id,
            start=solver.value(starts[j.id]),
            bay=resource(j.id, "bay"),
            crew=resource(j.id, "crew"),
        )
        for j in scene.jobs
    ]
    return names[status], slots, {k: solver.value(r) for k, r in release.items()}, []
