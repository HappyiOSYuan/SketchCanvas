<script setup lang="ts">
import { t } from '../lib/i18n';
import { computed, nextTick, onBeforeUnmount, onMounted, ref, watch } from 'vue';
import type { Link } from '../../../shared/api';
import { deviationText } from '../lib/deviation';
import { addLink, deleteLink, links, screenIds, store, updateLink } from '../store';
import Icon from './Icon.vue';
import LinkForm from './LinkForm.vue';

const pop = computed(() => store.ui.popover);
const draft = ref<Link | null>(null);
const root = ref<HTMLElement | null>(null);
const pos = ref({ left: -9999, top: -9999, arrowX: 24, flip: false, moved: false });

watch(pop, (p) => { draft.value = p?.kind === 'new' ? { ...p.draft } : null; }, { immediate: true });

const link = computed<Link | null>(() => {
  const p = pop.value;
  if (!p) return null;
  return p.kind === 'edit' ? links.value[p.index] ?? null : draft.value;
});
const isNew = computed(() => pop.value?.kind === 'new');
const targets = computed(() => screenIds.value);
const NO_TARGET = new Set(['stay', 'pop', 'dismiss']);

const problem = computed(() => {
  const l = link.value;
  if (!l) return '';
  if (!String(l.trigger ?? '').trim()) return t('触发还没填完（选类型，并按提示填名称）');
  if (!NO_TARGET.has(l.action) && !l.to) return t('{action} 必须选目标页', { action: l.action });
  if (l.deviation !== undefined && deviationText(l.deviation).trim() === '') return t('偏离必须写原因（S13）');
  return '';
});

function onChange(next: Link) {
  const p = pop.value;
  if (!p) return;
  if (p.kind === 'edit') updateLink(p.index, next);
  else draft.value = next;
}
function add() {
  const l = link.value;
  if (!l || problem.value) return;
  const idx = addLink({ ...l, trigger: String(l.trigger).trim(), ...(l.when ? { when: String(l.when).trim() } : {}) });
  if (idx !== null) store.ui.popover = { kind: 'edit', index: idx };
}
function remove() {
  const p = pop.value;
  if (p?.kind === 'edit') deleteLink(p.index);
}
function close() { store.ui.popover = null; store.ui.selectedEdge = null; }

function nodeRect(id: string | undefined): DOMRect | null {
  if (!id) return null;
  return document.querySelector(`.vue-flow__node[data-id="${CSS.escape(id)}"]`)?.getBoundingClientRect() ?? null;
}

/** 锚点（屏幕坐标）：已有连线取曲线中点；新连线取两张卡之间的中点；只有起点时取起点右侧端口。 */
function anchor(): { x: number; y: number } {
  const p = pop.value;
  const l = link.value;
  if (p?.kind === 'edit') {
    const path = document.querySelector(`.vue-flow__edge[data-id="link:${p.index}"] path.vue-flow__edge-path`) as SVGPathElement | null;
    const m = path?.getScreenCTM();
    if (path && m) {
      const pt = path.getPointAtLength(path.getTotalLength() / 2);
      const s = new DOMPoint(pt.x, pt.y).matrixTransform(m);
      return { x: s.x, y: s.y };
    }
  }
  const a = nodeRect(l?.from);
  const b = nodeRect(l?.to);
  if (p?.kind === 'new' && p.fromPort && a) {
    const port = document.querySelector(`[data-port="${CSS.escape(`${l?.from}|${p.fromPort}`)}"]`)?.getBoundingClientRect();
    if (port && !b) return { x: port.right + 24, y: port.top + port.height / 2 };
  }
  if (a && b) {
    const back = b.right <= a.left + 8;
    const ax = back ? a.left : a.right;
    const bx = back ? b.right : b.left;
    return { x: (ax + bx) / 2, y: (a.top + a.height / 2 + b.top + b.height / 2) / 2 };
  }
  if (a) return { x: a.right + 40, y: a.top + a.height / 2 };
  return { x: window.innerWidth / 2, y: window.innerHeight / 3 };
}

async function place() {
  await nextTick();
  const el = root.value;
  if (!el) return;
  const w = el.offsetWidth;
  const h = el.offsetHeight;
  const a = anchor();
  const W = window.innerWidth;
  const H = window.innerHeight;
  const minLeft = store.ui.todoOpen ? 14 + (W < 1360 ? 304 : 356) + 12 : 12;
  const left = Math.min(Math.max(a.x - w / 2, minLeft), Math.max(minLeft, W - w - 12));
  // 默认落在锚点下方 16px；压住起点 / 终点卡片时（重叠 > 15%）沿垂直方向挪开：先往下，放不下再往上
  const rects = [nodeRect(link.value?.from), nodeRect(link.value?.to)].filter((r): r is DOMRect => !!r);
  const hits = (t: number) => rects.filter((r) => {
    const ox = Math.min(left + w, r.right) - Math.max(left, r.left);
    const oy = Math.min(t + h, r.bottom) - Math.max(t, r.top);
    return ox > 0 && oy > 0 && (ox * oy) / (r.width * r.height) > 0.15;
  });
  let top = a.y + 16;
  let flip = false;
  let moved = false;
  if (hits(top).length) {
    const below = Math.max(...rects.filter((r) => Math.min(left + w, r.right) > Math.max(left, r.left)).map((r) => r.bottom)) + 12;
    if (below + h <= H - 56) { top = below; moved = true; }
    else {
      const above = Math.min(...rects.map((r) => r.top)) - 12 - h;
      if (above >= 56) { top = above; flip = true; moved = true; }
    }
  } else if (top + h > H - 56) { top = a.y - 16 - h; flip = true; }
  if (top < 56) { top = Math.max(56, Math.min(a.y + 16, H - h - 12)); flip = false; }
  pos.value = { left, top, arrowX: Math.min(Math.max(a.x - left, 24), Math.max(24, w - 24)), flip, moved };
}

let ro: ResizeObserver | undefined;
onMounted(() => {
  void place();
  ro = new ResizeObserver(() => { void place(); });
  if (root.value) ro.observe(root.value);
  window.addEventListener('resize', place);
});
onBeforeUnmount(() => { ro?.disconnect(); window.removeEventListener('resize', place); });
watch(() => [pop.value, link.value?.to, link.value?.from], () => { void place(); });
watch(() => store.ui.todoOpen, () => { void place(); });
watch(() => store.viewport, () => { void place(); });
watch(() => store.rev, () => { void place(); });
// 起点页 / 终点页被画布平移后再对一次位置
watch(() => store.ui.reveal?.tick, () => { setTimeout(() => { void place(); }, 450); });
</script>

<template>
  <div v-if="link" ref="root" class="lp" :class="{ flip: pos.flip, noarrow: pos.moved }" role="dialog" :aria-label="t('连线')" :style="{ left: pos.left + 'px', top: pos.top + 'px', '--arrow-x': pos.arrowX + 'px' }">
    <div class="lp-head">
      <b>{{ isNew ? t('新建连线') : t('编辑连线') }}</b>
      <span class="mono lp-ft">{{ link.from }}<Icon name="arrow-right" />{{ link.to || '…' }}</span>
      <button class="btn sm" :aria-label="t('关闭')" @click="close"><Icon name="x" /></button>
    </div>
    <div class="lp-body">
      <LinkForm :key="pop?.kind === 'edit' ? `e${pop.index}` : 'n'" id-prefix="lp" :model-value="link" :targets="targets" @update:model-value="onChange" />
    </div>
    <div class="lp-foot">
      <span v-if="isNew && problem" class="lp-problem">{{ problem }}</span>
      <span v-else-if="!isNew" class="lp-hint">{{ t('修改即时写入（⌘Z 可撤销）') }}</span>
      <span class="sp" />
      <button v-if="!isNew" class="btn sm danger" @click="remove"><Icon name="trash-2" />{{ t('删除连线') }}</button>
      <button v-if="isNew" class="btn sm" @click="close">{{ t('取消') }}</button>
      <button v-if="isNew" class="btn sm primary" :disabled="!!problem" @click="add">{{ t('添加连线') }}</button>
      <button v-else class="btn sm" @click="close">{{ t('完成') }}</button>
    </div>
  </div>
</template>
