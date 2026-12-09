import { viewport } from "./parkView";

export const weatherNames = {
  clear: "晴",
  wind: "阵风",
  rain: "阵雨",
  storm: "雷雨",
  snow: "降雪",
} as const;
export type Weather = keyof typeof weatherNames;
export type WeatherMode = Weather | "auto";
const stages: [number, Weather][] = [
  [0, "clear"],
  [0.14, "wind"],
  [0.32, "rain"],
  [0.54, "storm"],
  [0.76, "rain"],
  [0.82, "snow"],
  [0.94, "clear"],
];

export function weatherAt(
  mode: WeatherMode,
  minute: number,
  end: number,
  manualStart: number,
) {
  if (mode !== "auto") return { kind: mode, start: manualStart };
  const cycle = Math.max(1, Math.min(90, end));
  const base = Math.floor(minute / cycle) * cycle;
  let stage = stages[0];
  for (const next of stages) if (minute - base >= next[0] * cycle) stage = next;
  return { kind: stage[1], start: base + stage[0] * cycle };
}

function noise(seed: number) {
  const v = Math.sin(seed * 12.9898 + 78.233) * 43758.5453;
  return v - Math.floor(v);
}
const particles = Array.from({ length: 110 }, (_, i) => ({
  x: noise(i) * 750,
  y: noise(i + 111) * 330,
  depth: 0.45 + 0.55 * noise(i + 222),
}));
function wrap(n: number, period: number) {
  return ((n % period) + period) % period;
}

/** Weather is a deterministic replay overlay, independent of solver costs and events. */
export function paintWeather(
  canvas: HTMLCanvasElement,
  weather: ReturnType<typeof weatherAt>,
  minute: number,
  reduced: boolean,
) {
  const { kind, start } = weather;
  if (kind === "clear") return;
  const c = canvas.getContext("2d")!,
    { width: w, height: h } = viewport;
  const time = reduced ? 0 : minute;
  c.save();
  c.setTransform(canvas.width / w, 0, 0, canvas.height / h, 0, 0);
  const storm = kind === "storm";
  const wash = c.createLinearGradient(0, 0, w, h);
  wash.addColorStop(
    0,
    storm
      ? "rgba(19,27,57,.38)"
      : kind === "rain"
        ? "rgba(27,52,77,.25)"
        : "rgba(142,164,178,.09)",
  );
  wash.addColorStop(1, storm ? "rgba(51,74,104,.14)" : "rgba(34,59,75,.03)");
  c.fillStyle = wash;
  c.fillRect(0, 0, w, h);
  c.lineCap = "round";
  if (kind === "snow") {
    c.fillStyle = "rgba(237,247,255,.84)";
    c.beginPath();
    for (const p of particles) {
      const drift = Math.sin(time * 0.72 + p.y) * 8 * p.depth;
      const x = wrap(p.x + time * 9 * p.depth + drift, w + 8) - 4;
      const y = wrap(p.y + time * 25 * p.depth, h + 8) - 4;
      const radius = 2 * p.depth * p.depth;
      c.moveTo(x + radius, y);
      c.arc(x, y, radius, 0, Math.PI * 2);
    }
    c.fill();
  } else if (kind === "wind") {
    c.strokeStyle = "rgba(200,226,228,.56)";
    c.lineWidth = 1;
    c.beginPath();
    for (const p of particles.slice(0, 16)) {
      const x = wrap(p.x + time * 96 * p.depth, w + 70) - 60,
        y = (p.y % h) + Math.sin(time * 0.6 + p.x) * 3;
      c.moveTo(x, y);
      c.bezierCurveTo(x + 9, y - 5, x + 22, y + 5, x + 42 * p.depth, y - 2);
    }
    c.stroke();
  } else {
    c.strokeStyle = storm ? "rgba(202,220,255,.60)" : "rgba(167,207,235,.48)";
    c.lineWidth = storm ? 1.2 : 0.9;
    c.beginPath();
    for (let i = 0; i < (storm ? particles.length : 64); i++) {
      const p = particles[i];
      const x = wrap(p.x + time * (storm ? 90 : 38) * p.depth, w + 32) - 18;
      const y = wrap(p.y + time * 175 * p.depth, h + 26) - 18;
      c.moveTo(x, y);
      c.lineTo(x + (storm ? 9 : 4) * p.depth, y + (storm ? 15 : 10) * p.depth);
    }
    c.stroke();
    const phase = wrap(minute - start, 18);
    if (storm && phase < 1.1) {
      const strike = Math.floor((minute - start) / 18),
        x = w * (0.24 + 0.54 * noise(strike + 31));
      const alpha = reduced ? 0.65 : Math.max(0, 1 - phase / 1.1);
      if (!reduced) {
        c.fillStyle = "rgba(159,186,233," + 0.1 * alpha + ")";
        c.fillRect(0, 0, w, h);
      }
      c.strokeStyle = "rgba(233,241,255," + alpha + ")";
      c.lineWidth = 1.9;
      c.beginPath();
      c.moveTo(x, 0);
      c.lineTo(x - 14, 22);
      c.lineTo(x - 5, 20);
      c.lineTo(x - 29, 52);
      c.moveTo(x - 14, 22);
      c.lineTo(x - 27, 26);
      c.lineTo(x - 34, 38);
      c.stroke();
    }
  }
  c.restore();
}
