<script setup lang="ts">
import { computed, onMounted, onBeforeUnmount, ref, watch } from "vue";
import {
  Activity,
  Boxes,
  Clock3,
  Database,
  Download,
  GitCompareArrows,
  History,
  Layers3,
  ListFilter,
  MapPin,
  Pause,
  Play,
  Plus,
  RotateCcw,
  Route,
  SlidersHorizontal,
  Upload,
  X,
  Zap,
  ArrowRight,
} from "lucide-vue-next";
import { ElDialog } from "element-plus";
import "element-plus/es/components/dialog/style/css";
import PlanImpact from "./PlanImpact.vue";
import { viewNames, type Perspective } from "./parkView";
import YardMap from "./YardMap.vue";
import { weatherAt, weatherNames, type WeatherMode } from "./weather";
import {
  api,
  clockTime,
  displaySceneName,
  stateAt,
  statusNames,
  useClock,
  type Scene,
  type ReplayEvent,
  type Comparison,
  type Side,
  type Row,
  type Job,
} from "./data";
const clock = useClock(),
  sides: Side[] = ["B", "C"];
const examples = ref<Record<string, Scene>>({}),
  example = ref("tuas-midday"),
  scene = ref<Scene>(),
  result = ref<Comparison>();
const streams = ref<Record<Side, ReplayEvent[]>>({ B: [], C: [] }),
  snapshot = ref(""),
  runId = ref(""),
  weight = ref(0.5),
  savedWeight = ref(0.5),
  busy = ref(false),
  message = ref(""),
  error = ref("");
const mode = ref<"eta" | "insert" | "crew">("eta"),
  vehicle = ref("PT-01"),
  delay = ref(15),
  newId = ref("T2-N01"),
  newEta = ref(45),
  maintenance = ref(true),
  source = ref("gate"),
  atFrame = ref(false);
const panel = ref(""),
  file = ref<HTMLInputElement>(),
  tab = ref("all");
let frame = 0;
interface HistoryRow {
  id: string;
  status: string;
  created: string;
  name: string;
  params: { weight: number };
}
const history = ref<HistoryRow[]>([]);
const detailFromSchedule = ref(false);
const perspectives = ref<Perspective[]>(["oblique", "overhead", "gate", "bay"]);
const fitReplay = ref(true);
const weatherMode = ref<WeatherMode>("auto");
const weatherStart = ref(0);
const weather = computed(() =>
  weatherAt(
    weatherMode.value,
    clock.minute,
    result.value?.window ?? 90,
    weatherStart.value,
  ),
);
function chooseWeather(mode: WeatherMode) {
  weatherStart.value = clock.minute;
  weatherMode.value = mode;
}
const dispatchJob = ref(""),
  dispatchCrew = ref("");
const dispatchable = computed(() => {
  const s = scene.value;
  if (!s) return [];
  const locked = new Set(
    (s.original ?? [])
      .filter((a) => a.locked || a.start <= s.now)
      .map((a) => a.job),
  );
  if (atFrame.value) {
    for (const row of result.value?.plans.C.rows ?? [])
      for (const a of row.jobs) {
        if (a.start <= Math.floor(clock.minute)) locked.add(a.job);
      }
  }
  return s.jobs.filter((j) => !locked.has(j.id));
});
const selectedJob = computed(() =>
  dispatchable.value.find((j) => j.id === dispatchJob.value),
);
watch(
  dispatchable,
  (jobs) => {
    if (!jobs.some((j) => j.id === dispatchJob.value))
      dispatchJob.value = jobs[0]?.id ?? "";
  },
  { immediate: true },
);
watch(selectedJob, (job) => {
  dispatchCrew.value = job?.assigned_crew ?? "";
});
const pages = [
  { id: "replay", label: "场站回放", icon: Layers3 },
  { id: "editor", label: "调度设置", icon: SlidersHorizontal },
  { id: "analysis", label: "优化分析", icon: GitCompareArrows },
  { id: "history", label: "运行记录", icon: History },
  { id: "schedule", label: "逐车时刻表", icon: ListFilter },
] as const;
type Page = (typeof pages)[number]["id"];
const page = ref<Page>("replay");
function changePage(id: Page) {
  if (id !== "replay") clock.playing = false;
  page.value = id;
  if (id === "history") void records();
}
function navigateTabs(event: KeyboardEvent) {
  const index = pages.findIndex((p) => p.id === page.value);
  const next =
    event.key === "Home"
      ? 0
      : event.key === "End"
        ? pages.length - 1
        : event.key === "ArrowRight"
          ? (index + 1) % pages.length
          : event.key === "ArrowLeft"
            ? (index + pages.length - 1) % pages.length
            : -1;
  if (next < 0) return;
  event.preventDefault();
  changePage(pages[next].id);
  document.getElementById("nav-" + pages[next].id)?.focus();
}
function jumpToEvent(event: Event) {
  const select = event.target as HTMLSelectElement;
  if (select.value) seek(Number(select.value));
  select.value = "";
}
const t = (m: number | null) =>
  clockTime(scene.value?.origin || "2026-12-09T12:00:00", m);
const states = computed(() => ({
  B: stateAt(streams.value.B, clock.minute),
  C: stateAt(streams.value.C, clock.minute),
}));
const baseCar = computed(() =>
  scene.value?.vehicles.find((v) => v.id === vehicle.value),
);
const focus = computed(() =>
  sides.map((k) =>
    result.value?.plans[k].rows.find((r) => r.id === clock.selected),
  ),
);
const stage = (side: Side, id: string) => {
  const e = states.value[side][id];
  if (!e) return "待到达";
  return (
    {
      queue: "入口排队",
      depart: "已离场",
      park: "服务区等待",
      drive: "行驶中",
      wait: "场内待工",
      work: e.location + " 作业中",
    } as Record<string, string>
  )[e.action];
};
const stageColor = (k: Side, id: string) => {
  const e = states.value[k][id];
  return e?.action === "work"
    ? "working"
    : e?.action === "depart"
      ? "departed"
      : e?.action === "queue"
        ? "waiting"
        : "";
};
function rows(k: Side) {
  return (result.value?.plans[k].rows || []).filter(
    (r) =>
      tab.value === "all" ||
      (states.value[k][r.id] && states.value[k][r.id].action !== "depart"),
  );
}
function delta(id: string) {
  const a = result.value?.plans.B.rows.find((r) => r.id === id)?.departure,
    b = result.value?.plans.C.rows.find((r) => r.id === id)?.departure;
  return a == null || b == null ? null : b - a;
}
function count(k: Side, place: string) {
  return Object.values(states.value[k]).filter((e) => e.location === place)
    .length;
}
function detail(id: string) {
  detailFromSchedule.value = page.value === "schedule";
  clock.selected = id;
  panel.value = "detail";
}
const milestones = computed(() => {
  const e = streams.value.C;
  const direct = new Set(
    scene.value?.vehicles.filter((v) => v.location === "gate").map((v) => v.id),
  );
  const entry = [...streams.value.B, ...e]
    .filter((event) => event.action === "queue" && direct.has(event.vehicle))
    .sort((a, b) => a.time - b.time)[0];
  const firstDrive = sides
    .map((k) => streams.value[k].find((x) => x.action === "drive"))
    .filter((x): x is ReplayEvent => !!x)
    .sort((a, b) => a.time - b.time)[0];
  return [
    entry && {
      ...entry,
      action: "approach",
      time: entry.time ? Math.max(0, entry.time - 1) : 0,
    },
    firstDrive,
    e.find((x) => x.action === "work"),
    e.find((x) => x.action === "depart"),
  ].filter(Boolean) as ReplayEvent[];
});
function seek(n: number) {
  clock.playing = false;
  clock.minute = Math.min(result.value?.window || 0, Math.max(0, n));
}
function toggle() {
  if (clock.minute >= (result.value?.window || 0)) seek(0);
  clock.playing = !clock.playing;
}
watch(
  () => clock.playing,
  (playing) => {
    cancelAnimationFrame(frame);
    if (!playing) return;
    let previous = performance.now();
    function advance(now: number) {
      if (!clock.playing) return;
      const elapsed = Math.min(100, now - previous);
      previous = now;
      const end = result.value?.window ?? 0;
      clock.minute = Math.min(
        end,
        clock.minute + (elapsed * clock.speed) / 1000,
      );
      if (clock.minute >= end) clock.playing = false;
      else frame = requestAnimationFrame(advance);
    }
    frame = requestAnimationFrame(advance);
  },
);
onBeforeUnmount(() => cancelAnimationFrame(frame));
function inspectDecision(vehicle: string, minute: number) {
  seek(minute);
  clock.selected = vehicle;
  changePage("replay");
}
async function guarded(fn: () => Promise<void>) {
  if (busy.value) return;
  busy.value = true;
  error.value = "";
  clock.playing = false;
  try {
    await fn();
  } catch (e) {
    error.value = e instanceof Error ? e.message : String(e);
  } finally {
    busy.value = false;
    message.value = "";
  }
}
async function loadRun(id: string) {
  let r = await api<any>("runs/" + id);
  while (["queued", "running"].includes(r.status)) {
    message.value = statusNames[r.status];
    await new Promise((ok) => setTimeout(ok, 300));
    r = await api<any>("runs/" + id);
  }
  if (r.status !== "done")
    throw Error(r.error || statusNames[r.status] || r.status);
  const [s, comp, b, c] = await Promise.all([
    api<{ data: Scene }>("scenarios/" + r.snapshot),
    api<Comparison>("runs/" + id + "/comparison"),
    api<ReplayEvent[]>("runs/" + id + "/events?plan=B"),
    api<ReplayEvent[]>("runs/" + id + "/events?plan=C"),
  ]);
  scene.value = { ...s.data, name: displaySceneName(s.data.name) };
  result.value = comp;
  streams.value = { B: b, C: c };
  snapshot.value = r.snapshot;
  runId.value = id;
  weight.value = savedWeight.value = r.params.weight;
  example.value =
    Object.keys(examples.value).find(
      (k) => examples.value[k].name === scene.value?.name,
    ) || "imported";
  vehicle.value =
    s.data.vehicles.find((v) => v.role === "partner")?.id ||
    s.data.vehicles[0].id;
  while (
    s.data.vehicles.some(
      (v) => v.id === newId.value || v.id === newId.value + "-P",
    )
  )
    newId.value += "N";
  clock.selected = "";
  seek(
    Math.min(
      comp.window,
      Math.max(
        s.data.now,
        (c.find((e) => e.action === "depart")?.time || 50) - 1,
      ),
    ),
  );
  localStorage.setItem("yard.latest", id);
  window.history.replaceState(null, "", "#" + id);
}
async function submit(id: string, changes: unknown[] = [], fromFrame = false) {
  const run = await api<{ id: string }>("runs", {
    snapshot_id: id,
    weight: weight.value,
    changes,
    ...(fromFrame
      ? {
          at: Math.floor(clock.minute),
          basis_run: runId.value,
          basis_plan: "C",
        }
      : {}),
  });
  await loadRun(run.id);
  changePage("replay");
}
async function openScene(s: Scene) {
  const snap = await api<{ id: string }>("scenarios", s);
  await submit(snap.id);
}
function chooseExample(e: Event) {
  const value = (e.target as HTMLSelectElement).value;
  if (examples.value[value]) guarded(() => openScene(examples.value[value]));
}
function execute() {
  guarded(async () => {
    const s = scene.value!;
    let changes: unknown[];
    if (mode.value === "crew") {
      if (!selectedJob.value) throw Error("当前时刻没有可派工作业");
      changes = [
        {
          type: "crew",
          job: selectedJob.value.id,
          crew: dispatchCrew.value || null,
        },
      ];
    } else if (mode.value === "eta") {
      if (!baseCar.value) throw Error("请选择车辆");
      changes = [
        {
          type: "eta",
          vehicle: vehicle.value,
          eta: baseCar.value.eta + Number(delay.value),
        },
      ];
    } else {
      const id = newId.value.trim(),
        partner = id + "-P",
        eta = Number(newEta.value);
      if (!id) throw Error("请输入车辆编号");
      const swap = s.jobs.find((j) => j.vehicles.length >= 2) || s.jobs[0],
        maint = s.jobs.find((j) => j.name.includes("维保"));
      if (maintenance.value && !maint)
        throw Error("当前场景未配置维保作业模板");
      const jobs: Job[] = [
        {
          id: id + "-X",
          name: swap.name,
          vehicles: [id, partner],
          duration: swap.duration,
          bays: swap.bays,
          crews: swap.crews,
        },
      ];
      if (maintenance.value && maint)
        jobs.push({
          ...{
            id: id + "-M",
            name: maint.name,
            vehicles: [id],
            duration: maint.duration,
            bays: maint.bays,
            crews: maint.crews,
          },
          ...{ baseline_after: [id + "-X"] },
        });
      changes = [
        {
          type: "insert",
          vehicles: [
            { id, eta, target: eta + 90, location: source.value },
            {
              id: partner,
              eta: eta + Number(delay.value),
              target: eta + 90,
              role: "partner",
            },
          ],
          jobs,
        },
      ];
    }
    await submit(snapshot.value, changes, atFrame.value);
  });
}
async function records() {
  try {
    history.value = await api<HistoryRow[]>("runs");
  } catch (e) {
    error.value = String(e);
  }
}
function restore(id: string) {
  panel.value = "";
  guarded(async () => {
    const prior = await api<{
      snapshot: string;
      status: string;
      params: { weight: number; seconds: number; cutoff: number | null };
    }>("runs/" + id);
    if (["failed", "interrupted"].includes(prior.status)) {
      const retry = await api<{ id: string }>("runs", {
        snapshot_id: prior.snapshot,
        weight: prior.params.weight,
        seconds: prior.params.seconds,
        cutoff: prior.params.cutoff,
      });
      await loadRun(retry.id);
    } else await loadRun(id);
    changePage("replay");
  });
}
async function importFile(e: Event) {
  const input = e.target as HTMLInputElement,
    f = input.files?.[0];
  if (f) await guarded(async () => openScene(JSON.parse(await f.text())));
  input.value = "";
}
function exportScene() {
  const u = URL.createObjectURL(
    new Blob([JSON.stringify(scene.value, null, 2)], {
      type: "application/json",
    }),
  );
  const a = document.createElement("a");
  a.href = u;
  a.download = (scene.value?.name || "scenario") + ".json";
  a.click();
  setTimeout(() => URL.revokeObjectURL(u), 1000);
}
onMounted(() =>
  guarded(async () => {
    examples.value = await api("examples");
    const last = location.hash.slice(1) || localStorage.getItem("yard.latest");
    if (last) {
      try {
        await loadRun(last);
        return;
      } catch (e) {
        if (location.hash) throw e;
      }
    }
    await openScene(examples.value["tuas-midday"]);
  }),
);
function routeText(r: Row | undefined) {
  return r?.jobs.map((a) => a.name + " · " + a.bay).join(" → ") || "—";
}
</script>
<template>
  <header>
    <div class="brand">
      <div class="logo"><Boxes :size="25" /></div>
      <div>场站动态排程</div>
    </div>
    <nav
      class="workspace-tabs"
      role="tablist"
      aria-label="工作区"
      @keydown="navigateTabs"
    >
      <button
        v-for="item in pages"
        :key="item.id"
        role="tab"
        :id="'nav-' + item.id"
        :aria-controls="'view-' + item.id"
        :aria-selected="page === item.id"
        :tabindex="page === item.id ? 0 : -1"
        @click="changePage(item.id)"
      >
        <component :is="item.icon" /> {{ item.label }}
      </button>
    </nav>
    <div class="header-end">
      <span class="light"></span
      >{{ busy ? message || "连接中" : error ? "请检查提示" : "引擎就绪" }}
    </div>
  </header>
  <main
    :class="{
      'replay-main': page === 'replay',
      'fit-replay': page === 'replay' && fitReplay,
    }"
  >
    <p class="error" role="alert" v-if="error && page !== 'editor'">
      {{ error }} <button @click="error = ''"><X /></button>
    </p>
    <section
      class="card simulation"
      v-show="page === 'replay'"
      role="tabpanel"
      id="view-replay"
      aria-labelledby="nav-replay"
    >
      <div
        v-for="(perspective, index) in perspectives"
        :key="index"
        class="dual view-pair"
        :data-perspective="perspective"
      >
        <article v-for="k in sides" :key="k" :class="['mapcard', k]">
          <div class="maptitle">
            <span class="letter">{{ k }}</span>
            <h3>{{ k === "B" ? "固定规则排程" : "滚动优化排程" }}</h3>
            <select
              class="view-choice"
              v-model="perspectives[index]"
              :aria-label="'第' + (index + 1) + '排对比视角（方案 ' + k + '）'"
              title="切换本排两幅图的视角"
            >
              <option v-for="(name, key) in viewNames" :key="key" :value="key">
                {{ name }}
              </option>
            </select>
            <span class="mapstatus"
              >●
              {{ statusNames[result?.plans[k].status || ""] || "载入中" }}</span
            >
          </div>
          <template v-if="scene && result?.plans[k].available"
            ><YardMap
              :weather="weather"
              :weather-mode="weatherMode"
              @weather="chooseWeather"
              :fit-replay="fitReplay"
              :key="perspective"
              :perspective="perspective"
              :rows="result.plans[k].rows"
              :plan="k"
              :end="result.window"
              @select="detail"
              :scene="scene"
              :events="streams[k]"
            />
            <div class="maplegend">
              <b
                >入口排队 {{ count(k, "gate") }} <em>/</em> 服务区
                {{ count(k, "service") }}</b
              >
            </div></template
          >
          <div v-else class="mapempty">
            {{
              result
                ? result.plans[k].deviation ||
                  statusNames[result.plans[k].status]
                : "正在载入场站…"
            }}
          </div>
          <p class="block" v-for="b in result?.plans[k].blocked">
            {{ b.job }} · {{ b.reason }}
          </p>
        </article>
      </div>
      <div class="transport">
        <select
          aria-label="天气模式"
          title="回放天气模拟"
          :value="weatherMode"
          @change="
            chooseWeather(
              ($event.target as HTMLSelectElement).value as WeatherMode,
            )
          "
        >
          <option value="auto">
            天气自动 ·
            {{
              weatherMode === "auto" ? weatherNames[weather.kind] : "随时间变化"
            }}
          </option>
          <option v-for="(name, key) in weatherNames" :value="key">
            {{ name }}
          </option>
        </select>
        <select aria-label="回放布局" v-model="fitReplay">
          <option :value="false">大图滚动</option>
          <option :value="true">一屏八图</option>
        </select>
        <button class="play" :disabled="!result" @click="toggle">
          <Pause v-if="clock.playing" /><Play v-else />{{
            clock.playing ? "暂停" : "播放"
          }}</button
        ><button class="reset" title="回到起点" @click="seek(0)">
          <RotateCcw /></button
        ><select aria-label="回放倍速" v-model.number="clock.speed">
          <option v-for="n in [1, 2, 5, 12]" :value="n">
            {{ n }}×
          </option></select
        ><b class="time">{{ t(clock.minute) }}</b
        ><input
          type="range"
          aria-label="推演时钟"
          :min="0"
          :max="result?.window || 1"
          step=".25"
          :value="clock.minute"
          @input="seek(Number(($event.target as HTMLInputElement).value))"
        /><span class="endtime">{{ t(result?.window ?? null) }}</span
        ><select
          v-if="milestones.length"
          aria-label="跳转关键时刻"
          @change="jumpToEvent"
        >
          <option value="">关键时刻</option>
          <option v-for="e in milestones" :key="e.action" :value="e.time">
            {{
              e.action === "approach"
                ? "货车进场示意"
                : e.action === "drive"
                  ? "首次行驶"
                  : e.action === "work"
                    ? "首次开工"
                    : "首车离场"
            }}
            · {{ t(e.time) }}
          </option>
        </select>
      </div>
    </section>
    <section
      v-if="page === 'editor'"
      class="workspace-page"
      role="tabpanel"
      id="view-editor"
      aria-labelledby="nav-editor"
    >
      <h1>调度设置</h1>
      <div class="page-title">
        <div>
          <p class="scene-meta" v-if="scene">
            {{ scene.vehicles.length }} 辆车 <i>·</i>
            {{ scene.resources.filter((r) => r.kind === "bay").length }} 个工位
            <i>·</i> {{ scene.origin.slice(0, 10) }}
          </p>
        </div>
        <div class="scene-tools">
          <div class="select-wrap">
            <MapPin /><select
              aria-label="演示场景"
              :value="example"
              @change="chooseExample"
              :disabled="busy"
            >
              <option v-if="example === 'imported'" value="imported">
                {{ scene?.name }}
              </option>
              <option v-for="(s, k) in examples" :value="k">
                {{ s.name }}
              </option>
            </select>
          </div>
          <input
            hidden
            ref="file"
            type="file"
            accept=".json"
            @change="importFile"
          />
        </div>
      </div>
      <section class="editor">
        <div class="section-top">
          <div class="switch">
            <button :class="{ active: mode === 'eta' }" @click="mode = 'eta'">
              车辆晚点</button
            ><button
              :class="{ active: mode === 'insert' }"
              @click="mode = 'insert'"
            >
              新车插单
            </button>
            <button :class="{ active: mode === 'crew' }" @click="mode = 'crew'">
              人工派工
            </button>
          </div>
        </div>
        <form id="dispatch-form" @submit.prevent="execute">
          <template v-if="mode === 'crew'">
            <label
              >待派工作业<select v-model="dispatchJob" required>
                <option v-for="j in dispatchable" :value="j.id">
                  {{ j.id }} · {{ j.name }} · {{ j.vehicles.join(" / ") }}
                </option>
              </select></label
            >
            <label
              >指派班组<select v-model="dispatchCrew" :disabled="!selectedJob">
                <option value="">自动分配</option>
                <option v-for="id in selectedJob?.crews" :value="id">
                  {{ id }}
                </option>
              </select></label
            >
            <p v-if="!dispatchable.length">当前时刻没有可派工作业。</p>
          </template>
          <template v-else>
            <label v-if="mode === 'eta'"
              >调度车辆<select v-model="vehicle">
                <option v-for="v in scene?.vehicles" :value="v.id">
                  {{ v.id }} ·
                  {{ v.role === "partner" ? "合作车辆" : "自营车辆" }}
                </option>
              </select></label
            ><label v-else
              >新增车号<input v-model="newId" required maxlength="55"
            /></label>
            <label v-if="mode === 'eta'"
              >预计到达时间
              <div class="field">
                <Clock3 />{{ t(baseCar?.eta ?? null) }} <ArrowRight />
                <b>{{ t(baseCar ? baseCar.eta + Number(delay) : null) }}</b>
              </div></label
            ><label v-else
              >本车到达 · 起点后分钟<input
                type="number"
                v-model.number="newEta"
                min="0"
                max="10080"
                required
            /></label>
            <label
              >合作路况 / 延误<select v-model.number="delay">
                <option v-for="n in [0, 10, 15, 20, 35, 45, 60]" :value="n">
                  {{ n ? "道路延误　+" + n + " 分钟" : "正常到达" }}
                </option>
              </select></label
            >
            <label
              >调度策略 · 保留原计划 → 减少等待
              <div class="rangefield">
                <input
                  aria-label="调度策略"
                  type="range"
                  min="0"
                  max="1"
                  step=".05"
                  v-model.number="weight"
                /><b>{{ weight.toFixed(2) }}</b>
              </div></label
            >
          </template>
        </form>
        <div class="formfoot">
          <label v-if="mode === 'insert'"
            ><input type="checkbox" v-model="maintenance" />附带例行维保</label
          ><select
            v-if="mode === 'insert'"
            aria-label="新车起点"
            v-model="source"
          >
            <option value="gate">入口到达</option>
            <option value="service">服务区到达</option></select
          ><label
            ><input type="checkbox" v-model="atFrame" />从方案 C
            当前时刻重排</label
          >
        </div>
        <p v-if="error" role="alert" class="error">{{ error }}</p>
        <div class="dispatch-actions">
          <button
            class="textbtn"
            :disabled="!scene || busy"
            @click="guarded(() => submit(snapshot))"
          >
            仅重算策略</button
          ><button
            form="dispatch-form"
            class="primary run"
            :disabled="
              busy ||
              !scene ||
              (mode === 'crew' &&
                (!selectedJob ||
                  dispatchCrew === (selectedJob.assigned_crew ?? '')))
            "
          >
            <Zap />{{ busy ? message || "计算中" : "提交并推演" }}
          </button>
        </div>
      </section>
      <footer>
        <span class="file-tools"
          ><button @click="file?.click()" :disabled="busy">
            <Upload />导入场景</button
          ><button
            aria-label="导出场景"
            title="导出场景 JSON"
            @click="exportScene"
            :disabled="!scene"
          >
            <Download />导出场景
          </button></span
        ><button v-if="runId" @click="changePage('history')">
          <Database />运行 {{ runId.slice(0, 8) }} · 已保存
        </button>
      </footer>
    </section>
    <section
      v-if="page === 'analysis'"
      class="workspace-page"
      role="tabpanel"
      id="view-analysis"
      aria-labelledby="nav-analysis"
    >
      <h1>优化分析</h1>
      <PlanImpact
        :result="result"
        :time="t"
        @metrics="panel = 'metrics'"
        @inspect="inspectDecision"
      />
    </section>
    <section
      v-if="page === 'history'"
      class="workspace-page"
      role="tabpanel"
      id="view-history"
      aria-labelledby="nav-history"
    >
      <h1>运行记录</h1>
      <div class="history">
        <button v-for="r in history" @click="restore(r.id)" :disabled="busy">
          <div>
            <strong>{{ displaySceneName(r.name) }}</strong
            ><small
              >{{ new Date(r.created).toLocaleString("zh-CN") }} ·
              {{ r.id.slice(0, 8) }} · 权重 {{ r.params.weight }}</small
            >
          </div>
          <span
            >{{ statusNames[r.status] }} ·
            {{
              ["failed", "interrupted"].includes(r.status) ? "重新推演" : "打开"
            }}
            →</span
          >
        </button>
        <p v-if="!history.length">暂无历史运行</p>
      </div>
    </section>
    <section
      v-if="page === 'schedule'"
      class="workspace-page"
      role="tabpanel"
      id="view-schedule"
      aria-labelledby="nav-schedule"
    >
      <h1>逐车时刻表</h1>
      <section class="schedule">
        <div class="section-top">
          <span
            >{{ t(clock.minute) }} ·
            {{ scene?.vehicles.length ?? 0 }} 辆车</span
          >
          <div class="switch">
            <button :class="{ active: tab === 'all' }" @click="tab = 'all'">
              全部车辆</button
            ><button
              :class="{ active: tab === 'present' }"
              @click="tab = 'present'"
            >
              当前在场
            </button>
          </div>
        </div>
        <div id="vehicle-tables" class="tables">
          <div v-for="k in sides" :class="['tablebox', k]">
            <div class="tabletitle">
              <span class="pin"></span>方案 {{ k }} ·
              {{ k === "B" ? "固定规则" : "滚动优化"
              }}<small>{{ rows(k).length }} 辆车</small>
            </div>
            <div class="scroll">
              <table>
                <thead>
                  <tr>
                    <th>车辆编号</th>
                    <th>当前状态</th>
                    <th>作业工位</th>
                    <th>离场时刻</th>
                    <th>{{ k === "B" ? "总等待" : "较 B 离场" }}</th>
                  </tr>
                </thead>
                <tbody>
                  <tr
                    v-for="r in rows(k)"
                    :class="{ selected: clock.selected === r.id }"
                    @click="detail(r.id)"
                    tabindex="0"
                    @keydown.enter="detail(r.id)"
                  >
                    <td>
                      <b>{{ r.id }}</b>
                    </td>
                    <td>
                      <span :class="['badge', stageColor(k, r.id)]">{{
                        stage(k, r.id)
                      }}</span>
                    </td>
                    <td>{{ r.jobs.map((j) => j.bay).join(" → ") || "—" }}</td>
                    <td>{{ t(r.departure) }}</td>
                    <td
                      :class="{
                        gain: k === 'C' && (delta(r.id) ?? 0) < 0,
                        loss: k === 'C' && (delta(r.id) ?? 0) > 0,
                      }"
                    >
                      {{
                        k === "B"
                          ? r.wait + " 分"
                          : delta(r.id) === null
                            ? "—"
                            : (delta(r.id)! > 0 ? "+" : "") +
                              delta(r.id) +
                              " 分"
                      }}
                    </td>
                  </tr>
                </tbody>
              </table>
              <p v-if="!rows(k).length" class="empty">此视图暂无车辆</p>
            </div>
          </div>
        </div>
      </section>
    </section>
  </main>
  <ElDialog
    :model-value="!!panel"
    @close="panel = ''"
    :title="
      (
        {
          editor: '调度设置',
          history: '历史推演',
          schedule: '逐车时刻表',
          detail: '车辆对照 · ' + clock.selected,
          metrics: '运行指标',
        } as Record<string, string>
      )[panel]
    "
    :width="panel === 'schedule' ? 'min(1180px, 96vw)' : 'min(720px, 94vw)'"
    destroy-on-close
  >
    <button v-if="panel === 'detail' && detailFromSchedule" @click="panel = ''">
      返回逐车时刻表
    </button>
    <div v-if="panel === 'detail'" class="details">
      <article v-for="(k, i) in sides">
        <h3>方案 {{ k }} · {{ stage(k, clock.selected) }}</h3>
        <strong>离场 {{ t(focus[i]?.departure ?? null) }}</strong>
        <p>{{ routeText(focus[i]) }}</p>
        <p v-for="a in focus[i]?.jobs">
          {{ t(a.start) }}–{{ t(a.end) }}　{{ a.bay }} / {{ a.crew }}
        </p>
        <p>累计等待 {{ focus[i]?.wait ?? "—" }} 车分钟</p>
      </article>
    </div>
    <div v-if="panel === 'metrics' && result" class="details">
      <article v-for="k in sides">
        <h3>方案 {{ k }} · {{ statusNames[result.plans[k].status] }}</h3>
        <p>
          {{ k === "B" ? "FIFO" : "CP-SAT · 权重 " + savedWeight.toFixed(2) }} ·
          排程用时 {{ result.plans[k].elapsed_ms }} ms
        </p>
        <template v-if="result.plans[k].metrics"
          ><p
            v-for="(label, key) in {
              service: '服务区等待',
              gate: '入口排队',
              yard: '场内待工',
              delay: '总延误',
              max_delay: '最大单车延误',
              shift: '开工偏移',
            }"
          >
            {{ label }}　<b>{{ (result.plans[k].metrics as any)[key] }} 分</b>
          </p>
          <p>
            已离场 / 未完成　{{ result.plans[k].metrics!.departed }} /
            {{ result.plans[k].metrics!.unfinished }} 辆
          </p>
          <p>
            变更 / 新增　{{ result.plans[k].metrics!.changed }} /
            {{ result.plans[k].metrics!.added }} 辆
          </p>
          <p>完成作业　{{ result.plans[k].metrics!.operations }} 项</p>
          <p v-for="(u, id) in result.plans[k].metrics!.utilization">
            {{ id }} 利用率　{{ u === null ? "—" : Math.round(u * 100) + "%" }}
          </p></template
        >
      </article>
    </div></ElDialog
  >
</template>
