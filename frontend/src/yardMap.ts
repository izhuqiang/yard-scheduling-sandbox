import type { Scene, ReplayEvent } from "./data";
import { park, viewport, projections, type Perspective } from "./parkView";
import { drawDistricts } from "./yardDistricts";
import { TUAS_MIDDAY } from "./data";
import { buildMovements, position, type Leg, type Pt } from "./movement";
import { reserve, shifted, type Offset, type Rect } from "./trafficLayout";
import type { CrewState } from "./crews";
export type Hit = { id: string; x: number; y: number; crew?: boolean };
const movementCache = new WeakMap<
  ReplayEvent[],
  { scene: Scene; tracks: Map<string, Leg[]> }
>();
function terrainCache() {
  return new WeakMap<
    Scene,
    { scene: Scene; image: HTMLCanvasElement; spots: Record<string, Pt> }
  >();
}
const terrains = {
  oblique: terrainCache(),
  overhead: terrainCache(),
  gate: terrainCache(),
  bay: terrainCache(),
};
export function drawYard(
  canvas: HTMLCanvasElement,
  scene: Scene,
  events: ReplayEvent[],
  state: Record<string, ReplayEvent>,
  minute: number,
  selected: string,
  view = { x: 340, y: 145, zoom: 1 },
  crews: CrewState[] = [],
  perspective: Perspective = "oblique",
) {
  const terrain = terrains[perspective],
    m = projections[perspective];
  let c = canvas.getContext("2d")!;
  const rx = canvas.width / viewport.width,
    ry = canvas.height / viewport.height;
  c.setTransform(
    rx * view.zoom,
    0,
    0,
    ry * view.zoom,
    canvas.width / 2 - view.x * rx * view.zoom,
    canvas.height / 2 - view.y * ry * view.zoom,
  );
  let heading: ReturnType<typeof position> | undefined;
  let trailerPivot: Pt | undefined;
  const P = (x: number, y: number, z = 0): Pt => {
    if (heading) {
      const { x: cx, y: cy, dx, dy } = heading;
      const u = x - (trailerPivot?.[0] ?? cx),
        v = y - (trailerPivot?.[1] ?? cy);
      x = cx + u * dx - v * dy;
      y = cy + u * dy + v * dx;
    }
    return [m.ox + x * m.xx + y * m.xy, m.oy + x * m.yx + y * m.yy + z * m.z];
  };
  function poly(p: Pt[], fill: string, stroke?: string) {
    c.beginPath();
    p.forEach(([x, y], i) => (i ? c.lineTo(x, y) : c.moveTo(x, y)));
    c.closePath();
    c.fillStyle = fill;
    c.fill();
    if (stroke) {
      c.strokeStyle = stroke;
      c.lineWidth = 0.8;
      c.stroke();
    }
  }
  function line(a: Pt, b: Pt, color: string, width = 1) {
    c.beginPath();
    c.moveTo(...a);
    c.lineTo(...b);
    c.strokeStyle = color;
    c.lineWidth = width;
    c.stroke();
  }
  function pad(
    x: number,
    y: number,
    w: number,
    d: number,
    z: number,
    color: string,
    stroke?: string,
  ) {
    poly(
      [P(x, y, z), P(x + w, y, z), P(x + w, y + d, z), P(x, y + d, z)],
      color,
      stroke,
    );
  }
  function box(
    x: number,
    y: number,
    w: number,
    d: number,
    h: number,
    top: string,
    front: string,
    side: string,
    z = 0,
  ) {
    poly(
      [
        P(x, y + d, z),
        P(x + w, y + d, z),
        P(x + w, y + d, z + h),
        P(x, y + d, z + h),
      ],
      front,
    );
    poly(
      [
        P(x + w, y, z),
        P(x + w, y + d, z),
        P(x + w, y + d, z + h),
        P(x + w, y, z + h),
      ],
      side,
    );
    pad(x, y, w, d, z + h, top);
  }
  function tag(x: number, y: number, t: string, ink: string, fill = "#18263a") {
    c.font = '600 10px "Microsoft YaHei", sans-serif';
    const w = c.measureText(t).width + 11;
    c.fillStyle = fill;
    c.strokeStyle = ink + "65";
    c.lineWidth = 0.8;
    c.beginPath();
    c.roundRect(x - w / 2, y - 12, w, 16, 3);
    c.fill();
    c.stroke();
    c.fillStyle = ink;
    c.textAlign = "center";
    c.fillText(t, x, y - 0.5);
  }
  const cached = terrain.get(scene);
  let spots: Record<string, Pt>;
  if (cached?.scene === scene) {
    spots = cached.spots;
  } else {
    const image = document.createElement("canvas");
    image.width = park.width * 2;
    image.height = park.height * 2;
    c = image.getContext("2d")!;
    c.setTransform(2, 0, 0, 2, -park.left * 2, -park.top * 2);
    const bg = c.createLinearGradient(0, park.top, 0, park.top + park.height);
    bg.addColorStop(0, "#152235");
    bg.addColorStop(1, "#0b1322");
    c.fillStyle = bg;
    c.fillRect(park.left, park.top, park.width, park.height);
    for (let i = -1000; i < 1500; i += 32) {
      line(P(i, -1050), P(i, 1100), "#203044", 0.6);
      line(P(-1000, i), P(1500, i), "#203044", 0.6);
    }
    drawDistricts({ P, poly, pad, box, line, tag });
    // Distribution warehouse on the north apron. The raised roof lights, dock
    // shelters and yellow levellers are separate solids in the same projection.
    pad(130, -104, 310, 102, 0, "#344758", "#526778");
    pad(151, -94, 240, 65, 0, "#22303f");
    box(145, -99, 240, 62, 20, "#91a6ab", "#59727b", "#3e5365");
    for (let x = 145; x < 385; x += 40) {
      poly(
        [P(x, -99, 20), P(x + 18, -99, 31), P(x + 18, -37, 31), P(x, -37, 20)],
        "#91a8af",
      );
      poly(
        [
          P(x + 18, -99, 31),
          P(x + 40, -99, 20),
          P(x + 40, -37, 20),
          P(x + 18, -37, 31),
        ],
        "#678491",
      );
      poly([P(x, -37, 20), P(x + 18, -37, 31), P(x + 40, -37, 20)], "#6e8a94");
      poly(
        [
          P(x + 3, -82, 22),
          P(x + 13, -82, 28),
          P(x + 13, -54, 28),
          P(x + 3, -54, 22),
        ],
        "#b5d8d7",
      );
      box(x + 6, -38, 24, 3, 15, "#4f6470", "#203440", "#354a55");
      for (let h = 5; h < 14; h += 3)
        line(P(x + 8, -34, h), P(x + 28, -34, h), "#65818b", 0.65);
      box(x + 7, -35, 22, 8, 3, "#bd9a62", "#73674f", "#645a49");
      for (const px of [x + 5, x + 30])
        box(px, -28, 2, 2, 5, "#f0cc7c", "#c39652", "#8b6b40");
      for (const px of [x + 5, x + 31]) pad(px, -25, 1, 18, 0, "#b6af8e");
    }
    // Glazed dispatch office and planted verge near the western gate.
    pad(-84, 27, 81, 123, 0, "#344e50");
    box(-79, 34, 58, 53, 22, "#b3b9b5", "#7a9092", "#536a75");
    for (const h of [6, 15]) {
      for (let x = -75; x < -25; x += 9)
        poly(
          [P(x, 87, h), P(x + 7, 87, h), P(x + 7, 87, h + 5), P(x, 87, h + 5)],
          "#304e60",
        );
      for (let y = 39; y < 84; y += 10)
        poly(
          [
            P(-21, y, h),
            P(-21, y + 7, h),
            P(-21, y + 7, h + 5),
            P(-21, y, h + 5),
          ],
          "#52778b",
        );
    }
    box(-66, 45, 23, 12, 4, "#b5c4c8", "#667f88", "#59717c", 22);
    for (const x of [-72, -48, -24]) {
      box(x, 113, 2, 2, 13, "#8e8560", "#7e7358", "#584c3e");
      const crown = P(x + 1, 114, 15);
      for (let n = 0; n < 8; n++) {
        const angle = (n * Math.PI) / 4;
        const leaf = (r: number, offset: number, z: number) =>
          P(
            x + r * Math.cos(angle + offset),
            114 + r * Math.sin(angle + offset),
            z,
          );
        poly(
          [crown, leaf(7, 0.45, 18), leaf(13, 0, 11), leaf(6, -0.35, 16)],
          n % 2 ? "#55917f" : "#376e65",
        );
      }
    }
    // Raised concrete island and two connected access roads.
    box(0, 0, 525, 225, 6, "#29394c", "#182638", "#172437", -6);
    pad(0, 0, 525, 29, 0, "#3c4d60");
    pad(8, 31, 34, 178, 0, "#3c4d60");
    pad(-470, 180, 1570, 32, 0, "#3c4d60");
    for (let x = -470; x < 1100; x += 21) pad(x, 195, 11, 1, 1, "#8798ab");
    for (let x = 5; x < 520; x += 21) {
      pad(x, 13, 11, 1, 1, "#98a9ba");
      pad(x, 195, 11, 1, 1, "#8798ab");
    }
    for (let y = 38; y < 186; y += 21) pad(24, y, 1.8, 11, 1, "#94a5b7");
    for (let x = 50; x < 520; x += 18) {
      pad(x, 29, 9, 2, 1, "#b1becc");
      pad(x, 178, 9, 2, 1, "#b1becc");
    }
    // Upstream service rest area with a roof canopy and striped parking stalls.
    box(53, 44, 109, 70, 4, "#34495b", "#1e3142", "#172635");
    for (let x = 60; x <= 151; x += 18) pad(x, 57, 1.4, 47, 5, "#9eaaae");
    for (const x of [54, 151])
      for (const y of [47, 59])
        box(x, y, 3, 3, 14, "#91acb6", "#567181", "#496374", 4);
    box(48, 42, 114, 22, 3, "#607b87", "#364f5e", "#263c4b", 18);
    // Workshop with clerestory glazing and a ribbed industrial roof.
    box(385, 40, 115, 74, 27, "#8798ad", "#475a70", "#2d4056");
    for (let x = 389; x < 499; x += 7)
      line(P(x, 41, 28), P(x, 112, 28), "#697f96", 1);
    for (let x = 394; x < 492; x += 25) {
      box(x, 112, 18, 2, 14, "#bec9ce", "#182e41", "#304355");
      for (let h = 3; h < 14; h += 3)
        line(P(x, 115, h), P(x + 18, 115, h), "#53697b", 0.7);
    }
    box(426, 55, 25, 15, 5, "#bbc5ca", "#617587", "#4f6276", 27);
    // Access platform, service cabinets and safety bollards at the workshop.
    box(386, 118, 111, 12, 3, "#718390", "#374a59", "#283d4d");
    for (let x = 391; x < 496; x += 13)
      box(x, 131, 2, 2, 5, "#e0bf70", "#b3904f", "#785f3b");
    for (const x of [388, 401, 414])
      box(x, 139, 9, 7, 5, "#ad9273", "#80694e", "#685440");
    const bays = scene.resources.filter((r) => r.kind === "bay");
    spots = {};
    bays.forEach((r, i) => {
      const cols = Math.min(4, bays.length),
        rows = Math.ceil(bays.length / cols);
      const x = 175 + (i % cols) * (200 / cols),
        y = 58 + Math.floor(i / cols) * (110 / rows);
      const w = 190 / cols,
        d = 95 / rows,
        col = r.id.startsWith("M") ? "#cfaa61" : "#61b2b4";
      spots[r.id] = [x + 3, y + d * 0.46];
      pad(x, y, w, d, 1, "#263b4e", col);
      pad(x, y, w, 4, 2, col);
      for (let a = 1; a < w - 5; a += 10) pad(x + a, y + d - 5, 5, 3, 2, col);
      const [tx, ty] = P(x + w / 2, y + 5, 8);
      tag(tx, ty, r.id, col);
    });
    // Gatehouse and barrier.
    box(51, 139, 32, 26, 17, "#8498ab", "#53697d", "#3c5165");
    pad(49, 136, 36, 31, 19, "#acbdc8");
    box(48, 169, 4, 4, 8, "#a3b7be", "#708c99", "#536d7a");
    for (let i = 0; i < 6; i++)
      box(
        17 + i * 5,
        169,
        5,
        2,
        2,
        i % 2 ? "#ecb866" : "#ece7ce",
        "#826f5a",
        "#8d7958",
        8,
      );
    for (const x of [15, 175, 345, 511]) {
      const [px, py] = P(x, 4);
      line([px, py], [px, py - 20], "#9eadbd", 1.4);
      line([px, py - 20], [px - 6, py - 22], "#a9b8c2", 1.5);
      c.fillStyle = "#e3f6ff";
      c.fillRect(px - 8, py - 23, 4, 1.6);
    }
    pad(250, 235, 245, 72, 0, "#354857", "#526574");
    const cargo = [
      ["#bf836c", "#955e51", "#794b45"],
      ["#72a3a3", "#507d80", "#385e68"],
      ["#94a8b9", "#667f98", "#4e647d"],
      ["#c1a16d", "#9b7e55", "#725c43"],
    ];
    for (let row = 0; row < 2; row++)
      for (let col = 0; col < 4; col++) {
        const x = 263 + col * 50,
          y = 246 + row * 21,
          tiers = (col + row) % 3 === 0 ? 2 : 1;
        for (let level = 0; level < tiers; level++) {
          const [top, front, side] =
              cargo[(col + 2 * row + level) % cargo.length],
            z = level * 9;
          box(x, y, 44, 16, 9, top, front, side, z);
          for (let rib = 3; rib < 43; rib += 4)
            line(
              P(x + rib, y + 16, z + 1),
              P(x + rib, y + 16, z + 8),
              "#12232d55",
              0.7,
            );
          line(
            P(x + 44, y + 8, z + 1),
            P(x + 44, y + 8, z + 8),
            "#17232c",
            0.7,
          );
        }
      }
    for (const y of [241, 292]) {
      pad(255, y, 230, 2, 0, "#81949c");
      for (const x of [444, 479]) {
        box(x - 3, y - 2, 9, 5, 3, "#526170", "#243340", "#283b49");
        box(x, y, 3, 3, 32, "#ecc377", "#c69756", "#896e49", 3);
      }
      box(442, y, 43, 4, 4, "#e1b874", "#b58b53", "#876943", 32);
    }
    for (const x of [444, 479]) {
      box(x, 237, 4, 61, 4, "#f2ce8b", "#c7985c", "#967448", 36);
      line(P(x, 243, 8), P(x, 291, 35), "#af905f", 1);
    }
    box(444, 260, 38, 6, 4, "#a7b7bb", "#647b82", "#465a61", 39);
    line(P(463, 264, 39), P(463, 264, 21), "#a5b7bd", 1.2);
    box(455, 261, 18, 5, 2, "#e6bc71", "#ad844d", "#7b623e", 20);
    tag(...P(312, -51, 35), "分拨仓 · 装卸月台", "#c5d9dd");
    tag(...P(332, 300, 0), "集装箱堆场", "#d3bc94");
    tag(...P(108, 52, 35), "服务区 SA", "#bbd6d7");
    tag(...P(450, 64, 49), "维修车间", "#ccc6f0");
    tag(
      ...P(70, 145, 30),
      scene.name === TUAS_MIDDAY ? "大士场站入口" : "场站入口",
      "#c0d2e3",
    );
    terrain.set(scene, { scene, image, spots });
    c = canvas.getContext("2d")!;
  }
  c.drawImage(
    terrain.get(scene)!.image,
    park.left,
    park.top,
    park.width,
    park.height,
  );
  const hits: Hit[] = [];
  let cachedTracks = movementCache.get(events);
  if (cachedTracks?.scene !== scene) {
    cachedTracks = { scene, tracks: buildMovements(events, spots) };
    movementCache.set(events, cachedTracks);
  }
  const trucks: {
    id: string;
    x: number;
    y: number;
    role: string;
    pose: ReturnType<typeof position>;
    leg: Leg;
    moving: boolean;
  }[] = [];
  const routes: { leg: Leg; progress: number }[] = [];
  let nextRoute: Leg | undefined;
  for (const car of scene.vehicles) {
    const legs = cachedTracks.tracks.get(car.id) ?? [],
      upcoming = legs.find((leg) => leg.start > minute);
    if (upcoming && (!nextRoute || upcoming.start < nextRoute.start))
      nextRoute = upcoming;
    const leg = legs[upcoming ? legs.indexOf(upcoming) - 1 : legs.length - 1];
    if (!leg || (leg.leaves && minute >= leg.end)) continue;
    const f = Math.min(1, (minute - leg.start) / (leg.end - leg.start)),
      moving = f < 1,
      progress = f * f * (3 - 2 * f);
    const pose = position(leg.road, progress);
    trucks.push({
      id: car.id,
      x: pose.x - 16,
      y: pose.y - 5.5,
      role: car.role,
      pose,
      leg,
      moving,
    });
    if (moving) routes.push({ leg, progress });
    else if (car.id === selected && upcoming)
      routes.push({ leg: upcoming, progress: 0 });
  }
  if (!routes.length && nextRoute) routes.push({ leg: nextRoute, progress: 0 });
  const bodies: Rect[] = [];
  const placements = new Map<
    string,
    { shift: Offset; trailer: ReturnType<typeof position>; bounds: Rect }
  >();
  const routeOffsets = new Map<Leg, Offset>();
  const priority = [...trucks].sort(
    (a, b) =>
      Number(a.moving) - Number(b.moving) ||
      a.leg.start - b.leg.start ||
      a.id.localeCompare(b.id),
  );
  for (const t of priority) {
    const tractor = t.pose;
    const hitchX = tractor.x + 8 * tractor.dx,
      hitchY = tractor.y + 8 * tractor.dy;
    const rear = position(
      t.leg.road,
      Math.max(0, tractor.progress - 16 / t.leg.road.total),
    );
    const vx = hitchX - rear.x,
      vy = hitchY - rear.y,
      len = Math.hypot(vx, vy);
    const trailer = {
      ...tractor,
      x: hitchX,
      y: hitchY,
      dx: len ? vx / len : tractor.dx,
      dy: len ? vy / len : tractor.dy,
    };
    const points: Pt[] = [];
    function corners(x1: number, x2: number) {
      for (const x of [x1, x2])
        for (const y of [-1, 13])
          for (const z of [-2, 12]) points.push(P(t.x + x, t.y + y, z));
    }
    heading = tractor;
    corners(-2, t.moving ? 44 : 34);
    heading = trailer;
    trailerPivot = [t.x + 24, t.y + 5.5];
    corners(-1, 24);
    trailerPivot = undefined;
    heading = undefined;
    const rect = {
      left: Math.min(...points.map((p) => p[0])) - 2,
      right: Math.max(...points.map((p) => p[0])) + 2,
      top: Math.min(...points.map((p) => p[1])) - 2,
      bottom: Math.max(...points.map((p) => p[1])) + 2,
    };
    const dx = m.xx * tractor.dx + m.xy * tractor.dy,
      dy = m.yx * tractor.dx + m.yy * tractor.dy;
    const shift = reserve(
      rect,
      bodies,
      [
        { x: -dy, y: dx },
        { x: dy, y: -dx },
        { x: -dx, y: -dy },
        { x: dx, y: dy },
        { x: 0, y: 1 },
        { x: 0, y: -1 },
        { x: 1, y: 0 },
        { x: -1, y: 0 },
      ],
      1,
    );
    const bounds = shifted(rect, shift);
    bodies.push(bounds);
    placements.set(t.id, { shift, trailer, bounds });
    if (t.moving) routeOffsets.set(t.leg, shift);
  }
  const labels: {
    id: string;
    rect: Rect;
    ink: string;
    fraction: number | null;
    anchor: Pt;
  }[] = [];
  for (const { leg, progress } of routes) {
    const tail = position(leg.road, progress),
      split: Pt = [tail.x, tail.y];
    c.save();
    c.setLineDash([5, 4]);
    c.lineWidth = 2;
    c.lineCap = "round";
    function dashed(points: Pt[], color: string) {
      c.beginPath();
      let length = 0,
        prev: Pt | undefined;
      for (const point of points) {
        const p = P(...point, 1),
          offset = routeOffsets.get(leg);
        if (offset) {
          const f = Math.max(
            0,
            1 - Math.hypot(point[0] - tail.x, point[1] - tail.y) / 50,
          );
          p[0] += offset.x * f;
          p[1] += offset.y * f;
        }
        if (prev) {
          c.lineTo(...p);
          length += Math.hypot(p[0] - prev[0], p[1] - prev[1]);
        } else c.moveTo(...p);
        prev = p;
      }
      c.strokeStyle = color;
      c.stroke();
      return length;
    }
    c.lineDashOffset = dashed(
      [...leg.road.points.slice(0, tail.segment + 1), split],
      "rgba(255,255,255,.42)",
    );
    dashed([split, ...leg.road.points.slice(tail.segment + 1)], "#ffffff");
    c.restore();
  }
  for (const t of trucks) {
    const { x, y, id, role, pose: tractor } = t,
      own = role !== "partner";
    const top = own ? "#b8a5ff" : "#8bdfe6",
      face = own ? "#8065ce" : "#428fa7";
    const { shift, trailer, bounds } = placements.get(id)!;
    c.save();
    c.translate(shift.x, shift.y);
    heading = tractor;
    pad(x - 2, y - 1, 36, 14, 0, "#111e2d");
    trailerPivot = [x + 24, y + 5.5];
    heading = trailer;
    function wheel(w: number) {
      const [wx, wy] = P(x + w, y + 11, 2);
      c.fillStyle = "#0b1320";
      c.beginPath();
      c.ellipse(wx, wy, 3.2, 3.8, 0.2, 0, 7);
      c.fill();
      c.fillStyle = "#8995ad";
      c.beginPath();
      c.arc(wx, wy, 1.4, 0, 7);
      c.fill();
      const angle = (tractor.progress * t.leg.road.total) / 3.4;
      line(
        [wx, wy],
        [wx + 1.8 * Math.cos(angle), wy + 2 * Math.sin(angle)],
        "#d7e2ea",
        1,
      );
    }
    wheel(3);
    wheel(19);
    box(x, y, 23, 11, 7, top, face, own ? "#483583" : "#285e74", 4);
    for (let i = 2; i < 23; i += 3)
      line(P(x + i, y + 11, 5), P(x + i, y + 11, 10), "#ffffff48", 0.8);
    trailerPivot = undefined;
    heading = tractor;
    wheel(29);
    box(x + 25, y, 8, 11, 7, top, face, "#45536a", 3);
    pad(x + 29, y + 0.8, 3, 9, 10.3, "#25344c");
    if (t.moving)
      for (const offset of [2, 8]) {
        const lamp = P(x + 33, y + offset, 5);
        poly(
          [lamp, P(x + 43, y + offset - 1, 1), P(x + 43, y + offset + 2, 1)],
          "rgba(255,239,177,.28)",
        );
        line(lamp, P(x + 33, y + offset + 1.5, 5), "#fff1bb", 1.4);
      }
    c.restore();
    heading = undefined;
    const px = (bounds.left + bounds.right) / 2,
      py = bounds.top - 5;
    c.font = '600 10px "Microsoft YaHei", sans-serif';
    const width = c.measureText(id).width + 11;
    const event = state[id];
    const fraction =
      event?.action === "work" && event.end !== null && event.end > event.time
        ? Math.max(
            0,
            Math.min(1, (minute - event.time) / (event.end - event.time)),
          )
        : null;
    const rect = {
      left: px - width / 2,
      right: px + width / 2,
      top: py - 12,
      bottom: py + (fraction === null ? 4 : 6),
    };
    labels.push({
      id,
      rect,
      ink: id === selected ? "#ffe6a8" : own ? "#ddd1ff" : "#abe8ed",
      fraction,
      anchor: [px, bounds.top],
    });
    hits.push({ id, x: px, y: (bounds.top + bounds.bottom) / 2 });
  }
  const occupied = [...bodies];
  // One helmet represents one staffed team, independently of the number of vehicles
  // in a paired job. Off-shift crews are listed in the roster only.
  for (const [index, crew] of crews.entries()) {
    if (!crew.shift && !crew.active) continue;
    const bay = crew.active && spots[crew.active.bay];
    const [px, py] = bay
      ? P(bay[0] + 40, bay[1] + 22)
      : P(-58 + (index % 6) * 15, 100 + Math.floor(index / 6) * 24);
    const footprint = {
      left: px - 5,
      right: px + 7,
      top: py - 19,
      bottom: py + 2,
    };
    const offset = reserve(
      footprint,
      occupied,
      [
        { x: 1, y: 0 },
        { x: -1, y: 0 },
        { x: 0, y: -1 },
        { x: 0, y: 1 },
      ],
      2,
    );
    occupied.push(shifted(footprint, offset));
    const x = px + offset.x,
      y = py + offset.y;
    const arm = crew.active ? Math.sin(minute * 5 + index) * 2 : 0;
    line([x - 1, y - 6], [x - 2, y], "#a7bfca", 2);
    line([x + 1, y - 6], [x + 3, y], "#a7bfca", 2);
    poly(
      [
        [x - 3, y - 13],
        [x + 3, y - 13],
        [x + 3, y - 5],
        [x - 3, y - 5],
      ],
      crew.active ? "#ffa74d" : "#86c3c3",
    );
    line([x - 3, y - 9], [x + 3, y - 9], "#fff0b0", 1.4);
    line([x + 2, y - 12], [x + 5, y - 8 + arm], "#e2b88c", 2);
    c.beginPath();
    c.arc(x, y - 15, 2.7, 0, 2 * Math.PI);
    c.fillStyle = "#dab48e";
    c.fill();
    c.beginPath();
    c.arc(x, y - 16, 3, Math.PI, 2 * Math.PI);
    c.fillStyle = "#ffe27e";
    c.fill();
    line([x - 3.5, y - 16], [x + 3.5, y - 16], "#ffe27e", 1.4);
    hits.push({ id: crew.id, x, y: y - 9, crew: true });
  }
  for (const label of labels) {
    const offset = reserve(
      label.rect,
      occupied,
      [
        { x: 0, y: -1 },
        { x: 0, y: 1 },
        { x: -1, y: 0 },
        { x: 1, y: 0 },
      ],
      2,
    );
    const r = shifted(label.rect, offset);
    occupied.push(r);
    const x = (r.left + r.right) / 2,
      y = r.top + 12;
    if (Math.hypot(offset.x, offset.y) > 4)
      line(
        label.anchor,
        [
          Math.max(r.left, Math.min(x, r.right)),
          Math.max(r.top, Math.min(label.anchor[1], r.bottom)),
        ],
        "#8394a1",
        0.75,
      );
    tag(x, y, label.id, label.ink, "#172334");
    if (label.fraction !== null) {
      line([x - 13, y + 4], [x + 13, y + 4], "#34485b", 2);
      line(
        [x - 13, y + 4],
        [x - 13 + 26 * label.fraction, y + 4],
        "#86dfc6",
        2,
      );
    }
    hits.push({ id: label.id, x, y: y - 4 });
  }
  return hits;
}
