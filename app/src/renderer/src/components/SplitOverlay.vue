<script setup lang="ts">
import { computed, nextTick, onBeforeUnmount, onMounted, ref } from 'vue';
import { attachNote, ocrLooksLikePage } from '../lib/splitSheet';
import type { OcrLine, SheetBox } from '../lib/splitSheet';
import { t } from '../lib/i18n';
import ActionBtn from './ActionBtn.vue';

/** 拆图浮层：原图上叠着自动切出的候选框，改完点「建 N 个页面」。框坐标全部用原图像素。 */
const props = defineProps<{ src: string; width: number; height: number; boxes: SheetBox[]; recognize?: (box: SheetBox) => Promise<OcrLine[] | null>; cancelLabel?: string; busy?: 'confirm' | 'whole' | null; hint?: string }>();
const emit = defineEmits<{ confirm: [boxes: SheetBox[], saveOverview: boolean]; whole: []; cancel: [] }>();

interface Item { uid: number; x: number; y: number; w: number; h: number; kind: 'page' | 'note'; attachTo: number | null; manual: boolean; touched: boolean; ocr?: boolean }
let nextUid = 1;
const items = ref<Item[]>([]);
const selected = ref<number | null>(null);
const saveOverview = ref(true);
const stage = ref<HTMLElement | null>(null);
const wrap = ref<HTMLElement | null>(null);
const avail = ref({ w: 800, h: 500 });
const MIN = 10;

function init() {
  const uids = props.boxes.map(() => nextUid++);
  items.value = props.boxes.map((b, i) => ({
    uid: uids[i], x: b.x, y: b.y, w: b.w, h: b.h, kind: b.kind,
    attachTo: b.kind === 'note' && b.attachTo !== null && b.attachTo !== undefined ? uids[b.attachTo] ?? null : null,
    manual: false, touched: false,
  }));
}
init();

const scale = computed(() => Math.min(avail.value.w / props.width, avail.value.h / props.height, 1));
const dispW = computed(() => Math.round(props.width * scale.value));
const dispH = computed(() => Math.round(props.height * scale.value));
const numOf = (uid: number | null) => items.value.findIndex((it) => it.uid === uid) + 1;
const pages = computed(() => items.value.filter((it) => it.kind === 'page'));
const pageCount = computed(() => pages.value.length);
const noteCount = computed(() => items.value.length - pageCount.value);
const sel = computed(() => items.value.find((it) => it.uid === selected.value) ?? null);

function reattach() {
  const ps = items.value.flatMap((it, i) => (it.kind === 'page' ? [{ i, box: { x: it.x, y: it.y, w: it.w, h: it.h, kind: 'page' as const } }] : []));
  for (const it of items.value) {
    if (it.kind !== 'note') { it.attachTo = null; it.manual = false; continue; }
    const valid = it.manual && pages.value.some((p) => p.uid === it.attachTo);
    if (valid) continue;
    it.manual = false;
    const i = attachNote({ x: it.x, y: it.y, w: it.w, h: it.h, kind: 'note' }, ps);
    it.attachTo = i === null ? null : items.value[i].uid;
  }
}

const label = (it: Item) => {
  const n = items.value.indexOf(it) + 1;
  if (it.kind === 'page') return `#${n}`;
  return it.attachTo === null ? t('#{n} 说明 → 无', { n }) : t('#{n} 说明 → #{m}', { n, m: numOf(it.attachTo) });
};
const boxStyle = (it: Item) => ({ left: `${it.x * scale.value}px`, top: `${it.y * scale.value}px`, width: `${it.w * scale.value}px`, height: `${it.h * scale.value}px` });
const toolStyle = computed(() => {
  const it = sel.value;
  if (!it) return {};
  const s = scale.value;
  const above = it.y * s >= 40;
  return { left: `${Math.max(0, Math.min(it.x * s, dispW.value - 330))}px`, top: above ? `${it.y * s - 38}px` : `${(it.y + it.h) * s + 6}px` };
});

function setKind(k: 'page' | 'note') {
  const it = sel.value;
  if (!it || it.kind === k) return;
  it.kind = k;
  it.touched = true;
  it.manual = false;
  reattach();
}
function setAttach(v: string) {
  const it = sel.value;
  if (!it) return;
  it.attachTo = v === '' ? null : Number(v);
  it.manual = true;
}
function removeSel() {
  if (selected.value === null) return;
  items.value = items.value.filter((it) => it.uid !== selected.value);
  selected.value = null;
  reattach();
}

// ---------- 拖拽：移动 / 改大小 / 画新框 ----------
type Drag =
  | { mode: 'move' | 'resize'; uid: number; handle: string; px: number; py: number; orig: { x: number; y: number; w: number; h: number } }
  | { mode: 'draw'; px: number; py: number; ghost: { x: number; y: number; w: number; h: number } };
const drag = ref<Drag | null>(null);
const ghost = computed(() => (drag.value?.mode === 'draw' ? drag.value.ghost : null));

const toImg = (e: PointerEvent) => {
  const r = wrap.value!.getBoundingClientRect();
  const s = scale.value;
  return { x: Math.min(Math.max((e.clientX - r.left) / s, 0), props.width), y: Math.min(Math.max((e.clientY - r.top) / s, 0), props.height) };
};
function onDown(e: PointerEvent) {
  if (e.button !== 0 || props.busy) return;
  const el = e.target as HTMLElement;
  const p = toImg(e);
  const handle = el.closest('.sh') as HTMLElement | null;
  const boxEl = el.closest('.sbox') as HTMLElement | null;
  if (boxEl) {
    const uid = Number(boxEl.dataset.uid);
    const it = items.value.find((x) => x.uid === uid);
    if (!it) return;
    selected.value = uid;
    drag.value = { mode: handle ? 'resize' : 'move', uid, handle: handle?.dataset.h ?? '', px: p.x, py: p.y, orig: { x: it.x, y: it.y, w: it.w, h: it.h } };
  } else {
    selected.value = null;
    drag.value = { mode: 'draw', px: p.x, py: p.y, ghost: { x: p.x, y: p.y, w: 0, h: 0 } };
  }
  e.preventDefault();
  window.addEventListener('pointermove', onMove);
  window.addEventListener('pointerup', onUp, { once: true });
}
function onMove(e: PointerEvent) {
  const d = drag.value;
  if (!d) return;
  const p = toImg(e);
  if (d.mode === 'draw') {
    d.ghost = { x: Math.min(d.px, p.x), y: Math.min(d.py, p.y), w: Math.abs(p.x - d.px), h: Math.abs(p.y - d.py) };
    return;
  }
  const it = items.value.find((x) => x.uid === d.uid);
  if (!it) return;
  const dx = p.x - d.px;
  const dy = p.y - d.py;
  const o = d.orig;
  if (d.mode === 'move') {
    it.x = Math.round(Math.min(Math.max(o.x + dx, 0), props.width - o.w));
    it.y = Math.round(Math.min(Math.max(o.y + dy, 0), props.height - o.h));
  } else {
    let x0 = o.x, y0 = o.y, x1 = o.x + o.w, y1 = o.y + o.h;
    if (d.handle.includes('w')) x0 = Math.min(o.x + dx, x1 - MIN);
    if (d.handle.includes('e')) x1 = Math.max(o.x + o.w + dx, x0 + MIN);
    if (d.handle.includes('n')) y0 = Math.min(o.y + dy, y1 - MIN);
    if (d.handle.includes('s')) y1 = Math.max(o.y + o.h + dy, y0 + MIN);
    it.x = Math.round(Math.max(0, x0)); it.y = Math.round(Math.max(0, y0));
    it.w = Math.round(Math.min(props.width, x1) - it.x); it.h = Math.round(Math.min(props.height, y1) - it.y);
  }
}
function onUp() {
  window.removeEventListener('pointermove', onMove);
  const d = drag.value;
  drag.value = null;
  if (!d) return;
  if (d.mode === 'draw') {
    const g = d.ghost;
    if (g.w * scale.value < 12 || g.h * scale.value < 12) return;
    const it: Item = { uid: nextUid++, x: Math.round(g.x), y: Math.round(g.y), w: Math.round(g.w), h: Math.round(g.h), kind: 'page', attachTo: null, manual: false, touched: true };
    items.value.push(it);
    selected.value = it.uid;
  }
  reattach();
}

function confirm() {
  if (!pageCount.value || props.busy) return;
  const list = items.value;
  emit('confirm', list.map((it) => ({
    x: it.x, y: it.y, w: it.w, h: it.h, kind: it.kind,
    ...(it.kind === 'note' ? { attachTo: it.attachTo === null ? null : list.findIndex((o) => o.uid === it.attachTo) } : {}),
  })), saveOverview.value);
}

function onKey(e: KeyboardEvent) {
  const el = e.target as HTMLElement | null;
  if (props.busy) {
    // 正在建页面：Esc / Delete 吞掉，免得传到画布
    if (e.key === 'Escape' || e.key === 'Delete' || e.key === 'Backspace') { e.preventDefault(); e.stopPropagation(); }
    return;
  }
  if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); emit('cancel'); return; }
  if ((e.key === 'Delete' || e.key === 'Backspace') && selected.value !== null && !(el && el.tagName === 'SELECT')) {
    e.preventDefault();
    e.stopPropagation();
    removeSel();
  }
}
/** 文字识别兜底：像素规则判成说明的框，裁图识别，顶部有居中短标题就改判为页面（用户改过类型的框不动）。识别不可用时静默跳过。 */
let ocrPromise: Promise<void> = Promise.resolve();
async function runOcr() {
  const rec = props.recognize;
  if (!rec) return;
  for (const uid of items.value.filter((it) => it.kind === 'note').map((it) => it.uid)) {
    const it0 = items.value.find((it) => it.uid === uid);
    if (!it0) continue;
    let lines: OcrLine[] | null = null;
    try { lines = await rec({ x: it0.x, y: it0.y, w: it0.w, h: it0.h, kind: 'note' }); } catch { lines = null; }
    const it = items.value.find((x) => x.uid === uid);
    if (!it || it.touched || it.kind !== 'note' || !lines || !ocrLooksLikePage(lines, it.w / it.h)) continue;
    it.kind = 'page';
    it.ocr = true;
    reattach();
  }
}
const summary = () => items.value.map((it, i) => `#${i + 1} ${it.kind}${it.ocr ? '(OCR)' : ''}${it.kind === 'note' ? `→${numOf(it.attachTo) || '无'}` : ''}`).join('；');
defineExpose({ confirm, ocrDone: () => ocrPromise, summary });
let ro: ResizeObserver | null = null;
function measure() {
  const el = stage.value;
  if (el) avail.value = { w: Math.max(200, el.clientWidth - 40), h: Math.max(200, el.clientHeight - 16) };
}
onMounted(async () => {
  window.addEventListener('keydown', onKey, true);
  ocrPromise = runOcr();
  await nextTick();
  measure();
  if (stage.value) { ro = new ResizeObserver(measure); ro.observe(stage.value); }
});
onBeforeUnmount(() => {
  window.removeEventListener('keydown', onKey, true);
  window.removeEventListener('pointermove', onMove);
  ro?.disconnect();
});
</script>

<template>
  <div class="split-mask" role="dialog" :aria-label="t('拆图')">
    <div class="split-head"><b>{{ t('这张图里像是有多个页面') }}</b><small>{{ t('点框选中，拖边角改大小，Delete 删除；空白处拖一下加新框') }}</small></div>
    <div ref="stage" class="split-stage">
      <div ref="wrap" class="split-wrap" data-test="split-wrap" :style="{ width: `${dispW}px`, height: `${dispH}px` }" @pointerdown="onDown">
        <img :src="src" alt="" />
        <div
          v-for="(it, k) in items" :key="it.uid" class="sbox" :class="{ note: it.kind === 'note', sel: selected === it.uid }"
          :data-uid="it.uid" :data-kind="it.kind" :style="{ ...boxStyle(it), '--i': k }"
        >
          <span class="sno">{{ label(it) }}</span>
          <template v-if="selected === it.uid">
            <span v-for="h in ['n', 's', 'e', 'w', 'ne', 'nw', 'se', 'sw']" :key="h" class="sh" :class="h" :data-h="h" />
          </template>
        </div>
        <div v-if="ghost" class="sbox" :style="{ left: `${ghost.x * scale}px`, top: `${ghost.y * scale}px`, width: `${ghost.w * scale}px`, height: `${ghost.h * scale}px`, pointerEvents: 'none' }" />
        <div v-if="sel && !busy" class="stool" :style="toolStyle" @pointerdown.stop>
          <span class="seg">
            <button :class="{ on: sel.kind === 'page' }" @click="setKind('page')">{{ t('页面') }}</button>
            <button :class="{ on: sel.kind === 'note' }" @click="setKind('note')">{{ t('说明') }}</button>
          </span>
          <template v-if="sel.kind === 'note'">
            <label>{{ t('挂到') }}
              <select :value="sel.attachTo ?? ''" :aria-label="t('挂到哪个页面')" @change="setAttach(($event.target as HTMLSelectElement).value)">
                <option value="">{{ t('不挂（跳过）') }}</option>
                <option v-for="p in pages" :key="p.uid" :value="p.uid">#{{ numOf(p.uid) }}</option>
              </select>
            </label>
          </template>
        </div>
      </div>
    </div>
    <div class="split-foot">
      <span data-test="split-count">{{ t('{pages} 个页面、{notes} 段说明', { pages: pageCount, notes: noteCount }) }}</span>
      <label><input v-model="saveOverview" type="checkbox" :disabled="!!busy" />{{ t('原图存为总览图') }}</label>
      <span class="sp" />
      <span v-if="hint" class="tip" role="status">{{ hint }}</span>
      <ActionBtn :busy="busy === 'whole'" :disabled="!!busy" :run="() => emit('whole')">{{ t('整张当一页') }}</ActionBtn>
      <button class="btn" :disabled="!!busy" @click="emit('cancel')">{{ props.cancelLabel || t('取消') }}</button>
      <ActionBtn class="primary" :busy="busy === 'confirm'" :disabled="!pageCount || !!busy" data-test="split-ok" :run="confirm">{{ t('建 {n} 个页面', { n: pageCount }) }}</ActionBtn>
    </div>
  </div>
</template>
