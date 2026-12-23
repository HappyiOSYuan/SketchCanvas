<script setup lang="ts">
import { t } from '../lib/i18n';
import { computed } from 'vue';
import { BaseEdge, EdgeLabelRenderer, Position, useVueFlow } from '@vue-flow/core';
import type { EdgeData } from '../lib/graph';
import { curve, pathOf, pointAt } from '../lib/geometry';
import type { Side } from '../lib/geometry';
import { openPopover, requestReveal, store } from '../store';

const props = defineProps<{
  id: string;
  source: string;
  sourceX: number; sourceY: number; targetX: number; targetY: number;
  sourcePosition: Position; targetPosition: Position;
  data: EdgeData;
  selected?: boolean;
  markerEnd?: string;
}>();
const { findNode, findEdge } = useVueFlow();

// 同一对页面之间的多条线：整体上下错开，免得重叠
const dy = computed(() => (props.data.lane === 0 || props.data.bundle ? 0 : (props.data.lane % 2 ? 1 : -1) * Math.ceil(props.data.lane / 2) * 22));
const sSide = computed(() => props.sourcePosition as Side);
const tSide = computed(() => props.targetPosition as Side);

const geom = computed(() => {
  const s = { x: props.sourceX, y: props.sourceY + dy.value + props.data.fanDy + (props.data.pairDyS ?? 0) };
  const t = { x: props.targetX, y: props.targetY + dy.value + (props.data.pairDyT ?? 0) };
  const b = props.data.bundle;
  if (!b) {
    const c = curve(s, sSide.value, t, tSide.value, props.data.bend);
    const pt = pointAt(c, props.data.labelT);
    return { d: pathOf(c), lx: pt.x + props.data.labelOff.x, ly: pt.y + props.data.labelOff.y };
  }
  // 束线：每个起点各出一小段曲线，汇到目标旁的汇合点，再合成一条线进目标
  const jx = t.x + (tSide.value === 'right' ? 54 : -54);
  const j = { x: jx, y: t.y };
  const starts = [s];
  for (const id of b.extraSources) {
    const n = findNode(id);
    if (!n) continue;
    const w = n.dimensions.width;
    const h = n.dimensions.height;
    starts.push({ x: sSide.value === 'left' ? n.position.x : n.position.x + w, y: n.position.y + h / 2 });
  }
  const parts = starts.map((p) => pathOf(curve(p, sSide.value, j, tSide.value)));
  return { d: `${parts.join(' ')} M${j.x},${j.y} L${t.x},${t.y}`, lx: j.x, ly: j.y };
});

const hot = computed(() => store.ui.hoverEdge === props.id || !!props.selected);
/** 起点出线很密时，悬停 / 选中其中一条，同起点的其余线降噪 */
const dim = computed(() => {
  if (props.data.fanN < 8) return false;
  const act = store.ui.hoverEdge ?? store.ui.selectedEdge;
  if (!act || act === props.id) return false;
  return findEdge(act)?.source === props.source;
});
const showLabel = computed(() => {
  if (!props.data.label) return false;
  if (props.data.labelDot && !hot.value) return false;
  if (!props.data.ret) return true;
  const ui = store.ui;
  return hot.value || ui.hoverNode === props.source || ui.selectedNode === props.source || ui.sheetId === props.source;
});
const style = computed(() => ({
  stroke: props.data.color ?? (hot.value || props.data.conditional ? '#0066CC' : '#8A93A3'),
  strokeWidth: hot.value ? 2.4 : props.data.conditional ? 1.8 : 1.4,
  ...(dim.value ? { opacity: 0.25 } : {}),
  ...(props.data.dashed ? { strokeDasharray: '6 5' } : {}),
}));

/** 有色线的标签：文字和描边用该色，底保持白 */
const labelColor = computed(() => (props.data.color ? { color: props.data.color, borderColor: props.data.color, background: 'var(--bg-surface)' } : {}));

function openOne(index: number, from: string) {
  store.ui.selectedEdge = null;
  openPopover({ kind: 'edit', index });
  requestReveal([from], true);
}
function onLabel() {
  if (props.data.linkIndex !== null) { store.ui.selectedEdge = props.id; openPopover({ kind: 'edit', index: props.data.linkIndex }); }
}
</script>

<template>
  <BaseEdge :id="id" :path="geom.d" :style="style" :marker-end="markerEnd" :interaction-width="18" />
  <EdgeLabelRenderer v-if="data.labelDot && !hot && !data.bundle">
    <div
      class="edge-dot nodrag nopan"
      :style="{ transform: `translate(-50%, -50%) translate(${geom.lx}px, ${geom.ly}px)` }"
      @mouseenter="store.ui.hoverEdge = id" @mouseleave="store.ui.hoverEdge = null" @click="onLabel"
    />
  </EdgeLabelRenderer>
  <EdgeLabelRenderer v-if="showLabel || (data.bundle && hot)">
    <div
      class="edge-label nodrag nopan"
      :class="{ cond: data.conditional, dashed: data.dashed, hot, ret: data.ret, dim }"
      :style="{ ...labelColor, transform: `translate(-50%, -50%) translate(${geom.lx}px, ${geom.ly}px)`, zIndex: hot ? 5 : 1 }"
      @mouseenter="store.ui.hoverEdge = id" @mouseleave="store.ui.hoverEdge = null" @click="onLabel"
    >
      {{ data.label }}<span v-if="data.inferred && hot"> · {{ t('返回上一页（推断）') }}</span>
      <div v-if="data.bundle && hot" class="bundle-list">
        <button v-for="it in data.bundle.items" :key="it.linkIndex" class="b-item" @click.stop="openOne(it.linkIndex, it.from)">
          <span class="mono">{{ it.from }}</span><span>{{ it.trigger }}</span><span v-if="it.when" class="mono">{{ it.when }}</span>
        </button>
      </div>
    </div>
  </EdgeLabelRenderer>
</template>
