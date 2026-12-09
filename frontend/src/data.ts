import { defineStore } from "pinia";
export type Side = "B" | "C";
export const TUAS_MIDDAY = "新加坡大士 · 午间调度";
// Old runs retain their immutable input. Use the current demo name in the UI and exports.
export function displaySceneName(name: string) {
  return name === "绫濑 TG · 午间调度" ? TUAS_MIDDAY : name;
}
export interface Vehicle {
  id: string;
  eta: number;
  target: number;
  location: "gate" | "service";
  role: "fleet" | "partner";
}
export interface Resource {
  id: string;
  kind: "bay" | "crew";
  windows: number[][];
}
export interface Scene {
  name: string;
  origin: string;
  now: number;
  horizon: number;
  vehicles: Vehicle[];
  resources: Resource[];
  jobs: Job[];
  capacity: number;
  travel: number;
  original?: { job: string; start: number; crew: string; locked: boolean }[];
}
export interface Job {
  id: string;
  name: string;
  vehicles: string[];
  duration: number;
  bays: string[];
  crews: string[];
  assigned_crew?: string | null;
}
export interface Slot {
  job: string;
  start: number;
  end: number;
  bay: string;
  crew: string;
  name: string;
  vehicles: string[];
}
export interface ReplayEvent {
  time: number;
  seq: number;
  vehicle: string;
  location: string;
  action: string;
  job: string | null;
  end: number | null;
}
export interface Row {
  id: string;
  eta: number;
  role: string;
  departure: number | null;
  wait: number;
  added: boolean;
  changed: boolean;
  jobs: Slot[];
  waiting: Record<string, number>;
}
export interface Metrics {
  wait: number;
  delay: number;
  max_delay: number;
  departed: number;
  unfinished: number;
  operations: number;
  changed: number;
  added: number;
  shift: number;
  service: number;
  gate: number;
  yard: number;
  utilization: Record<string, number | null>;
}
export interface Plan {
  status: string;
  available: boolean;
  elapsed_ms: number;
  deviation: string | null;
  blocked: { job: string; reason: string }[];
  metrics: Metrics | null;
  rows: Row[];
}
export interface Comparison {
  window: number;
  plans: Record<Side, Plan>;
}
export const statusNames: Record<string, string> = {
  optimal: "已得最优解",
  feasible: "可行方案",
  partial: "部分未排",
  infeasible: "已证无解",
  timeout: "限时未找到方案",
  model_error: "模型错误",
  invalid_plan: "执行偏差",
  done: "已完成",
  queued: "排队中",
  running: "计算中",
  failed: "失败",
  interrupted: "已中断",
};
export const useClock = defineStore("clock", {
  state: () => ({ minute: 0, playing: false, speed: 2, selected: "" }),
});
export function stateAt(stream: ReplayEvent[], minute: number) {
  const state: Record<string, ReplayEvent> = {};
  for (const e of stream) {
    if (e.time > minute) break;
    state[e.vehicle] = e;
  }
  return state;
}
export function clockTime(origin: string, minute: number | null) {
  if (minute === null) return "—";
  const day = origin.slice(0, 10),
    local = new Date(origin.slice(0, 19) + "Z");
  local.setUTCMinutes(local.getUTCMinutes() + Math.floor(minute));
  const iso = local.toISOString();
  return (
    (iso.slice(0, 10) !== day ? iso.slice(5, 10) + " " : "") + iso.slice(11, 16)
  );
}
export async function api<T>(url: string, data?: unknown): Promise<T> {
  const r = await fetch(
    "/api/" + url,
    data === undefined
      ? {}
      : {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify(data),
        },
  );
  const body = await r.json();
  if (!r.ok)
    throw Error(
      typeof body.detail === "string"
        ? body.detail
        : JSON.stringify(body.detail),
    );
  return body;
}
