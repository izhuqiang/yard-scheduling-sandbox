import assert from "node:assert/strict";
import { createServer } from "vite";

// Record actual projected draw commands, including articulated trailers and
// screen displacements. This also checks that labels do not cover other trucks.
function canvas() {
  let offset, path, label;
  const bodies = [],
    labels = [];
  const context = new Proxy(
    {
      createLinearGradient: () => ({ addColorStop() {} }),
      measureText: (text) => ({ width: text.length * 6 }),
      setTransform() {
        bodies.length = 0;
        labels.length = 0;
      },
      translate(x, y) {
        offset = { x, y };
        path = [];
      },
      restore() {
        if (offset) {
          bodies.push(path);
          offset = undefined;
        }
      },
      moveTo(x, y) {
        if (offset) path.push([x + offset.x, y + offset.y]);
      },
      lineTo(x, y) {
        if (offset) path.push([x + offset.x, y + offset.y]);
      },
      ellipse(x, y, rx, ry) {
        if (offset)
          path.push(
            [x + offset.x - rx, y + offset.y - ry],
            [x + offset.x + rx, y + offset.y + ry],
          );
      },
      arc(x, y, r) {
        this.ellipse(x, y, r, r);
      },
      roundRect(x, y, w, h) {
        label = [x, y, x + w, y + h];
      },
      fillText(id) {
        if (label && vehicles.has(id)) labels.push(label);
      },
    },
    { get: (obj, key) => (key in obj ? obj[key] : () => {}) },
  );
  return {
    width: 1360,
    height: 580,
    getContext: () => context,
    bodies,
    labels,
  };
}

const vehicles = new Set();
globalThis.document = { createElement: () => canvas() };
const vite = await createServer({
  optimizeDeps: { noDiscovery: true, include: [] },
  server: { middlewareMode: true, hmr: false },
  appType: "custom",
});
try {
  const { drawYard } = await vite.ssrLoadModule("/src/yardMap.ts");
  const { stateAt } = await vite.ssrLoadModule("/src/data.ts");
  const ids = ["T1", "T2", "T3", "T4", "T5", "T6"];
  let scene = {
    name: "fixture",
    vehicles: ids.map((id, i) => ({ id, role: i % 2 ? "partner" : "fleet" })),
    resources: [
      { kind: "bay", id: "S1" },
      { kind: "bay", id: "S2" },
      { kind: "bay", id: "S3" },
    ],
  };
  const events = ids
    .flatMap((vehicle, i) => [
      { vehicle, time: 5, location: "road", action: "drive", end: 12 },
      { vehicle, time: 12, location: "gate", action: "queue" },
      {
        vehicle,
        time: 18,
        location: "S" + (1 + Math.floor(i / 2)),
        action: "work",
        end: 40,
      },
      { vehicle, time: 40, location: "exit", action: "depart" },
    ])
    .sort((a, b) => a.time - b.time)
    .map((e, seq) => ({ ...e, seq }));
  let streams = [events];
  if (process.env.YARD_RUN_URL) {
    const base = process.env.YARD_RUN_URL;
    const get = async (url) => {
      const res = await fetch(url);
      assert.ok(res.ok);
      return res.json();
    };
    const run = await get(base);
    scene = (await get(new URL("/api/scenarios/" + run.snapshot, base))).data;
    streams = await Promise.all(
      ["B", "C"].map((plan) => get(base + "/events?plan=" + plan)),
    );
  }
  scene.vehicles.forEach((v) => vehicles.add(v.id));
  for (const perspective of ["oblique", "overhead", "gate", "bay"])
    for (const stream of streams) {
      const surface = canvas();
      const render = (t) =>
        drawYard(
          surface,
          scene,
          stream,
          stateAt(stream, t),
          t,
          "",
          undefined,
          [],
          perspective,
        );
      const end = Math.max(...stream.map((e) => e.time));
      for (let tick = 0; tick <= end * 10; tick++) {
        const t = tick / 10;
        render(t);
        const rects = surface.bodies
          .map((points) => [
            Math.min(...points.map((p) => p[0])),
            Math.min(...points.map((p) => p[1])),
            Math.max(...points.map((p) => p[0])),
            Math.max(...points.map((p) => p[1])),
          ])
          .concat(surface.labels);
        for (let i = 0; i < rects.length; i++)
          for (const b of rects.slice(i + 1)) {
            const a = rects[i];
            assert.ok(
              a[2] <= b[0] || b[2] <= a[0] || a[3] <= b[1] || b[3] <= a[1],
              "Overlap at minute " + t,
            );
          }
      }
      const before = render(end / 2);
      render(end / 3);
      assert.deepEqual(render(end / 2), before);
      console.log(
        "PASS:",
        perspective,
        end * 10 + 1,
        "sampled frames, including simultaneous traffic and rewind",
      );
    }
} finally {
  await vite.close();
}
