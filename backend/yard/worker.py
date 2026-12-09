import argparse
import json
from pathlib import Path
from time import perf_counter
from .domain import Scenario
from .scheduling import baseline, optimize
from .simulation import simulate, summarize


def compute(payload, weight=0.5, seconds=5, cutoff=None):
    scene = Scenario.model_validate(payload)
    plans = {}
    for label in ("B", "C"):
        tick = perf_counter()
        status, slots, releases, blocked = (
            baseline(scene) if label == "B" else optimize(scene, weight, seconds)
        )
        elapsed = round((perf_counter() - tick) * 1000, 1)
        available = status in ("partial", "feasible", "optimal")
        actual, events, deviation = (
            simulate(scene, slots, releases, cutoff, label == "B")
            if available
            else ([], [], None)
        )
        plans[label] = dict(
            status="invalid_plan" if deviation else status,
            elapsed_ms=elapsed,
            assignments=actual,
            events=events,
            blocked=blocked,
            deviation=deviation,
            releases=releases,
            available=available and not deviation,
        )
    end = (
        cutoff
        if cutoff is not None
        else max(
            (e["time"] for p in plans.values() for e in p["events"]), default=scene.now
        )
    )
    if cutoff is None and plans["B"]["status"] == "partial":
        end = max(end, scene.horizon)
    for plan in plans.values():
        plan["metrics"], plan["rows"] = (
            summarize(scene, plan["assignments"], plan["events"], end)
            if plan["available"]
            else (None, [])
        )
        plan["events"] = [e for e in plan["events"] if e["time"] <= end]
    return dict(window=end, plans=plans)


if __name__ == "__main__":
    parser = argparse.ArgumentParser()
    parser.add_argument("scenario", type=Path)
    args = parser.parse_args()
    out = compute(json.loads(args.scenario.read_text(encoding="utf-8-sig")))
    for label, p in out["plans"].items():
        print(
            label,
            p["status"],
            [(r["id"], r["departure"], r["wait"]) for r in p["rows"]],
        )
