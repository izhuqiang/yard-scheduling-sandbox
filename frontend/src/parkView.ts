// Projected map coordinates. Both plans use the same district boundaries.
export const park = { left: -340, top: -145, width: 1360, height: 580 };
export const viewport = { width: 680, height: 290 };
export const overview = { x: 340, y: 145, zoom: 0.5 };
export const viewNames = {
  oblique: "园区斜视",
  overhead: "作业区俯视",
  gate: "入口斜视",
  bay: "工位侧视",
} as const;
export type Perspective = keyof typeof viewNames;
export const projections = {
  oblique: {
    xx: 0.96,
    xy: -0.5,
    yx: 0.148,
    yy: 0.463,
    z: -0.88,
    ox: 153,
    oy: 63,
  },
  overhead: { xx: 0.82, xy: 0, yx: 0, yy: 0.82, z: 0, ox: 140, oy: 65 },
  gate: { xx: 0.4, xy: -0.94, yx: 0.34, yy: 0.145, z: -0.95, ox: 325, oy: 65 },
  bay: { xx: 1.01, xy: -0.15, yx: 0.045, yy: 0.3, z: -0.98, ox: 96, oy: 95 },
};
export function initialCamera(p: Perspective) {
  if (p === "oblique") return { ...overview, zoom: 0.72 };
  if (p === "overhead") return districtViews(p)[1];
  const m = projections[p],
    [x, y] = p === "gate" ? [95, 171] : [280, 100];
  return boundedView(
    m.ox + m.xx * x + m.xy * y,
    m.oy + m.yx * x + m.yy * y,
    p === "gate" ? 1.5 : 1.65,
  );
}
export const districts = [
  { name: "园区全景", ...overview },
  { name: "调度作业区", x: 340, y: 145, zoom: 1.2 },
  { name: "西区冷链仓", x: 25, y: 20, zoom: 1.25 },
  { name: "北区高架仓", x: 665, y: 0, zoom: 1.25 },
  { name: "东区联运站", x: 835, y: 180, zoom: 1.25 },
  { name: "南区港池", x: 300, y: 340, zoom: 1.25 },
];
export function districtViews(perspective: Perspective) {
  if (perspective === "oblique") return districts;
  const m = projections.oblique,
    top = projections[perspective],
    det = m.xx * m.yy - m.xy * m.yx;
  return districts.map((d, i) => {
    if (i === 0) return d;
    const u = d.x - m.ox,
      v = d.y - m.oy;
    const x = (m.yy * u - m.xy * v) / det,
      y = (m.xx * v - m.yx * u) / det;
    return {
      ...d,
      x: top.ox + top.xx * x + top.xy * y,
      y: top.oy + top.yx * x + top.yy * y,
    };
  });
}
export function boundedView(x: number, y: number, zoom: number) {
  const w = viewport.width / (2 * zoom),
    h = viewport.height / (2 * zoom);
  return {
    x: Math.max(park.left + w, Math.min(park.left + park.width - w, x)),
    y: Math.max(park.top + h, Math.min(park.top + park.height - h, y)),
    zoom,
  };
}
