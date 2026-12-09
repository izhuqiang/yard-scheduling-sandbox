import type { ReplayEvent } from "./data";

export type Pt = [number, number];
type Road = ReturnType<typeof road>;
export interface Leg {
  start: number;
  end: number;
  road: Road;
  leaves: boolean;
}

// Local schematic world coordinates, shared by the terrain and the vehicle layer.
const inbound: Pt = [-470, 195],
  outbound: Pt = [1100, 208],
  service: Pt = [73, 82],
  gate: Pt = [76, 182];
function road(waypoints: Pt[]) {
  const knots = waypoints.filter(
    (p, i, a) => !i || p[0] !== a[i - 1][0] || p[1] !== a[i - 1][1],
  );
  const points: Pt[] = [knots[0]];
  for (let i = 1; i < knots.length - 1; i++) {
    const [x, y] = knots[i],
      prev = knots[i - 1],
      next = knots[i + 1];
    const a = Math.hypot(prev[0] - x, prev[1] - y),
      b = Math.hypot(next[0] - x, next[1] - y);
    const r = Math.min(13, a / 3, b / 3);
    const sx = x + ((prev[0] - x) * r) / a,
      sy = y + ((prev[1] - y) * r) / a;
    const ex = x + ((next[0] - x) * r) / b,
      ey = y + ((next[1] - y) * r) / b;
    for (let k = 0; k <= 12; k++) {
      const f = k / 12,
        u = 1 - f;
      points.push([
        u * u * sx + 2 * u * f * x + f * f * ex,
        u * u * sy + 2 * u * f * y + f * f * ey,
      ]);
    }
  }
  points.push(knots[knots.length - 1]);
  const lengths = points
    .slice(1)
    .map((p, i) => Math.hypot(p[0] - points[i][0], p[1] - points[i][1]));
  return { points, lengths, total: lengths.reduce((s, n) => s + n, 0) };
}
export function position(route: Road, progress: number) {
  let d = Math.max(0, Math.min(1, progress)) * route.total;
  for (let i = 0; i < route.lengths.length; i++) {
    const len = route.lengths[i];
    if (len && (d <= len || i === route.lengths.length - 1)) {
      const [x, y] = route.points[i],
        end = route.points[i + 1];
      const dx = (end[0] - x) / len,
        dy = (end[1] - y) / len;
      return { x: x + dx * d, y: y + dy * d, dx, dy, segment: i, progress };
    }
    d -= len;
  }
  throw Error("Empty vehicle route");
}

export function buildMovements(
  events: ReplayEvent[],
  spots: Record<string, Pt>,
) {
  const streams = new Map<string, ReplayEvent[]>(),
    slot = new Map<number, number>();
  const parked = new Map<string, { loc: string; index: number }>(),
    used = new Map<string, Set<number>>();
  for (const e of events) {
    if (!streams.has(e.vehicle)) streams.set(e.vehicle, []);
    streams.get(e.vehicle)!.push(e);
    const old = parked.get(e.vehicle);
    if (old) used.get(old.loc)!.delete(old.index);
    parked.delete(e.vehicle);
    if (e.action === "drive" || e.action === "depart") continue;
    if (!used.has(e.location)) used.set(e.location, new Set());
    const occupied = used.get(e.location)!;
    let index = 0;
    while (occupied.has(index)) index++;
    occupied.add(index);
    parked.set(e.vehicle, { loc: e.location, index });
    slot.set(e.seq, index);
  }
  function anchor(e: ReplayEvent): Pt {
    const n = slot.get(e.seq) ?? 0;
    if (e.action === "depart") return outbound;
    if (e.location === "service")
      return [service[0] + (n % 3) * 38, service[1] + Math.floor(n / 3) * 28];
    if (e.location === "gate")
      return [gate[0] + (n % 10) * 41, gate[1] - Math.floor(n / 10) * 25];
    if (e.location === "yard")
      return [124 + (n % 8) * 37, 155 + Math.floor(n / 8) * 12];
    const bay = spots[e.location];
    return bay ? [bay[0] + 16, bay[1] + (n - 0.5) * 39] : gate;
  }
  // Co-timed exits share one business timestamp. Reserve successive visual
  // departure slots so the pair does not merge bumper-to-bumper on the apron.
  const exits = new Map<number, ReplayEvent[]>();
  for (const e of events)
    if (e.action === "depart") {
      if (!exits.has(e.time)) exits.set(e.time, []);
      exits.get(e.time)!.push(e);
    }
  const tracks = new Map<string, Leg[]>();
  for (const [id, stream] of streams) {
    const legs: Leg[] = [];
    tracks.set(id, legs);
    let from = inbound,
      available = 0;
    function append(points: Pt[], start: number, end: number, leaves = false) {
      const path = road(points);
      if (path.total > 0 && end > start)
        legs.push({ start, end, road: path, leaves });
      from = points[points.length - 1];
      available = Math.max(available, end);
    }
    // Coalesce instantaneous release/queue/start events into one continuous transfer.
    for (let i = 0; i < stream.length; ) {
      const first = stream[i],
        t = first.time;
      let last = first;
      while (i < stream.length && stream[i].time === t) last = stream[i++];
      const next = stream[i],
        drive = last.action === "drive";
      const target = drive ? (legs.length ? from : service) : anchor(last);
      let via: Pt[] = [];
      if (from === inbound && (drive || last.location === "service")) {
        via = [
          [26, 195],
          [26, 82],
        ];
      } else if (last.action === "depart") {
        via = [[from[0], outbound[1]]];
      } else if (last.location === "gate") {
        via = [[target[0] - 20, 195]];
      } else if (last.action === "work" || last.location === "yard") {
        if (from === inbound) via.push(gate);
        const start = via.at(-1) ?? from;
        via.push(
          [start[0], 164],
          [target[0] - 19, 164],
          [target[0] - 19, target[1]],
        );
      }
      // Local transfer duration is visual only. End at the event time where possible;
      // when events coincide, use the start of the next interval instead.
      let start = Math.max(available, t - 4, 0);
      let end =
        start < t
          ? t
          : Math.min(start + 3, next ? (start + next.time) / 2 : start + 3);
      const batch = last.action === "depart" ? exits.get(t) : undefined;
      if (batch && batch.length > 1 && start < t) {
        const window = end - start;
        const stagger = (window * 0.6) / (batch.length - 1);
        const index = batch.indexOf(last);
        start += index * stagger;
        end -= (batch.length - 1 - index) * stagger;
      }
      if (from[0] !== target[0] || from[1] !== target[1]) {
        if (drive && t === 0) {
          from = target;
        } // already present at the snapshot boundary
        else
          append([from, ...via, target], start, end, last.action === "depart");
      }
      if (drive && last.end !== null && last.end > t) {
        const arrival = next?.action === "queue" ? anchor(next) : gate;
        append(
          [from, [165, from[1]], [165, 16], [26, 16], [26, 195], arrival],
          t,
          last.end,
        );
      }
      available = Math.max(available, t);
    }
  }
  return tracks;
}
