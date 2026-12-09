import json
import time

import pytest
from fastapi.testclient import TestClient
from ortools.sat.python import cp_model
from sqlalchemy import insert
from sqlalchemy.exc import IntegrityError

from yard.domain import Scenario
from yard.main import app
from yard.scheduling import baseline
from yard.simulation import simulate
from yard.storage import ROOT, plans, runs
from yard.worker import compute


def fixture(name="partner-delay-35m"):
    return json.loads(
        (ROOT / "scenarios" / (name + ".json")).read_text(encoding="utf-8")
    )


def test_hand_calculation_and_replay():
    b, c = compute(fixture())["plans"].values()
    assert [r["departure"] for r in b["rows"]] == [125, 80]
    assert [r["departure"] for r in c["rows"]] == [90, 90]
    assert (b["metrics"]["wait"], c["metrics"]["wait"]) == (35, 10)
    for plan, job in [(b, "X01"), (c, "X01")]:
        events = plan["events"]
        assert events == sorted(events, key=lambda e: (e["time"], e["seq"]))
        last = [e for e in events if e["time"] <= 60 and e["vehicle"] == "T2-01"][-1]
        assert last["action"] == "work" and last["job"] == job
    assert c["events"] == compute(fixture())["plans"]["C"]["events"]


def test_deadline_blocks_reference_solution():
    data = fixture()
    data["vehicles"][1]["deadline"] = 80
    c = compute(data)["plans"]["C"]
    assert [r["departure"] for r in c["rows"]] == [125, 80]
    data["vehicles"][1]["deadline"] = 70
    b, c = compute(data)["plans"].values()
    assert b["status"] == "partial" and b["blocked"]
    assert c["status"] == "infeasible" and not c["available"]


@pytest.mark.parametrize(
    "code,expected",
    [(cp_model.UNKNOWN, "timeout"), (cp_model.MODEL_INVALID, "model_error")],
)
def test_status_keeps_b(monkeypatch, code, expected):
    monkeypatch.setattr(cp_model.CpSolver, "solve", lambda *args: code)
    b, c = compute(fixture())["plans"].values()
    assert b["available"] and c["status"] == expected and not c["available"]


def test_frozen_and_half_open():
    data = fixture()
    data["now"] = 60
    data["original"] = [dict(job="X01", start=50, bay="S1", crew="交接一班")]
    data["vehicles"].append(dict(id="N", eta=60, target=150, added=True))
    data["jobs"].append(dict(data["jobs"][0], id="new", vehicles=["N"]))
    for p in compute(data)["plans"].values():
        byjob = {a["job"]: a for a in p["assignments"]}
        assert p["available"]
        assert (byjob["X01"]["start"], byjob["X01"]["end"]) == (50, 80)
        assert byjob["new"]["start"] == 80
        assert p["metrics"]["added"] == 1


def test_feasible_incumbent_is_retained(monkeypatch):
    solve = cp_model.CpSolver.solve

    def stop_after_solution(solver, model):
        assert solve(solver, model) in (cp_model.OPTIMAL, cp_model.FEASIBLE)
        return cp_model.FEASIBLE

    monkeypatch.setattr(cp_model.CpSolver, "solve", stop_after_solution)
    plan = compute(fixture())["plans"]["C"]
    assert plan["status"] == "feasible" and plan["available"]
    assert len(plan["rows"]) == 2 and plan["events"]


def test_shift_boundary_and_historical_release():
    data = fixture()
    data["now"] = 35
    data["vehicles"][0]["location"] = "service"
    data["releases"] = {"T2-01": 20}
    data["resources"][0]["windows"] = [[0, 65], [90, 180]]
    for plan in compute(data)["plans"].values():
        assert plan["available"] and plan["releases"]["T2-01"] == 20
        assert next(e["time"] for e in plan["events"] if e["action"] == "queue") == 28
        assert next(a["start"] for a in plan["assignments"] if a["job"] == "X01") >= 90


def test_service_capacity_drive_and_cutoff():
    data = fixture("service-area-capacity")
    c = compute(data)["plans"]["C"]
    assert c["available"]
    releases = c["releases"]
    assert sum(r > 15 for r in releases.values()) <= 1
    for car, r in releases.items():
        e = next(
            e for e in c["events"] if e["vehicle"] == car and e["action"] == "queue"
        )
        assert e["time"] == r + data["travel"]
    b, c = compute(fixture(), cutoff=35)["plans"].values()
    assert b["metrics"]["wait"] == 20 and b["metrics"]["unfinished"] == 2
    assert c["metrics"]["wait"] == 0 and c["metrics"]["operations"] == 0
    assert max(e["time"] for e in b["events"]) <= 35


def test_conflict_and_precedence_detected():
    s = Scenario.model_validate(fixture())
    _, slots, r, _ = baseline(s)
    wrong = [a.model_copy(update={"start": 50}) for a in slots]
    assert simulate(s, wrong, r, None)[2]
    wrong = [a.model_copy(update={"start": 15}) if a.job == "M01" else a for a in slots]
    assert "前置" in simulate(s, wrong, r, None, True)[2]


def test_weight_tradeoff_and_lock():
    data = fixture("tuas-midday")
    low, high = (compute(data, weight=w)["plans"]["C"] for w in (0, 1))
    assert low["available"] and high["available"]
    assert low["metrics"]["shift"] == 0
    assert high["metrics"]["wait"] <= low["metrics"]["wait"]
    data["original"][0]["locked"] = True
    p = compute(data, weight=1)["plans"]["C"]
    a = next(a for a in p["assignments"] if a["job"] == "X02")
    assert (a["start"], a["bay"], a["crew"]) == (47, "S1", "交接一班")


def await_run(client, key):
    for _ in range(500):
        r = client.get("/api/runs/" + key).json()
        if r["status"] not in ("queued", "running"):
            assert r["status"] == "done", r
            return r
        time.sleep(0.05)
    pytest.fail("run did not finish")


def test_api_snapshot_restart_and_frame(tmp_path, monkeypatch):
    monkeypatch.setenv("YARD_DB", str(tmp_path / "test.db"))
    with TestClient(app) as client:
        bad = fixture()
        bad["jobs"][0]["bays"] = ["missing"]
        assert client.post("/api/scenarios", json=bad).status_code == 422
        sid = client.post("/api/scenarios", json=fixture()).json()["id"]

        def submit(**kw):
            r = client.post("/api/runs", json={"snapshot_id": sid, **kw})
            assert r.status_code == 202, r.text
            return r.json()["id"]

        assert (
            client.post(
                "/api/runs",
                json={
                    "snapshot_id": sid,
                    "changes": [{"type": "eta", "vehicle": "X", "eta": 33}],
                },
            ).status_code
            == 422
        )
        assert client.get("/api/runs").json() == []
        first = submit()
        second = submit(changes=[dict(type="eta", vehicle="PT-01", eta=60)])
        assert first != second
        await_run(client, first)
        r = await_run(client, second)
        child = client.get("/api/scenarios/" + r["snapshot"]).json()
        assert child["parent"] == sid
        assert (
            client.get("/api/scenarios/" + sid).json()["data"]["vehicles"][1]["eta"]
            == 50
        )
        endpoint = f"/api/runs/{first}/events?plan=C&start=60&end=60"
        stream = client.get(endpoint).json()
        assert stream and all(e["time"] == 60 for e in stream)
        new = submit(
            at=30,
            basis_run=first,
            changes=[
                dict(
                    type="insert",
                    vehicles=[dict(id="NEW", eta=45, target=150)],
                    jobs=[
                        dict(
                            id="NEW-M",
                            name="维保",
                            duration=15,
                            vehicles=["NEW"],
                            bays=["M1"],
                            crews=["维保一班"],
                        )
                    ],
                )
            ],
        )
        await_run(client, new)
        for p in client.get(f"/api/runs/{new}/comparison").json()["plans"].values():
            assert p["available"], p
            m = next(a for a in p["rows"][0]["jobs"] if a["job"] == "M01")
            assert (m["start"], m["end"]) == (15, 60)
        with pytest.raises(IntegrityError), app.state.db.begin() as con:
            con.execute(insert(plans).values(run=first, label="B", summary={}))
        with app.state.db.begin() as con:
            con.execute(
                runs.insert().values(
                    id="orphan",
                    snapshot=sid,
                    created="test",
                    status="running",
                    params={},
                )
            )
    with TestClient(app) as client:
        assert client.get(endpoint).json() == stream
        assert client.get("/api/runs/orphan").json()["status"] == "interrupted"


def test_manual_crew_selection_and_release():
    from yard.domain import Request, derive

    base = Scenario.model_validate(fixture("tuas-midday"))

    def change(scene, crew, job="X02"):
        req = Request(
            snapshot_id="source", changes=[{"type": "crew", "job": job, "crew": crew}]
        )
        return derive(scene, req)

    dispatched = change(base, "交接二班")
    assert next(j for j in base.jobs if j.id == "X02").assigned_crew is None
    for p in compute(dispatched.model_dump(mode="json"))["plans"].values():
        assert p["available"]
        assert (
            next(a for a in p["assignments"] if a["job"] == "X02")["crew"] == "交接二班"
        )
    assert (
        next(j for j in change(dispatched, None).jobs if j.id == "X02").assigned_crew
        is None
    )
    with pytest.raises(ValueError, match="资质"):
        change(base, "维保一班")
    base.original[0].locked = True
    with pytest.raises(ValueError, match="锁定"):
        change(base, "交接二班", base.original[0].job)
