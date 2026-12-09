// All distances are in the 680 × 290 map plane, before camera zoom or pan.
export type Rect = { left: number; top: number; right: number; bottom: number };
export type Offset = { x: number; y: number };
export function shifted(r: Rect, { x, y }: Offset): Rect {
  return {
    left: r.left + x,
    right: r.right + x,
    top: r.top + y,
    bottom: r.bottom + y,
  };
}

/** Find the first clear point along each candidate direction. Treat the union
 * of occupied intervals as one obstacle so clearing a truck cannot hit another. */
export function reserve(
  body: Rect,
  occupied: Rect[],
  directions: Offset[],
  gap: number,
): Offset {
  const obstacles = occupied.map((r) => ({
    left: r.left - body.right - gap,
    right: r.right - body.left + gap,
    top: r.top - body.bottom - gap,
    bottom: r.bottom - body.top + gap,
  }));
  if (
    !obstacles.some(
      (r) => r.left < 0 && r.right > 0 && r.top < 0 && r.bottom > 0,
    )
  )
    return { x: 0, y: 0 };
  let best = { x: 0, y: 0 },
    cost = Infinity;
  for (const { x, y } of directions) {
    const intervals: [number, number][] = [];
    for (const r of obstacles) {
      let lo = 0,
        hi = Infinity;
      for (const [velocity, min, max] of [
        [x, r.left, r.right],
        [y, r.top, r.bottom],
      ]) {
        if (Math.abs(velocity) < 1e-8) {
          if (min >= 0 || max <= 0) {
            hi = -1;
            break;
          }
        } else {
          const a = min / velocity,
            b = max / velocity;
          lo = Math.max(lo, Math.min(a, b));
          hi = Math.min(hi, Math.max(a, b));
        }
      }
      if (lo < hi) intervals.push([lo, hi]);
    }
    intervals.sort((a, b) => a[0] - b[0]);
    let distance = 0;
    for (const [lo, hi] of intervals) {
      if (lo > distance) break;
      distance = Math.max(distance, hi + 0.01);
    }
    const length = distance * Math.hypot(x, y);
    if (length < cost) {
      cost = length;
      best = { x: x * distance, y: y * distance };
    }
  }
  return best;
}
