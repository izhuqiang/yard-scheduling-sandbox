<script setup lang="ts">
import { computed, ref } from "vue";
import { ArrowRight, ChevronDown } from "lucide-vue-next";
import type { Comparison, Row } from "./data";

const props = defineProps<{
  result?: Comparison;
  time: (minute: number | null) => string;
}>();
const emit = defineEmits<{
  metrics: [];
  inspect: [vehicle: string, minute: number];
}>();
const expanded = ref(false);
const metrics = computed(() => {
  const b = props.result?.plans.B.metrics,
    c = props.result?.plans.C.metrics;
  if (!b || !c) return [];
  return [
    { label: "总等待", unit: "车分钟", b: b.wait, c: c.wait },
    { label: "总发车延误", unit: "分钟", b: b.delay, c: c.delay },
  ];
});
function effect(b: number, c: number) {
  if (b === c) return "持平";
  return (
    (c < b ? "减少 " : "增加 ") +
    Math.abs(b - c) +
    (b ? "（" + ((100 * Math.abs(b - c)) / b).toFixed(1) + "%）" : "")
  );
}
const pairs = computed(() => {
  const plans = props.result?.plans;
  if (!plans?.B.available || !plans.C.available) return [];
  const byId = new Map(plans.C.rows.map((r) => [r.id, r]));
  return plans.B.rows.flatMap((b) => {
    const c = byId.get(b.id);
    return c && b.departure !== null && c.departure !== null
      ? [{ b, c, delta: c.departure - b.departure }]
      : [];
  });
});
function change(b: Row, c: Row) {
  const before = [...b.jobs].sort((a, z) => a.start - z.start);
  const after = [...c.jobs].sort((a, z) => a.start - z.start);
  const firstReordered = after.findIndex((slot, i) => before[i]?.job !== slot.job);
  const swapped = firstReordered >= 0;
  const changes = after.map((z, i) => ({a: before[i], z}))
    .filter(({a,z}) => a && (a.start !== z.start || a.bay !== z.bay || a.crew !== z.crew))
    .sort((left,right) => Math.abs(right.a.start-right.z.start) - Math.abs(left.a.start-left.z.start));
  const pair = swapped ? { a: before[firstReordered], z: after[firstReordered] } : changes[0];
  if (!pair?.a) return null;
  const { a, z } = pair;
  const description = swapped
    ? "工序换序：" +
      before.map((s) => s.name).join(" → ") +
      " 改为 " +
      after.map((s) => s.name).join(" → ")
    : z.name +
      "：" +
      props.time(a.start) +
      " " +
      a.bay +
      " → " +
      props.time(z.start) +
      " " +
      z.bay +
      (a.crew !== z.crew ? "，班组 " + a.crew + " → " + z.crew : "");
  return { description, minute: Math.min(a.start, z.start), swapped };
}
const examples = computed(() => {
  const ordered = [...pairs.value].sort((x, y) => x.delta - y.delta);
  const items = ordered
    .map((p) => ({ ...p, change: change(p.b, p.c) }))
    .filter((p) => p.change);
  const picks = [
    items[0],
    items.find((p) => p.change?.swapped),
    [...items].reverse().find((p) => p.delta > 0),
  ];
  return [...new Set(picks.filter((p) => p !== undefined))];
});
</script>
<template>
  <section class="impact" aria-label="优化效果">
    <div class="impact-head">
      <h3>优化效果</h3>
      <button @click="emit('metrics')" :disabled="!result">
        查看指标 <ArrowRight />
      </button>
    </div>
    <template v-if="metrics.length">
      <p
        v-if="
          result?.plans.B.metrics?.unfinished ||
          result?.plans.C.metrics?.unfinished
        "
        class="impact-note"
      >
        按共同观察窗口累计，尚有车辆未离场。离场对比仅统计两方案均有离场时刻的车辆。
      </p>
      <div class="impact-numbers">
        <div v-for="m in metrics" :key="m.label">
          <span>{{ m.label }} · {{ m.unit }}</span>
          <strong
            ><small>B</small> {{ m.b }} <ArrowRight /> <small>C</small>
            {{ m.c }}</strong
          >
          <b :class="{ gain: m.c < m.b, loss: m.c > m.b }">{{
            effect(m.b, m.c)
          }}</b>
        </div>
        <div>
          <span>逐车离场</span
          ><strong>{{ pairs.filter((p) => p.delta < 0).length }} 辆提前</strong>
          <span
            >{{ pairs.filter((p) => p.delta > 0).length }} 辆推迟 ·
            {{ pairs.filter((p) => !p.delta).length }} 辆持平</span
          >
        </div>
      </div>
      <button
        class="explain-toggle"
        :aria-expanded="expanded"
        @click="expanded = !expanded"
      >
        如何优化的 <ChevronDown :class="{ rotated: expanded }" />
      </button>
      <div v-if="expanded" class="impact-story">
        <p>
          B 按固定工序和到达顺序排班。C
          在工位、班组、配对和冻结约束下，按所选权重权衡等待、延误与原计划变更。
        </p>
        <p v-if="result?.plans.B.metrics && result.plans.C.metrics">
          等待分布（B → C，车分钟）：入口 {{ result.plans.B.metrics.gate }} →
          {{ result.plans.C.metrics.gate }}，场内
          {{ result.plans.B.metrics.yard }} →
          {{ result.plans.C.metrics.yard }}，服务区
          {{ result.plans.B.metrics.service }} →
          {{ result.plans.C.metrics.service }}。
        </p>
        <div v-for="p in examples" :key="p.b.id" class="impact-case">
          <div>
            <b>{{ p.b.id }}</b> ·
            {{
              p.delta === 0
                ? "离场持平"
                : (p.delta < 0 ? "提前 " : "推迟 ") +
                  Math.abs(p.delta) +
                  " 分钟"
            }}
            <p>{{ p.change!.description }}</p>
          </div>
          <button
            v-if="p.change!.minute <= (result?.window ?? 0)"
            @click="emit('inspect', p.b.id, p.change!.minute)"
          >
            定位 {{ time(p.change!.minute) }}
          </button>
        </div>
      </div>
    </template>
    <p v-else>两套方案均有可执行结果时显示对比。</p>
  </section>
</template>
