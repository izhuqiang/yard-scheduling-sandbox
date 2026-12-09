<script setup lang="ts">
import { Application, Sprite, Texture } from "pixi.js";
import {
  computed,
  nextTick,
  onMounted,
  onBeforeUnmount,
  ref,
  watch,
} from "vue";
import {
  Minus,
  Plus,
  Maximize,
  Minimize,
  RotateCcw,
  Play,
  Pause,
} from "lucide-vue-next";
import {
  overview,
  districtViews,
  initialCamera,
  viewNames,
  viewport,
  boundedView,
  type Perspective,
} from "./parkView";
import { drawYard, type Hit } from "./yardMap";
import { crewCalendar, crewRoster } from "./crews";
import {
  paintWeather,
  weatherNames,
  type WeatherMode,
  type weatherAt,
} from "./weather";
import {
  clockTime,
  stateAt,
  useClock,
  type Scene,
  type Row,
  type ReplayEvent,
} from "./data";
const emit = defineEmits<{
  select: [id: string];
  weather: [mode: WeatherMode];
}>();
const props = defineProps<{
  scene: Scene;
  events: ReplayEvent[];
  rows: Row[];
  plan: string;
  perspective: Perspective;
  fitReplay: boolean;
  end: number;
  weather: ReturnType<typeof weatherAt>;
  weatherMode: WeatherMode;
}>();
const clock = useClock(),
  host = ref<HTMLElement>(),
  surface = document.createElement("canvas");
surface.width = 1360;
surface.height = 580;
let app: Application | undefined,
  tex: Texture | undefined,
  hits: Hit[] = [];
const districts = districtViews(props.perspective);
const initialView = computed(() =>
  props.fitReplay ? initialCamera(props.perspective) : overview,
);
const camera = ref({ ...initialView.value });
const savedViews = new Map<boolean, typeof camera.value>();
watch(
  () => props.fitReplay,
  (fit, previous) => {
    savedViews.set(previous, { ...camera.value });
    camera.value = { ...(savedViews.get(fit) ?? initialView.value) };
  },
);
const rosterOpen = ref(false);
const calendar = computed(() =>
  crewCalendar(props.scene.resources, props.rows),
);
const rosterMinute = computed(() => Math.floor(clock.minute));
const roster = computed(() => crewRoster(calendar.value, rosterMinute.value));
const motionPreference = window.matchMedia("(prefers-reduced-motion: reduce)");
const modal = ref<HTMLDialogElement>(),
  expanded = ref(false),
  fallback = ref(false);
const frame = ref<HTMLElement>(),
  fullButton = ref<HTMLButtonElement>();
function nativeChange() {
  if (!fallback.value)
    expanded.value = document.fullscreenElement === host.value;
}
async function enlarge() {
  if (expanded.value) {
    await closeLarge();
    return;
  }
  if (host.value?.requestFullscreen && document.fullscreenEnabled) {
    try {
      await host.value.requestFullscreen();
      nativeChange();
      return;
    } catch {
      /* Embedded browsers may only allow a window-filling dialog. */
    }
  }
  fallback.value = true;
  expanded.value = true;
  await nextTick();
  modal.value?.showModal();
  fullButton.value?.focus();
}
async function closeLarge() {
  if (document.fullscreenElement === host.value)
    await document.exitFullscreen();
  if (modal.value?.open) modal.value.close();
  expanded.value = false;
  fallback.value = false;
  await nextTick();
  fullButton.value?.focus();
}
function togglePlayback() {
  if (clock.minute >= props.end) clock.minute = 0;
  clock.playing = !clock.playing;
}
function scrub(e: Event) {
  clock.playing = false;
  clock.minute = Number((e.target as HTMLInputElement).value);
}
function render() {
  hits = drawYard(
    surface,
    props.scene,
    props.events,
    stateAt(props.events, clock.minute),
    clock.minute,
    clock.selected,
    camera.value,
    roster.value,
    props.perspective,
  );
  paintWeather(surface, props.weather, clock.minute, motionPreference.matches);
  if (tex && app) {
    tex.update();
    app.render();
  }
}
onMounted(() => {
  document.addEventListener("fullscreenchange", nativeChange);
  motionPreference.addEventListener("change", render);
  try {
    app = new Application({
      width: 680,
      height: 290,
      resolution: 2,
      autoStart: false,
      antialias: true,
      backgroundAlpha: 0,
    });
    tex = Texture.from(surface);
    const sprite = new Sprite(tex);
    sprite.width = 680;
    sprite.height = 290;
    app.stage.addChild(sprite);
    layer.value!.appendChild(app.view as HTMLCanvasElement);
  } catch {
    layer.value!.appendChild(surface);
  }
  render();
});
watch(
  () => [
    props.scene,
    props.events,
    clock.minute,
    clock.selected,
    camera.value,
    roster.value,
    props.weather,
  ],
  render,
  {
    flush: "post",
  },
);
onBeforeUnmount(() => {
  document.removeEventListener("fullscreenchange", nativeChange);
  motionPreference.removeEventListener("change", render);
  app?.destroy(true, { children: true, texture: true, baseTexture: true });
});
const layer = ref<HTMLElement>();
const currentDistrict = computed(() =>
  districts.findIndex(
    (d) =>
      d.zoom === camera.value.zoom &&
      boundedView(d.x, d.y, d.zoom).x === camera.value.x &&
      boundedView(d.x, d.y, d.zoom).y === camera.value.y,
  ),
);
function visitDistrict(e: Event) {
  const d = districts[Number((e.target as HTMLSelectElement).value)];
  if (d) setCamera(d.x, d.y, d.zoom);
}
let drag:
  | { id: number; x: number; y: number; cx: number; cy: number; moved: boolean }
  | undefined;
function setCamera(x: number, y: number, zoom: number) {
  camera.value = boundedView(x, y, zoom);
}
function zoomAt(factor: number, px = 0, py = 0) {
  const { x, y, zoom } = camera.value;
  const next = Math.min(3, Math.max(overview.zoom, zoom * factor));
  // Preserve the map point under the cursor in both canvas backends.
  setCamera(
    x + ((px * viewport.width) / 100) * (1 / zoom - 1 / next),
    y + ((py * viewport.height) / 100) * (1 / zoom - 1 / next),
    next,
  );
}
function wheel(e: WheelEvent) {
  if (!expanded.value && !e.ctrlKey && !e.metaKey) return;
  e.preventDefault();
  const rect = frame.value!.getBoundingClientRect();
  zoomAt(
    e.deltaY < 0 ? 1.15 : 1 / 1.15,
    (100 * (e.clientX - rect.left)) / rect.width - 50,
    (100 * (e.clientY - rect.top)) / rect.height - 50,
  );
}
function down(e: PointerEvent) {
  if (e.button !== 0 || drag) return;
  drag = {
    id: e.pointerId,
    x: e.clientX,
    y: e.clientY,
    cx: camera.value.x,
    cy: camera.value.y,
    moved: false,
  };
  host.value!.setPointerCapture(e.pointerId);
}
function move(e: PointerEvent) {
  if (!drag || drag.id !== e.pointerId) return;
  const dx = e.clientX - drag.x,
    dy = e.clientY - drag.y;
  if (!drag.moved && Math.hypot(dx, dy) < 4) return;
  drag.moved = true;
  const rect = frame.value!.getBoundingClientRect();
  setCamera(
    drag.cx - (dx * viewport.width) / (rect.width * camera.value.zoom),
    drag.cy - (dy * viewport.height) / (rect.height * camera.value.zoom),
    camera.value.zoom,
  );
}
function up(e: PointerEvent) {
  if (!drag || drag.id !== e.pointerId) return;
  const click = !drag.moved;
  drag = undefined;
  if (host.value!.hasPointerCapture(e.pointerId))
    host.value!.releasePointerCapture(e.pointerId);
  if (!click) return;
  const b = layer.value!.getBoundingClientRect(),
    x =
      camera.value.x +
      (((e.clientX - b.left) / b.width - 0.5) * viewport.width) /
        camera.value.zoom,
    y =
      camera.value.y +
      (((e.clientY - b.top) / b.height - 0.5) * viewport.height) /
        camera.value.zoom;
  const hit = hits
    .map((h) => ({ ...h, d: Math.hypot(x - h.x, y - h.y) }))
    .sort((a, b) => a.d - b.d)[0];
  if (hit && hit.d < 25) {
    if (hit.crew) {
      rosterOpen.value = true;
      return;
    }
    if (expanded.value) void closeLarge().then(() => emit("select", hit.id));
    else emit("select", hit.id);
  }
}
function reset() {
  camera.value = { ...initialView.value };
}
function key(e: KeyboardEvent) {
  if (e.target !== host.value) return;
  const { x, y, zoom } = camera.value;
  switch (e.key) {
    case "ArrowLeft":
      setCamera(x - 36 / zoom, y, zoom);
      break;
    case "ArrowRight":
      setCamera(x + 36 / zoom, y, zoom);
      break;
    case "ArrowUp":
      setCamera(x, y - 20 / zoom, zoom);
      break;
    case "ArrowDown":
      setCamera(x, y + 20 / zoom, zoom);
      break;
    case "+":
    case "=":
      zoomAt(1.25);
      break;
    case "-":
      zoomAt(0.8);
      break;
    case "Home":
      reset();
      break;
    default:
      return;
  }
  e.preventDefault();
}
</script>
<template>
  <Teleport to="body"
    ><dialog
      class="yard-dialog"
      ref="modal"
      aria-label="场站全屏回放"
      @cancel.prevent="closeLarge"
    ></dialog
  ></Teleport>
  <Teleport :disabled="!fallback" :to="modal || 'body'">
    <div
      class="map"
      :class="{ expanded }"
      ref="host"
      tabindex="0"
      :aria-label="
        expanded
          ? '全屏回放，滚轮缩放'
          : '场站回放，滚轮翻页，按住 Ctrl 或 Command 滚轮缩放'
      "
      @pointerdown="down"
      @pointermove="move"
      @pointerup="up"
      @pointercancel="drag = undefined"
      @lostpointercapture="drag = undefined"
      @wheel="wheel"
      @keydown="key"
    >
      <div class="view-frame" ref="frame">
        <div class="map-layer" ref="layer"></div>
      </div>
      <div v-if="expanded" class="full-title">
        方案 {{ plan }} · {{ viewNames[perspective] }} ·
        {{ scene.name }}
      </div>
      <select
        class="district-picker"
        aria-label="园区区域定位"
        :title="
          expanded
            ? '定位园区 · 滚轮缩放'
            : '定位园区 · 拖动平移，Ctrl / ⌘ 加滚轮缩放'
        "
        :value="currentDistrict"
        @change="visitDistrict"
        @pointerdown.stop
        @pointerup.stop
        @wheel.stop
      >
        <option :value="-1" disabled>区域定位</option>
        <option v-for="(d, i) in districts" :key="d.name" :value="i">
          {{ d.name }}
        </option>
      </select>
      <div class="crew-tool" @pointerdown.stop @pointerup.stop @wheel.stop>
        <button
          class="crew-trigger"
          :aria-expanded="rosterOpen"
          @click="rosterOpen = !rosterOpen"
        >
          现场班组 · {{ roster.filter((c) => c.active).length }} 组作业
        </button>
        <section v-if="rosterOpen" class="crew-list" aria-label="现场人员安排">
          <p>班组值班 · {{ clockTime(scene.origin, clock.minute) }}</p>
          <div v-for="crew in roster" :key="crew.id">
            <strong>{{ crew.id }}</strong> · {{ crew.status }}
            <small v-if="crew.active"
              >{{ crew.active.bay }} · {{ crew.active.name }} ·
              {{ crew.active.vehicles.join(" / ") }}<br />{{
                clockTime(scene.origin, crew.active.start)
              }}–{{ clockTime(scene.origin, crew.active.end) }}</small
            >
            <small v-else-if="crew.next"
              >下一项 {{ clockTime(scene.origin, crew.next.start) }} ·
              {{ crew.next.bay }} {{ crew.next.name }}</small
            >
          </div>
        </section>
      </div>
      <div
        class="camera-controls"
        @pointerdown.stop
        @pointerup.stop
        @click.stop
      >
        <button
          aria-label="缩小视图"
          :disabled="camera.zoom <= overview.zoom"
          @click="zoomAt(0.8)"
        >
          <Minus />
        </button>
        <span>{{ Math.round(camera.zoom * 100) }}%</span>
        <button
          aria-label="放大视图"
          :disabled="camera.zoom >= 3"
          @click="zoomAt(1.25)"
        >
          <Plus />
        </button>
        <button
          aria-label="复位视角"
          title="复位视角"
          :disabled="
            camera.zoom === initialView.zoom &&
            camera.x === initialView.x &&
            camera.y === initialView.y
          "
          @click="reset"
        >
          <RotateCcw />
        </button>
        <button
          ref="fullButton"
          :aria-label="expanded ? '退出全屏' : '全屏查看'"
          :title="expanded ? '退出全屏' : '全屏查看'"
          @click="enlarge"
        >
          <Minimize v-if="expanded" /><Maximize v-else />
        </button>
      </div>
      <div
        v-if="expanded"
        class="full-transport"
        @pointerdown.stop
        @pointerup.stop
        @wheel.stop
      >
        <button
          :aria-label="clock.playing ? '暂停回放' : '播放回放'"
          @click="togglePlayback"
        >
          <Pause v-if="clock.playing" aria-hidden="true" /><Play
            v-else
            aria-hidden="true"
          />
          {{ clock.playing ? "暂停" : "播放" }}
        </button>
        <select
          aria-label="全屏天气模式"
          :value="weatherMode"
          @change="
            emit(
              'weather',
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
        <b>{{ clockTime(scene.origin, clock.minute) }}</b
        ><input
          aria-label="全屏回放时钟"
          type="range"
          min="0"
          :max="end"
          step=".25"
          :value="clock.minute"
          @input="scrub"
        />
      </div></div
  ></Teleport>
</template>
<style scoped>
.crew-tool {
  position: absolute;
  right: 8px;
  top: 6px;
  text-align: right;
  z-index: 1;
}
.crew-trigger {
  background: #172638eb;
  color: #ffdc9b;
  border: 1px solid #746b56;
  font-size: 11px;
  padding: 4px 8px;
}
.crew-trigger:hover:not(:disabled) {
  background: #344354;
}
.crew-list {
  text-align: left;
  margin-top: 4px;
  max-height: min(22vh, 125px);
  overflow: auto;
  padding: 8px 10px;
  border: 1px solid #4c6374;
  background: #162436f5;
  border-radius: 5px;
  color: #e3edf1;
  max-width: 220px;
  font-size: 12px;
  touch-action: pan-y;
}
.expanded .crew-list {
  max-height: 50vh;
}
.crew-list p {
  margin: 0 0 5px;
  color: #ffdc9b;
}
.crew-list div {
  margin: 5px 0;
}
.crew-list small {
  display: block;
  color: #b6c8d5;
  line-height: 1.5;
}
.map {
  overflow: hidden;
  touch-action: pan-y;
  cursor: grab;
  background: #101b2c;
  user-select: none;
}
.map:active {
  cursor: grabbing;
}
.map.expanded {
  touch-action: none;
}
.yard-dialog[open] {
  position: fixed;
  inset: 0;
  margin: 0;
  padding: 0;
  border: 0;
  width: 100vw;
  height: 100dvh;
  max-width: none;
  max-height: none;
  background: #101b2c;
}
.view-frame {
  position: absolute;
  inset: 0;
}
.map.expanded,
.map:fullscreen {
  width: 100%;
  height: 100%;
  aspect-ratio: auto;
}
.expanded .view-frame {
  inset: auto;
  left: 50%;
  top: 50%;
  width: min(100vw, 234.48dvh);
  aspect-ratio: 680/290;
  transform: translate(-50%, -50%);
}
.district-picker {
  position: absolute;
  left: 8px;
  top: 6px;
  background: #162637ed;
  border: 1px solid #526a7c;
  color: #edf4f6;
  font-size: 11px;
  max-width: 115px;
  padding: 3px 5px;
  border-radius: 4px;
}
.full-title {
  position: absolute;
  left: 14px;
  top: 38px;
  color: #eff6fb;
  font-weight: 600;
  pointer-events: none;
}
.full-transport {
  position: absolute;
  bottom: 44px;
  left: 14px;
  display: flex;
  align-items: center;
  gap: 10px;
  background: #152235ed;
  border-radius: 6px;
  padding: 7px;
  color: #e3f0f8;
  max-width: 90%;
  font-variant-numeric: tabular-nums;
}
.full-transport input {
  min-width: 36px;
  flex: 1;
  width: min(38vw, 380px);
}
.full-transport select {
  max-width: 115px;
  color: #162338;
}
.full-transport button {
  min-height: 36px;
  padding: 6px 12px;
  color: #162338;
  background: #f3f7fc;
  border-color: #c8d5e5;
  font-weight: 650;
}
.full-transport button:hover:not(:disabled) {
  background: #dce9ff;
  border-color: #aac7ee;
}
.full-transport button:focus-visible {
  outline: 3px solid #9acbff;
  outline-offset: 2px;
}
.full-transport button svg {
  fill: currentColor;
  stroke: currentColor;
}
.map-layer {
  position: absolute;
  inset: 0;
  transform-origin: center;
}
.camera-controls {
  position: absolute;
  bottom: 6px;
  right: 7px;
  display: flex;
  gap: 3px;
  align-items: center;
  background: #101b2ce8;
  color: #d6e2ee;
  border: 1px solid #476078;
  border-radius: 5px;
  padding: 2px;
}
.camera-controls span {
  font:
    10px Consolas,
    monospace;
  min-width: 28px;
  text-align: center;
}
.camera-controls button {
  color: inherit;
  background: transparent;
  border: 0;
  padding: 3px;
  cursor: pointer;
}
.camera-controls button:hover {
  background: #34485b;
}
.camera-controls button:disabled {
  cursor: default;
}
.camera-controls svg {
  width: 14px;
  height: 14px;
}
</style>
