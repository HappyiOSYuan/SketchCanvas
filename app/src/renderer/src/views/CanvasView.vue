<script setup lang="ts">
import { clipboardPages, unsupportedImage } from '../lib/clipboardImage';
import { winImageFileKind } from '../../../shared/paths';
import { locale, t } from '../lib/i18n';
import { growHooks } from '../lib/growFrom';
const todoGrow = growHooks({ plain: 'slide-left', spring: true });
const sheetGrow = growHooks({ plain: 'slide-right', spring: true });
const bigwinGrow = growHooks({ target: '.bigwin' });
const viewerGrow = growHooks({ target: '.viewer-img' });
import { computed, nextTick, onBeforeUnmount, onMounted, ref, watch } from 'vue';
import { MarkerType, VueFlow, useVueFlow } from '@vue-flow/core';
import type { Edge, Node } from '@vue-flow/core';
import { Background } from '@vue-flow/background';
import type { PackageData } from '../../../shared/api';
import ActionBtn from '../components/ActionBtn.vue';
import ApiDocDiffModal from '../components/ApiDocDiffModal.vue';
import ConfirmModal from '../components/ConfirmModal.vue';
import ConflictModal from '../components/ConflictModal.vue';
import DialogApis from '../components/DialogApis.vue';
import DialogFlows from '../components/DialogFlows.vue';
import DialogNotes from '../components/DialogNotes.vue';
import DockBar from '../components/DockBar.vue';
import EntryNode from '../components/EntryNode.vue';
import FlowNode from '../components/FlowNode.vue';
import Icon from '../components/Icon.vue';
import LinkEdge from '../components/LinkEdge.vue';
import LinkPopover from '../components/LinkPopover.vue';
import PageNode from '../components/PageNode.vue';
import ImageViewer from '../components/ImageViewer.vue';
import PageSheet from '../components/PageSheet.vue';
import { splitPath } from '../../../shared/paths';
import { isWin, wheelZoomFactor } from '../lib/platform';
import SplitOverlay from '../components/SplitOverlay.vue';
import TodoPanel from '../components/TodoPanel.vue';
import Toast from '../components/Toast.vue';
import TopIslands from '../components/TopIslands.vue';
import { GRID, alignSnap, resolveOverlaps } from '../lib/align';
import type { Guides } from '../lib/align';
import { draftAspectTick, probeDrafts } from '../lib/draftSize';
import { PAGE_H, PAGE_W, buildEdges, buildGraph, flowBoxes, pageHeights, rectsOverlap } from '../lib/graph';
import type { EdgeData } from '../lib/graph';
import { cropPng, fileToPng } from '../lib/image';
import { createLimiter, createSheetCache } from '../lib/sheetCache';
import { keepPrefetch, releasePrefetch, runSheet } from '../lib/splitClient';
import type { SheetWork } from '../lib/sheet';
import { pendingBadge } from '../lib/apiPending';
import { closePdfImport, openPdfImport } from '../lib/pdfImport';
import type { SheetBox } from '../lib/splitSheet';
import { inTrunkSpecs } from '../lib/kickoff';
import { dropTarget, entering } from '../lib/motion';
import { useReducedMotion } from '../lib/useReducedMotion';
import { MAX_CARDS, finishDeal, startDeal } from '../lib/dealIn';
import {
  canvasBus, closeOverlays, commit, draftBust, copyKickoff, createBlankPage, createPageFromImage, createPagesFromSheet, deleteLink, deleteScreen, flash, flushChecks, focusFinding, markMoved, openPopover, openSheet, params, readiness,
  goStart, leaveToStart, openDir, openNotes, recheck, redo, renameScreen, setExistingPick, setSource, requestReveal, save, saveBeforeLeave, saveCopyAs, screenIds, store, undo,
} from '../store';
import type { MenuAction } from '../../../shared/api';

const props = defineProps<{ pkg: PackageData }>();

const {
  updateNodeInternals, zoomIn, zoomOut, zoomTo, setViewport, viewport, updateNode, getNodes, findNode, screenToFlowCoordinate,
  onNodeDrag, onNodeDragStart, onNodeDragStop, onNodesInitialized, onMoveEnd, onNodeClick, onEdgeClick, onPaneClick, onEdgeMouseEnter, onEdgeMouseLeave,
} = useVueFlow();

const tool = ref<'select' | 'pan' | 'link'>('select');
/** 网格：和背景点阵同间距；拖卡片吸附到网格，按住 ⌥ 拖动临时不吸附 */
const snapOff = ref(false);
const onAltKey = (e: KeyboardEvent) => { snapOff.value = e.altKey; };
const onBlurSnap = () => { snapOff.value = false; };
const winW = ref(window.innerWidth);
const winH = ref(window.innerHeight);
const compact = computed(() => winW.value < 1360);
const reduced = useReducedMotion();
const sheetW = computed(() => (compact.value ? 448 : 520));
const sheetShift = computed(() => (store.ui.sheetId ? sheetW.value + 14 : 0));

const edgeColor = (d: EdgeData) => (d.color ?? (d.conditional ? '#0066CC' : '#8A93A3'));
const decorate = (es: ReturnType<typeof buildEdges>): Edge[] => es.map((e) => ({
  ...e,
  selectable: true,
  selected: e.id === store.ui.selectedEdge,
  markerEnd: { type: MarkerType.ArrowClosed, color: edgeColor(e.data), width: 16, height: 16 },
}));

function flowNodes(pos: Record<string, { x: number; y: number }>): Node[] {
  const stateKeys = (f: { state?: { key: string }[] }) => (Array.isArray(f.state) ? f.state.map((s) => s.key).join(t('、')) : '');
  const flows = Array.isArray(store.spec.flows) ? store.spec.flows : [];
  return flowBoxes(store.spec, pos).map((b) => ({
    id: b.id, type: 'flow', position: { x: b.x, y: b.y },
    data: { name: b.name, state: stateKeys(flows.find((f) => `flow:${f.id}` === b.id) ?? {}), variants: b.kind === 'variants' ? { count: b.count ?? 0 } : null },
    style: { width: `${b.w}px`, height: `${b.h}px` },
    draggable: false, selectable: false, focusable: false, connectable: false, zIndex: b.kind === 'variants' ? -1 : -2,
  }));
}

const nodes = ref<Node[]>([]);
const edges = ref<Edge[]>([]);

const draftRels = () => (Array.isArray(store.spec.screens) ? store.spec.screens : [])
  .flatMap((s) => (s && typeof s.draft === 'string' && s.draft && s.draft !== 'none' ? [s.draft] : []));
function rebuild() {
  const g = buildGraph(store.spec, { nodes: store.positions }, {
    findings: store.checks?.design ?? props.pkg.checks.design,
    draftMissing: new Set(store.draftMissing),
    doc: store.apiDoc,
    kindDefault: new Set(store.kindDefault),
  });
  for (const [id, p] of Object.entries(g.positions)) if (!store.positions[id]) store.positions[id] = p;
  nodes.value = [
    ...flowNodes(g.positions),
    ...g.nodes.map((n) => ({ id: n.id, type: n.type, position: n.position, data: n.data, connectable: false, selected: n.id === store.ui.selectedNode }) as Node),
  ];
  edges.value = decorate(g.edges);
}
rebuild();
/** 卡变高后挪开重叠的页面：一次可撤销改动；返回挪了几张 */
function settleOverlaps(initial: boolean): number {
  const hs = pageHeights(store.spec, new Set(store.draftMissing));
  const cards = screenIds.value.flatMap((id) => (store.positions[id] ? [{ id, x: store.positions[id].x, y: store.positions[id].y, w: PAGE_W, h: hs.get(id) ?? PAGE_H }] : []));
  const moved = resolveOverlaps(cards, 24, GRID);
  const ids = Object.keys(moved);
  if (!ids.length) return 0;
  const positions = Object.fromEntries(ids.map((id) => [id, { x: store.positions[id].x, y: moved[id] }]));
  if (!commit(t('卡片变高，挪开重叠的页面'), [], { positions })) return 0;
  rebuild();
  flash(initial ? t('卡片按原图比例变高了，已把重叠的 {n} 张页面往下挪开（⌘Z 撤销）', { n: ids.length }) : t('已把重叠的 {n} 张页面往下挪开（⌘Z 撤销）', { n: ids.length }));
  return ids.length;
}
// 打开包：先读完所有草稿图尺寸，再重排、去重叠；发牌等它做完
const settled = probeDrafts(draftRels(), draftBust.value).then(() => { rebuild(); settleOverlaps(true); });
// locale：分组框、束线标签是 rebuild 时生成的文字
watch([() => store.rev, () => store.checks, () => store.draftMissing, () => store.kindDefault, locale], rebuild);
// 改名中的页面被删 / 撤销掉了：清掉改名状态，免得点卡片、点空白都被它挡住
watch(screenIds, (ids) => { if (store.ui.renamingId && !ids.includes(store.ui.renamingId)) store.ui.renamingId = null; });
// 图片尺寸陆续读到：合并成一次重排，卡高、连线端点、分组框一起更新
let aspectTimer = 0;
watch(draftAspectTick, () => { window.clearTimeout(aspectTimer); aspectTimer = window.setTimeout(() => { rebuild(); void nextTick(() => updateNodeInternals()); void settled.then(() => settleOverlaps(false)); }, 40); });
onBeforeUnmount(() => window.clearTimeout(aspectTimer));

/**
 * 新建页面的入场动画：找出这次多出来的页面 id，登记到 entering，PageNode 给内层 .sc-node 挂 .is-entering。
 * 改名（旧 id 消失、新 id 出现，数量相同）、打开包时的首次载入不算新建。拆图确认时浮层还没关，入场延后到浮层淡出之后。
 */
let knownIds = new Set(screenIds.value);
/** 批量导入（多页 PDF / 多图拖入）期间：暂停单张入场和发牌，建完后对这批新页统一发一次牌 */
let batchDepth = 0;
const batchFresh: string[] = [];
function announceFresh(fresh: string[]) {
  if (!fresh.length || reduced.value) return;
  if (fresh.length >= 2 && dealOk()) { void playDeal(fresh); return; }
  const base = split.value ? 300 : 0;
  fresh.forEach((id, i) => entering.set(id, base + Math.min(i, 5) * 28));
  setTimeout(() => { for (const id of fresh) entering.delete(id); }, base + 140 + 300 + 80);
}
async function batched<T>(fn: () => Promise<T>): Promise<T> {
  batchDepth++;
  try { return await fn(); } finally {
    batchDepth--;
    if (batchDepth === 0) {
      await nextTick();
      const now = new Set(screenIds.value);
      const ids = batchFresh.splice(0).filter((id) => now.has(id));
      announceFresh(ids);
    }
  }
}
watch(screenIds, (ids) => {
  const now = new Set(ids);
  const fresh = ids.filter((id) => !knownIds.has(id));
  const gone = [...knownIds].filter((id) => !now.has(id));
  knownIds = now;
  if (!fresh.length || fresh.length === gone.length) return;
  if (batchDepth > 0) { batchFresh.push(...fresh); return; }
  announceFresh(fresh);
});

/**
 * 叠摞 → 发牌入场（lib/dealIn.ts）：打开需求包首次布局完成、或一次新增 ≥2 张页面卡时播。
 * 只动每张卡的视觉层（内层 .sc-node 的 transform），不改节点 position、不写 store。
 * dealHide：已知要播、但动画还没接管的卡，先用一条临时样式藏住，免得闪一帧终态。
 */
const rootEl = ref<HTMLElement | null>(null);
const dealHide = ref<string[]>([]);
const dealCss = computed(() => dealHide.value.map((id) => `.vue-flow__node[data-id="${id.replace(/"/g, '')}"] .sc-node { opacity: 0; }`).join('\n'));
const dealHold = params.get('dealAt');
const dealOk = () => !reduced.value && !document.documentElement.classList.contains('no-motion') && screenIds.value.length <= MAX_CARDS;
let dealSeq = 0;
let dealWaitOff: (() => void) | null = null;
/** 立刻打断：等待阶段的取消掉，播放中的落到终点 */
function abortDeal() {
  dealSeq++;
  dealWaitOff?.();
  dealHide.value = [];
  finishDeal();
}
const nextFrame = () => new Promise<void>((r) => requestAnimationFrame(() => r()));
async function playDeal(ids: string[]) {
  abortDeal();
  const seq = dealSeq;
  if (ids.length < 2 || !dealOk()) return;
  dealHide.value = ids;
  const abort = () => abortDeal();
  const evs = ['pointerdown', 'wheel', 'keydown'] as const;
  for (const e of evs) window.addEventListener(e, abort, { capture: true, passive: true });
  dealWaitOff = () => { for (const e of evs) window.removeEventListener(e, abort, true); dealWaitOff = null; };
  try {
    // 等卡片都渲染出来、量好尺寸；拆图浮层还开着就等它关掉（再让浮层淡出一下）
    let ready = false;
    for (let i = 0; i < 90 && seq === dealSeq; i++) {
      await nextFrame();
      if (split.value) { i = Math.min(i, 30); continue; }
      const ns = ids.map((id) => findNode(id));
      if (ns.every((n) => n && n.dimensions.width > 0) && ids.every((id) => rootEl.value?.querySelector(`.vue-flow__node[data-id="${id}"] .sc-node`))) { ready = true; break; }
    }
    if (seq !== dealSeq) return;
    if (ready && ids.some((id) => entering.has(id))) for (const id of ids) entering.delete(id);
    const cards = ids.flatMap((id) => { const n = findNode(id); return n ? [{ id, x: n.position.x, y: n.position.y, w: n.dimensions.width || PAGE_W, h: n.dimensions.height || PAGE_H }] : []; });
    dealWaitOff?.();
    if (!ready || !rootEl.value) return;
    startDeal({ cards, root: rootEl.value, holdAt: dealHold === null ? undefined : Number(dealHold) });
  } finally {
    dealWaitOff?.();
    if (seq === dealSeq) dealHide.value = [];
  }
}
watch(() => store.ui.sheetId, (v) => { if (v) abortDeal(); });
// 首次打开：页面卡一开始就藏住，等布局完成后发牌
if (dealOk() && screenIds.value.length >= 2) dealHide.value = [...screenIds.value];

function currentPositions() {
  const out: Record<string, { x: number; y: number }> = {};
  for (const n of getNodes.value) if (n.type !== 'flow') out[n.id] = { x: n.position.x, y: n.position.y };
  return out;
}
function refreshFlowBoxes() {
  for (const b of flowBoxes(store.spec, currentPositions())) {
    updateNode(b.id, { position: { x: b.x, y: b.y }, style: { width: `${b.w}px`, height: `${b.h}px` } });
  }
}
/** 智能对齐：参与对齐的其它卡（页面、入口，不含分组底框和被拖的卡），尺寸用真实尺寸 */
const ALIGN_PX = 6;
const guides = ref<Guides | null>(null);
function otherBoxes(skip: Set<string>) {
  return getNodes.value.filter((n) => n.type !== 'flow' && !skip.has(n.id))
    .map((n) => ({ x: n.position.x, y: n.position.y, w: n.dimensions.width || PAGE_W, h: n.dimensions.height || PAGE_H }));
}
/**
 * 被拖的一组卡按整体外接框算吸附位置（对齐优先，没命中取整到网格）。
 * 拖动中 apply=false：卡跟手不动，只显示松手后会对齐到的参考线；松手时 apply=true，同一偏移施加到每张卡。
 */
function snapPlan(ids: string[]) {
  const group = ids.map((id) => findNode(id)).filter((n): n is NonNullable<typeof n> => !!n);
  if (!group.length) return null;
  const rects = group.map((n) => ({ x: n.position.x, y: n.position.y, w: n.dimensions.width || PAGE_W, h: n.dimensions.height || PAGE_H }));
  const x0 = Math.min(...rects.map((r) => r.x));
  const y0 = Math.min(...rects.map((r) => r.y));
  const box = { x: x0, y: y0, w: Math.max(...rects.map((r) => r.x + r.w)) - x0, h: Math.max(...rects.map((r) => r.y + r.h)) - y0 };
  const r = alignSnap(box, otherBoxes(new Set(ids)), ALIGN_PX / viewport.value.zoom, GRID);
  guides.value = r.guides.v.length || r.guides.h.length ? r.guides : null;
  return { items: group.map((n) => ({ id: n.id, x0: n.position.x, y0: n.position.y, dx: r.x - x0, dy: r.y - y0 })) };
}
type SnapItem = NonNullable<ReturnType<typeof snapPlan>>['items'][number];
function snapDragged(ids: string[], apply = true) {
  const plan = snapPlan(ids);
  if (!plan || !apply) return;
  for (const it of plan.items) updateNode(it.id, { position: { x: it.x0 + it.dx, y: it.y0 + it.dy } });
}

/**
 * 松手吸附动画：180ms，rAF 里直接改节点 position（不用 CSS transition），
 * 这样卡片、流程底框、连线和箭头每一帧都咬合。可被下一次拖动 / 删除 / 撤销打断（直接落到终点）；
 * 超过 12 张、位移不足 1.5px、或系统要求减少动态效果时直接到位。
 */
let snapRaf = 0;
let snapFinish: (() => void) | null = null;
function settleSnap() {
  if (snapRaf) { cancelAnimationFrame(snapRaf); snapRaf = 0; }
  const f = snapFinish;
  snapFinish = null;
  f?.();
}
function animateSnap(items: SnapItem[], done: () => void) {
  settleSnap();
  const place = (k: number) => { for (const it of items) updateNode(it.id, { position: { x: it.x0 + it.dx * k, y: it.y0 + it.dy * k } }); };
  const finish = () => { place(1); refreshFlowBoxes(); done(); };
  if (!items.length || reduced.value || items.length > 12 || items.every((it) => Math.hypot(it.dx, it.dy) < 1.5)) { finish(); return; }
  snapFinish = finish;
  const t0 = performance.now();
  const tick = (now: number) => {
    const p = Math.min(1, (now - t0) / 180);
    if (p >= 1) { snapRaf = 0; snapFinish = null; finish(); return; }
    place(1 - (1 - p) ** 3);
    refreshFlowBoxes();
    snapRaf = requestAnimationFrame(tick);
  };
  snapRaf = requestAnimationFrame(tick);
}
// 撤销 / 重做 / 删除 / 任何改动 spec 的操作：先让进行中的吸附落到终点，再重建画面
watch(() => store.rev, settleSnap, { flush: 'sync' });
const guideLines = computed(() => {
  const g = guides.value;
  if (!g) return [];
  const { x, y, zoom } = viewport.value;
  return [
    ...g.v.map((l) => ({ k: `v${l.x}`, x1: l.x * zoom + x, x2: l.x * zoom + x, y1: l.y0 * zoom + y, y2: l.y1 * zoom + y })),
    ...g.h.map((l) => ({ k: `h${l.y}`, x1: l.x0 * zoom + x, x2: l.x1 * zoom + x, y1: l.y * zoom + y, y2: l.y * zoom + y })),
  ];
});
let dragMoved = false;
onNodeDragStart(() => { dragMoved = false; abortDeal(); });
onNodeDrag(({ node, nodes: moving }) => {
  dragMoved = true;
  if (snapOff.value) guides.value = null;
  else snapDragged((moving?.length ? moving : [node]).map((n) => n.id), false);
  refreshFlowBoxes();
});
onNodeDragStop(({ node, nodes: moved }) => {
  // 松手才吸附：靠近参考线就对齐过去，否则取整到网格；按住 ⌥ 不吸附
  const list = moved?.length ? moved : [node];
  const plan = dragMoved && !snapOff.value ? snapPlan(list.map((n) => n.id)) : null;
  guides.value = null; // 参考线淡出（<Transition name="guide">）
  // 最终坐标立刻写进撤销栈 / 保存状态，不等动画
  const target = (id: string, fallback: { x: number; y: number }) => {
    const it = plan?.items.find((i) => i.id === id);
    return it ? { x: it.x0 + it.dx, y: it.y0 + it.dy } : (findNode(id)?.position ?? fallback);
  };
  for (const n of list) { const p = target(n.id, n.position); markMoved(n.id, Math.round(p.x), Math.round(p.y)); }
  animateSnap(plan?.items ?? [], () => { edges.value = decorate(buildEdges(store.spec, currentPositions(), { doc: store.apiDoc })); });
});
onMoveEnd(() => { store.viewport = { x: viewport.value.x, y: viewport.value.y, zoom: viewport.value.zoom }; });

onNodeClick(({ node }) => {
  if (dragMoved || node.type !== 'page' || tool.value === 'link') return;
  // 正在改名的就是这张卡：点它是在输入框里点，不开面板；别的卡在改名时点这张，照常打开
  if (store.ui.renamingId === node.id) return;
  openSheet(node.id);
  requestReveal([node.id]);
});
onEdgeClick(({ edge }) => {
  const d = edge.data as EdgeData;
  if (d.linkIndex === null || d.linkIndex === undefined) return;
  store.ui.selectedEdge = edge.id;
  openPopover({ kind: 'edit', index: d.linkIndex });
});
onPaneClick(() => {
  const ui = store.ui;
  if (ui.renamingId) return;
  ui.sheetId = null; ui.popover = null; ui.selectedEdge = null; ui.selectedNode = null;
});
onEdgeMouseEnter(({ edge }) => { store.ui.hoverEdge = edge.id; });
onEdgeMouseLeave(() => { store.ui.hoverEdge = null; });

// ---------- 视口 ----------

/** 适应全部：包住所有节点（含流程框），上下各多留出浮岛 / 操作坞的位置。 */
function fitAll(duration: number) {
  const ns = getNodes.value.filter((n) => n.dimensions.width > 0);
  if (!ns.length) return Promise.resolve(false);
  const x0 = Math.min(...ns.map((n) => n.position.x));
  const y0 = Math.min(...ns.map((n) => n.position.y)) - 62;
  const x1 = Math.max(...ns.map((n) => n.position.x + n.dimensions.width)) + 70;
  const y1 = Math.max(...ns.map((n) => n.position.y + n.dimensions.height)) + 62;
  const W = window.innerWidth;
  const H = window.innerHeight;
  const pad = 36;
  const z = Math.min(1, Math.max(0.35, Math.min((W - 2 * pad) / (x1 - x0), (H - 2 * pad) / (y1 - y0))));
  return setViewport({ x: (W - (x1 - x0) * z) / 2 - x0 * z, y: (H - (y1 - y0) * z) / 2 - y0 * z, zoom: z }, { duration });
}

let inited = false;
onNodesInitialized(async () => {
  if (inited) return;
  inited = true;
  await settled;
  await nextTick();
  if (store.viewport) await setViewport(store.viewport, { duration: 0 });
  else await fitAll(0);
  await nextTick();
  const imgs = [...document.images];
  await Promise.all(imgs.map((i) => (i.complete ? 1 : new Promise((r) => { i.onload = i.onerror = r; setTimeout(r, 3000); }))));
  await new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r)));
  if (dealHide.value.length) await playDeal([...dealHide.value]);
  window.__saReady = true;
});

const fit = () => fitAll(reduced.value ? 0 : 200);

/** 画布里不被浮层挡住的区域（屏幕坐标）。 */
function safeRect() {
  const ui = store.ui;
  const left = ui.todoOpen ? 14 + (compact.value ? 304 : 356) + 16 : 16;
  const right = ui.sheetId ? sheetW.value + 14 + 16 : 16;
  return { x0: left, y0: 58, x1: winW.value - right, y1: winH.value - 64 };
}

async function revealNodes(ids: string[], withPopover: boolean) {
  const ns = ids.map((id) => findNode(id)).filter((n): n is NonNullable<typeof n> => !!n && n.dimensions.width > 0);
  if (!ns.length) return;
  const x0 = Math.min(...ns.map((n) => n.position.x));
  const y0 = Math.min(...ns.map((n) => n.position.y));
  const x1 = Math.max(...ns.map((n) => n.position.x + n.dimensions.width)) + 70;
  const y1 = Math.max(...ns.map((n) => n.position.y + n.dimensions.height));
  const sr = safeRect();
  if (withPopover) sr.y1 = sr.y0 + (sr.y1 - sr.y0) * 0.5;
  const vp = viewport.value;
  let z = vp.zoom;
  const fitZ = Math.min((sr.x1 - sr.x0 - 48) / (x1 - x0), (sr.y1 - sr.y0 - 24) / (y1 - y0));
  if (fitZ < z) z = Math.max(Math.min(z, 0.75), fitZ);
  const inside = x0 * z + vp.x >= sr.x0 && x1 * z + vp.x <= sr.x1 && y0 * z + vp.y >= sr.y0 && y1 * z + vp.y <= sr.y1;
  if (inside && z === vp.zoom && !withPopover) return;
  const tx = (sr.x0 + sr.x1) / 2 - ((x0 + x1) / 2) * z;
  // 带气泡时把这两张卡贴在上半区，气泡才有地方落在它们下面
  const ty = withPopover ? sr.y0 + 14 - y0 * z : (sr.y0 + sr.y1) / 2 - ((y0 + y1) / 2) * z;
  await setViewport({ x: tx, y: ty, zoom: z }, { duration: reduced.value ? 0 : 420 });
  store.viewport = { x: tx, y: ty, zoom: z };
}
watch(() => store.ui.reveal?.tick, async () => {
  const r = store.ui.reveal;
  if (!r) return;
  await nextTick();
  await revealNodes(r.ids, r.withPopover);
});

// ---------- 连线（连线工具 / 页面卡右侧把手拖到另一张卡） ----------

const conn = ref<{ from: string; x0: number; y0: number; x: number; y: number } | null>(null);
function onPointerDown(e: PointerEvent) {
  settleSnap();
  dragMoved = false;
  const t = e.target as HTMLElement;
  const nodeEl = t.closest('.vue-flow__node-page') as HTMLElement | null;
  if (!nodeEl || e.button !== 0) return;
  const grip = !!t.closest('.grip');
  if (!grip && tool.value !== 'link') return;
  if (t.closest('input, button')) return;
  e.preventDefault();
  e.stopPropagation();
  const r = nodeEl.getBoundingClientRect();
  conn.value = { from: nodeEl.dataset.id ?? '', x0: r.right, y0: r.top + r.height / 2, x: e.clientX, y: e.clientY };
  window.addEventListener('pointermove', onConnMove);
  window.addEventListener('pointerup', onConnUp, { once: true });
}
function onConnMove(e: PointerEvent) {
  if (!conn.value) return;
  conn.value.x = e.clientX; conn.value.y = e.clientY;
  const id = (document.elementFromPoint(e.clientX, e.clientY)?.closest('.vue-flow__node-page') as HTMLElement | null)?.dataset.id;
  dropTarget.value = id && id !== conn.value.from ? id : null;
}
function onConnUp(e: PointerEvent) {
  window.removeEventListener('pointermove', onConnMove);
  dropTarget.value = null;
  const c = conn.value;
  conn.value = null;
  if (!c) return;
  const el = document.elementFromPoint(e.clientX, e.clientY)?.closest('.vue-flow__node-page') as HTMLElement | null;
  const to = el?.dataset.id;
  if (!to || to === c.from) return;
  openPopover({ kind: 'new', draft: { from: c.from, trigger: '', action: 'push', to } });
  requestReveal([c.from, to], true);
}

// ---------- 贴图 / 拖图新建页面 ----------

const MIN_GAP = 160;
function freeSpot(at: { x: number; y: number }) {
  const rects = getNodes.value.filter((n) => n.type !== 'flow').map((n) => ({ x: n.position.x, y: n.position.y, w: n.dimensions.width || PAGE_W, h: n.dimensions.height || PAGE_H }));
  let p = { x: Math.round(at.x), y: Math.round(at.y) };
  // 与同一行附近的卡水平间距至少 160px（竖向错开的卡不算）
  const tooClose = () => rects.some((r) => rectsOverlap({ x: p.x, y: p.y, w: PAGE_W, h: PAGE_H }, r, 24)
    || (p.y < r.y + r.h && r.y < p.y + PAGE_H && p.x < r.x + r.w + MIN_GAP && r.x < p.x + PAGE_W + MIN_GAP));
  for (let i = 0; i < 40 && tooClose(); i++) p = { x: p.x + 48, y: p.y + 24 };
  const r = alignSnap({ x: p.x, y: p.y, w: PAGE_W, h: PAGE_H }, rects, ALIGN_PX / viewport.value.zoom, GRID);
  return { x: r.x, y: r.y };
}
function centerSpot() {
  const sr = safeRect();
  const c = screenToFlowCoordinate({ x: (sr.x0 + sr.x1) / 2, y: (sr.y0 + sr.y1) / 2 });
  return freeSpot({ x: c.x - PAGE_W / 2, y: c.y - PAGE_H / 2 });
}
function addBlankPage(at?: { x: number; y: number }) {
  createBlankPage(at ?? centerSpot());
}
/** 双击画布空白处：在双击位置建一页（卡片、连线、浮层上的双击不算）。 */
function onCanvasDblClick(e: MouseEvent) {
  const t = e.target as HTMLElement | null;
  if (!t || !t.closest('.vue-flow') || t.closest('.vue-flow__node, .vue-flow__edge, .vue-flow__edge-labels, .vue-flow__edgelabel-renderer, input, textarea, button')) return;
  if (tool.value !== 'select' || store.ui.renamingId) return;
  const p = screenToFlowCoordinate({ x: e.clientX, y: e.clientY });
  const r = alignSnap({ x: p.x - PAGE_W / 2, y: p.y - PAGE_H / 2, w: PAGE_W, h: PAGE_H }, [], 0, GRID);
  addBlankPage({ x: r.x, y: r.y });
}
function centerPoint() {
  const sr = safeRect();
  return screenToFlowCoordinate({ x: (sr.x0 + sr.x1) / 2, y: (sr.y0 + sr.y1) / 2 });
}

// 粘贴 / 拖入的每张图先过自动切框：切出 ≥ 2 块就打开拆图浮层，否则照旧建一页。
interface SplitState { cache: ReturnType<typeof sheetCacheOf>; url: string; w: number; h: number; boxes: SheetBox[]; png: Uint8Array; bitmap: ImageBitmap; clean: ImageBitmap; spot: () => { x: number; y: number }; later: boolean; finish: (made?: boolean) => void }
const split = ref<SplitState | null>(null);
const splitView = ref<InstanceType<typeof SplitOverlay> | null>(null);
let splitDone: Promise<boolean> = Promise.resolve(false);
/** 待拆图（inbox）那条路里用户点了「稍后再拆」 */
let splitLater = false;

const toDataUrl = (png: Uint8Array) => new Promise<string>((resolve, reject) => {
  const fr = new FileReader();
  fr.onload = () => resolve(String(fr.result));
  fr.onerror = () => reject(fr.error);
  fr.readAsDataURL(new Blob([png as BlobPart], { type: 'image/png' }));
});

/** 正在处理图片的步数：> 0 时画布中央转圈（拆图浮层出来后不显示） */
const working = ref(0);
async function whileWorking<T>(fn: () => Promise<T>): Promise<T> {
  working.value++;
  try { return await fn(); } finally { working.value--; }
}
/** 处理是异步的：期间可能已经离开这个画布，算完的结果不能写进别的包 */
let gone = false;
onBeforeUnmount(() => { gone = true; });

/**
 * 处理一张图；开了拆图浮层时，等用户处理完（确认 / 整张当一页 / 取消）才返回。返回「是否建了页面」（取消 = false）。
 * laidOut：直接建页要落到画布上，得等画布布好；拆图浮层不用等。
 */
async function importImage(png: Uint8Array, spot: () => { x: number; y: number }, later = false, laidOut?: Promise<void>): Promise<boolean> {
  const dir = store.pkg?.dir;
  const stale = () => gone || store.pkg?.dir !== dir;
  const prep = await whileWorking(async () => {
    const work = await runSheet(png);
    const drop = () => { work?.bitmap.close(); work?.clean.close(); };
    if (stale()) { drop(); return false; }
    if (!work) {
      await laidOut;
      return stale() ? false : !!(await createPageFromImage(png, spot()));
    }
    const url = await toDataUrl(png);
    if (stale()) { drop(); return false; }
    return { work, url };
  });
  if (typeof prep === 'boolean') return prep;
  return openSplitOverlay(prep.work, prep.url, png, spot, later);
}
/** mac 每次识别起一个进程；Windows 的引擎本来就排队逐个做 */
const ocrLimit = createLimiter(isWin ? 1 : 3);
const sheetCacheOf = (clean: ImageBitmap) => createSheetCache(clean, (r) => cropPng(clean, r), (png) => window.sa.ocrLines(png), ocrLimit);
/** 浮层出来后趁空闲把各框先裁好，一次一个，不挡拖框 */
function precrop(cache: ReturnType<typeof sheetCacheOf>, boxes: SheetBox[]) {
  const queue = [...boxes];
  const step = () => {
    const b = queue.shift();
    if (!b || cache.disposed) return;
    void cache.png(b).catch(() => {}).then(() => { requestIdleCallback(step, { timeout: 500 }); });
  };
  requestIdleCallback(step, { timeout: 500 });
}
function openSplitOverlay({ bitmap, clean, width, height, boxes }: SheetWork, url: string, png: Uint8Array, spot: () => { x: number; y: number }, later: boolean): Promise<boolean> {
  const cache = sheetCacheOf(clean);
  splitDone = new Promise<boolean>((resolve) => {
    split.value = { cache, url, w: width, h: height, boxes, png, bitmap, clean, spot, later, finish: (made = false) => { cache.dispose(); bitmap.close(); if (clean !== bitmap) clean.close(); split.value = null; splitHint.value = ''; resolve(made); } };
  });
  precrop(cache, boxes);
  return splitDone;
}
/** 拆图浮层正在建页面：浮层里的操作全部锁住 */
const splitBusy = ref<'confirm' | 'whole' | null>(null);
/** 等识别等在首次预热上时，按钮旁说明一下 */
const splitHint = ref('');
async function onSplitConfirm(boxes: SheetBox[], saveOverview: boolean) {
  const st = split.value;
  if (!st || splitBusy.value) return;
  splitBusy.value = 'confirm';
  let made = false;
  try {
    if (boxes.some((b) => b.kind === 'note' && !st.cache.ready(b))) {
      void window.sa.ocrWarming().then((warming) => { if (warming && split.value === st) splitHint.value = t('首次使用，正在准备文字识别…'); });
    }
    const parts = await Promise.all(boxes.map(async (b) => ({ kind: b.kind, x: b.x, y: b.y, w: b.w, h: b.h, attachTo: b.attachTo ?? null, png: await st.cache.png(b), lines: () => st.cache.linesWithRetry(b) })));
    const c = centerPoint();
    const ids = await createPagesFromSheet({ overview: saveOverview ? st.png : null, parts, center: { x: c.x, y: c.y } });
    made = !!ids;
    if (ids) {
      // 等新卡片量出尺寸，适应画布才算得进它们
      await nextTick();
      for (let i = 0; i < 20 && !ids.every((id) => (findNode(id)?.dimensions.width ?? 0) > 0); i++) await nextFrame();
      void fit();
    }
  } catch { flash(t('这张图裁不出来')); }
  st.finish(made);
  splitBusy.value = null;
}
async function onSplitWhole() {
  const st = split.value;
  if (!st || splitBusy.value) return;
  splitBusy.value = 'whole';
  let id: string | null = null;
  try { id = await createPageFromImage(st.png, st.spot()); } finally {
    st.finish(!!id);
    splitBusy.value = null;
  }
}
/** 拆图浮层的文字识别兜底：裁出这块图交给主进程 Vision，返回识别出的行（不可用返回 null）。 */
async function recognizeBox(b: SheetBox) {
  const st = split.value;
  if (!st) return null;
  return st.cache.lines(b);
}
const onSplitCancel = () => {
  const st = split.value;
  if (!st || splitBusy.value) return;
  if (st.later) splitLater = true;
  st.finish();
};

const isPdfFile = (f: File) => f.type === 'application/pdf' || /\.pdf$/i.test(f.name);
// Windows 上 HEIC / TIFF 解不开（类型可能是空串，按扩展名认）
const isForeign = (f: File) => isWin && winImageFileKind(f.name) === 'unsupported';
const pdfFail = () => t('PDF 读不出来（加密的 PDF 先解除密码）');
/** PDF 超过上限只渲染前面几页：告诉用户 */
function noteTruncated(r: { pages: Uint8Array[]; total: number }) {
  if (r.total > r.pages.length) flash(t('PDF 共 {total} 页，只导入前 {n} 页', { total: r.total, n: r.pages.length }));
}

/** 多页 PDF：弹窗选每页导入当前包 / 新建需求包 / 跳过 */
async function importPdfPages(r: { pages: Uint8Array[]; total: number }, spot: (n: number) => () => { x: number; y: number }) {
  const res = await openPdfImport({ pages: r.pages, total: r.total, currentName: store.spec.module?.name ?? t('当前需求包'), currentEmpty: screenIds.value.length === 0 });
  if (!res) return;
  // 点了「打开第 1 个」：弹窗还开着转圈。当前包有页要拆就先关（要在拆图浮层里操作），否则等打开完再关
  let dialogOpen = res.action === 'open-first';
  const closeDialog = () => { if (dialogOpen) { dialogOpen = false; closePdfImport(); } };
  let left = false;
  try {
    if (res.current.length) closeDialog();
    let n = 0;
    let allMade = true;
    await batched(async () => { for (const i of res.current) { if (!(await importImage(r.pages[i], spot(n++)))) allMade = false; } });
    if (res.action && allMade) {
      // 完成态里点了「打开第 1 个」/「回到开始页」：先存当前包再离开
      if (!(await saveBeforeLeave())) return;
      left = true;
      if (res.action === 'open-first' && res.created[0]) await openDir(res.created[0].dir);
      else goStart();
      return;
    }
  } finally {
    closeDialog();
    // 留在当前画布：弹窗里预取的那张用不上了
    if (!left) releasePrefetch();
  }
  if (res.created.length) flash(t('新建了 {n} 个需求包：{names}。在开始页「最近打开」里打开，打开时切框', { n: res.created.length, names: res.created.map((c) => c.name).join(t('、')) }));
}

async function pasteImage() {
  if (working.value || split.value) return;
  const r = await whileWorking(clipboardPages);
  if (!r) { flash(t('剪贴板里没有图片或 PDF')); return; }
  if ('error' in r) { flash(r.error); return; }
  if (!r.pages.length) { flash(pdfFail()); return; }
  if (r.pages.length > 1) { await importPdfPages(r, () => centerSpot); return; }
  noteTruncated(r);
  for (const png of r.pages) await importImage(png, centerSpot);
}
const onDrop = (e: DragEvent) => batched(() => dropFiles(e));
async function dropFiles(e: DragEvent) {
  const files = [...(e.dataTransfer?.files ?? [])].filter((f) => f.type.startsWith('image/') || isPdfFile(f) || isForeign(f));
  if (!files.length || working.value || split.value) return;
  let i = 0;
  const spotAt = (n: number) => () => {
    const c = screenToFlowCoordinate({ x: e.clientX + n * 30, y: e.clientY + n * 30 });
    return freeSpot({ x: c.x - PAGE_W / 2, y: c.y - PAGE_H / 2 });
  };
  for (const f of files) {
    if (isForeign(f)) { flash(unsupportedImage()); continue; }
    if (isPdfFile(f)) {
      // PDF：每页高清渲染成图（长边约 4800px），逐页走拆图
      const r = await whileWorking(async () => window.sa.renderPdf(new Uint8Array(await f.arrayBuffer())));
      if (!r || !r.pages.length) { flash(pdfFail()); continue; }
      if (r.pages.length > 1) { await importPdfPages(r, (n) => spotAt(i + n)); i++; continue; }
      noteTruncated(r);
      for (const png of r.pages) await importImage(png, spotAt(i++));
      continue;
    }
    try {
      await importImage(await whileWorking(() => fileToPng(f)), spotAt(i));
    } catch { flash(t('这张图读不出来')); }
    i++;
  }
}

// ---------- 键盘 ----------

const isEditing = (t: EventTarget | null) => {
  const el = t as HTMLElement | null;
  return !!el && (el.tagName === 'INPUT' || el.tagName === 'TEXTAREA' || el.tagName === 'SELECT' || el.isContentEditable);
};
function deleteSelected() {
  const ui = store.ui;
  if (ui.popover?.kind === 'edit') { deleteLink(ui.popover.index); return; }
  const m = /^link:(\d+)(?:~\d+)?$/.exec(ui.selectedEdge ?? '');
  if (m) { deleteLink(Number(m[1])); return; }
  if (ui.selectedNode) deleteScreen(ui.selectedNode);
}
const ARROWS: Record<string, [number, number]> = { ArrowLeft: [-1, 0], ArrowRight: [1, 0], ArrowUp: [0, -1], ArrowDown: [0, 1] };
/** 方向键微调选中页面：1px，⇧ 10px；同一页连续按合并成一步撤销。 */
function nudge(dx: number, dy: number) {
  settleSnap();
  const id = store.ui.selectedNode;
  const n = id ? findNode(id) : undefined;
  if (!id || !n) return false;
  const x = Math.round(n.position.x + dx);
  const y = Math.round(n.position.y + dy);
  updateNode(id, { position: { x, y } });
  markMoved(id, x, y, `nudge:${id}`);
  refreshFlowBoxes();
  edges.value = decorate(buildEdges(store.spec, currentPositions(), { doc: store.apiDoc }));
  return true;
}

function runAction(a: MenuAction) {
  if (a === 'zoom-in') void zoomIn();
  else if (a === 'zoom-out') void zoomOut();
  else if (a === 'zoom-fit') void fit();
  else if (a === 'zoom-reset') void zoomTo(1);
  else if (a === 'toggle-todo') store.ui.todoOpen = !store.ui.todoOpen;
  else if (a === 'open-apis') store.ui.dialog = store.ui.dialog === 'apis' ? null : 'apis';
  else if (a === 'open-flows') store.ui.dialog = store.ui.dialog === 'flows' ? null : 'flows';
  else if (a === 'copy-kickoff') void copyKickoff();
  else if (a === 'close-overlay') closeOverlays();
}

function onKey(e: KeyboardEvent) {
  const editing = isEditing(e.target);
  if (store.conflict || split.value || working.value || overviewOpen.value) return;
  if (e.key === 'Escape') {
    if (editing) { (e.target as HTMLElement).blur(); return; }
    closeOverlays();
    return;
  }
  if (e.metaKey || e.ctrlKey) {
    const k = e.key.toLowerCase();
    if (e.shiftKey && k === 'c') { e.preventDefault(); void copyKickoff(); return; }
    if (e.shiftKey && !(e.key === '+' || e.key === '=')) return;
    if (e.key === '=' || e.key === '+') { e.preventDefault(); void zoomIn(); }
    else if (e.key === '-') { e.preventDefault(); void zoomOut(); }
    else if (e.key === '0') { e.preventDefault(); void fit(); }
    else if (e.key === '1') { e.preventDefault(); void zoomTo(1); }
    else if (e.key === '2') { e.preventDefault(); if (store.ui.selectedNode) requestReveal([store.ui.selectedNode]); }
    else if (k === 'j') { e.preventDefault(); store.ui.todoOpen = !store.ui.todoOpen; }
    else if (e.key === '.') { e.preventDefault(); runAction('open-apis'); }
    return;
  }
  if (editing) return;
  if (e.key in ARROWS) {
    if (store.ui.dialog) return;
    const [dx, dy] = ARROWS[e.key];
    const step = e.shiftKey ? 10 : 1;
    if (nudge(dx * step, dy * step)) e.preventDefault();
    return;
  }
  if (store.ui.dialog) return;
  if (e.key === 'Delete' || e.key === 'Backspace') { e.preventDefault(); deleteSelected(); return; }
  if (e.key === 'v' || e.key === 'V') tool.value = 'select';
  else if (e.key === 'h' || e.key === 'H') tool.value = 'pan';
  else if (e.key === 'l' || e.key === 'L') tool.value = 'link';
}
/** Windows：Ctrl + 滚轮（含触控板捏合）以鼠标处为中心缩放 */
function onPinch(e: WheelEvent) {
  const target = e.target as Element;
  if (!e.ctrlKey || !target.closest('.vue-flow') || target.closest('.nowheel')) return;
  e.preventDefault();
  e.stopPropagation();
  const box = target.closest('.vue-flow')!.getBoundingClientRect();
  const { x, y, zoom } = viewport.value;
  const next = Math.min(2, Math.max(0.35, zoom * wheelZoomFactor(e.deltaY, e.deltaMode)));
  const px = e.clientX - box.left;
  const py = e.clientY - box.top;
  void setViewport({ x: px - (px - x) * (next / zoom), y: py - (py - y) * (next / zoom), zoom: next });
}
const onResize = () => { winW.value = window.innerWidth; winH.value = window.innerHeight; };
onMounted(() => {
  // 空包没有节点，onNodesInitialized 不会触发：直接算就绪
  if (!nodes.value.length) { inited = true; void nextTick(() => { window.__saReady = true; }); }
  window.addEventListener('keydown', onKey);
  window.addEventListener('keydown', onAltKey);
  window.addEventListener('keyup', onAltKey);
  window.addEventListener('blur', onBlurSnap);
  window.addEventListener('resize', onResize);
  if (isWin) window.addEventListener('wheel', onPinch, { capture: true, passive: false });
  canvasBus.pasteImage = pasteImage;
  canvasBus.run = runAction;
  if (params.get('shot') === '1') installShotHooks();
  void takeInbox();
});

/** 从多页 PDF 新建的包：打开时把待导入的页面图逐张走拆图；拆完（建了页面）登记一下，保存成功后主进程才删这张；不保存则留着下次再拆 */
async function takeInbox() {
  const dir = store.pkg?.dir;
  if (!dir) return;
  const items = await window.sa.peekInbox(dir);
  // 开始页 / 导入弹窗预取过的图，只有正是这个包的第一张才留着
  if (!items.length) { releasePrefetch(); return; }
  keepPrefetch(items[0].png);
  const laidOut = nextTick().then(() => new Promise<void>((r) => setTimeout(r, 200)));
  splitLater = false;
  for (const it of items) {
    if (gone) return;
    if (await importImage(it.png, centerSpot, true, laidOut)) await window.sa.clearInboxItem(dir, it.file);
    if (splitLater) { splitLater = false; await leaveToStart(); return; }
  }
}
onBeforeUnmount(() => {
  abortDeal();
  settleSnap();
  entering.clear();
  dropTarget.value = null;
  window.removeEventListener('keydown', onKey);
  window.removeEventListener('keydown', onAltKey);
  window.removeEventListener('keyup', onAltKey);
  window.removeEventListener('blur', onBlurSnap);
  window.removeEventListener('resize', onResize);
  window.removeEventListener('wheel', onPinch, { capture: true });
  canvasBus.pasteImage = undefined;
  canvasBus.run = undefined;
  window.__saReady = false;
});

// ---------- 截图用钩子（只在 ?shot=1 时存在） ----------

function installShotHooks() {
  const hooks = {
    async paste(b64: string): Promise<string | null> {
      const bin = atob(b64);
      const bytes = new Uint8Array(bin.length);
      for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
      return createPageFromImage(bytes, centerSpot());
    },
    /** 拆图：打开浮层（不等用户处理完），返回自动切出的框 */
    async openSplit(b64: string): Promise<string> {
      const bin = atob(b64);
      const bytes = new Uint8Array(bin.length);
      for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
      void importImage(bytes, centerSpot);
      for (let i = 0; i < 100 && !split.value; i++) await new Promise((r) => setTimeout(r, 50));
      await nextTick();
      const bs = split.value?.boxes ?? [];
      await splitView.value?.ocrDone();
      await nextTick();
      return `拆图框 ${bs.length} 个（像素规则）：${bs.map((b, k) => `#${k + 1} ${b.kind}${b.kind === 'note' ? `→${(b.attachTo ?? -1) + 1}` : ''} (${b.x},${b.y},${b.w},${b.h})`).join('；')}\n最终（含 OCR 改判）：${splitView.value?.summary() ?? ''}`;
    },
    async confirmSplit() {
      splitView.value?.confirm();
      await splitDone;
      await new Promise((r) => setTimeout(r, 400));
    },
    finishRename() {
      const id = store.ui.renamingId;
      store.ui.renamingId = null;
      if (id) openSheet(id);
    },
    openSheet(id: string, section?: 'basic' | 'api' | 'out' | 'more', focus?: string) { openSheet(id, section ?? null, focus ?? null); requestReveal([id]); },
    openLink(index: number) {
      const l = (store.spec.links ?? [])[index];
      store.ui.selectedEdge = `link:${index}`;
      openPopover({ kind: 'edit', index });
      if (l) requestReveal([l.from, ...(typeof l.to === 'string' ? [l.to] : [])], true);
    },
    openLinkBetween(from: string, to: string) {
      const i = (store.spec.links ?? []).findIndex((l) => l.from === from && l.to === to);
      if (i >= 0) hooks.openLink(i);
      return i;
    },
    openNewLink(from: string, to?: string) {
      openPopover({ kind: 'new', draft: { from, trigger: '', action: 'push', ...(to ? { to } : {}) } });
      requestReveal([from, ...(to ? [to] : [])], true);
    },
    openTodo() { store.ui.todoOpen = true; },
    openOverview() { overviewOpen.value = true; },
    /** 打开第一个带附图的页面的浮卡，返回它的 id */
    openFirstAttached() {
      const s = (store.spec.screens ?? []).find((x) => Array.isArray(x.attachments) && x.attachments.length);
      if (s) { openSheet(s.id, 'basic'); requestReveal([s.id]); }
      return s?.id ?? null;
    },
    openDialog(which: 'apis' | 'flows' | 'notes') { store.ui.dialog = which; },
    openNote(id: string) { openNotes(id); },
    failSave(msg: string) { store.saveError = msg; },
    hover(id: string | null) { store.ui.hoverEdge = id; },
    copyKickoff,
    text() { return store.specText; },
    async undoAll() { let n = 0; while (await undo()) n++; return n; },
    rename(a: string, b: string) { return renameScreen(a, b); },
    pickExisting(id: string, file: string, cls: string) { setSource(id, 'existing'); setExistingPick(id, file, cls); },
    deleteScreen(id: string) { deleteScreen(id, true); },
    focusFinding(rule: string) {
      const f = (store.checks?.design ?? []).find((x) => x.level === 'error' && x.id === rule);
      if (f) focusFinding(f);
      return !!f;
    },
    /** 截图用：把最后一张卡挪到离第一张左边 / 另一张顶边几像素的地方，走一遍真实的吸附，留着参考线 */
    showGuides() {
      const ps = getNodes.value.filter((n) => n.type === 'page');
      if (ps.length < 3) return false;
      const [a, b] = ps;
      const m = ps[ps.length - 1];
      updateNode(m.id, { position: { x: a.position.x + 3, y: b.position.y + 2 } });
      snapDragged([m.id]);
      return guides.value !== null;
    },
    hideGuides() { guides.value = null; },
    fit,
    flush: flushChecks,
    resetView() { return fitAll(0); },
    clear() { store.ui.dialog = null; store.ui.sheetId = null; store.ui.popover = null; store.ui.todoOpen = false; store.ui.selectedEdge = null; store.ui.selectedNode = null; },
    state() {
      return { screens: (store.spec.screens ?? []).map((s) => s.id), links: (store.spec.links ?? []).map((l, i) => `${i}:${l.from}>${l.to ?? ''}`), design: (store.checks?.design ?? []).filter((f) => f.level === 'error').length };
    },
    async ready() {
      await nextTick();
      await new Promise((r) => setTimeout(r, 350));
      await flushChecks();
      await new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r)));
      const imgs = [...document.images];
      await Promise.all(imgs.map((i) => (i.complete ? 1 : new Promise((r) => { i.onload = i.onerror = r; setTimeout(r, 3000); }))));
      return true;
    },
  };
  (window as unknown as { __sa: typeof hooks }).__sa = hooks;
}

const overviewOpen = ref(false);
const overviews = computed(() => (Array.isArray(store.spec.module?.overviews) ? store.spec.module!.overviews!.filter((x) => typeof x === 'string') : []));
const overviewSrcs = computed(() => overviews.value.map((r) => `sa-draft://pkg/${r.split('/').map(encodeURIComponent).join('/')}`));

const outsideTrunk = ref(false);
/** 顶栏「N 个接口待文档」：从内存里的 spec 算（含未保存修改） */
const pendingInfo = computed(() => pendingBadge(store.spec));
async function refreshTrunkFlag() {
  const home = await window.sa.homeDir();
  outsideTrunk.value = !inTrunkSpecs(props.pkg.dir, store.spec.module?.repo ?? '', home);
}
void refreshTrunkFlag();
watch(() => store.spec.module?.repo, () => { void refreshTrunkFlag(); });

const pathLabel = computed(() => splitPath(props.pkg.dir).slice(-2).join('/'));
const pageCount = computed(() => (Array.isArray(store.spec.screens) ? store.spec.screens.length : 0));
const reveal = () => window.sa.revealInFinder(props.pkg.specPath);
async function doSave() { if (await save()) flash(t('已保存')); }
</script>

<template>
  <div ref="rootEl" class="canvas-root" @pointerdown.capture="onPointerDown" @dblclick="onCanvasDblClick" @dragover.prevent @drop.prevent="onDrop">
    <VueFlow
      v-model:nodes="nodes"
      v-model:edges="edges"
      :min-zoom="0.35"
      :node-drag-threshold="4"
      :max-zoom="2"
      :nodes-draggable="tool === 'select'"
      :nodes-connectable="false"
      :elements-selectable="tool !== 'pan'"
      :pan-on-scroll="true"
      :zoom-on-scroll="false"
      :zoom-on-pinch="true"
      :zoom-on-double-click="false"
      pan-activation-key-code="Space"
      :disable-keyboard-a11y="true"
      :delete-key-code="null"
      :class="{ 'tool-pan': tool === 'pan', 'tool-link': tool === 'link' }"
    >
      <Background :gap="GRID" :size="1" pattern-color="#D6D6CF" />
      <template #node-page="p"><PageNode :data="p.data" :selected="p.selected" /></template>
      <template #node-entry="p"><EntryNode :data="p.data" /></template>
      <template #node-flow="p"><FlowNode :data="p.data" /></template>
      <template #edge-link="p"><LinkEdge v-bind="p" /></template>
    </VueFlow>

    <component :is="'style'" v-if="dealCss">{{ dealCss }}</component>

    <Transition name="guide">
      <svg v-if="guideLines.length" class="align-guides" aria-hidden="true">
        <line v-for="l in guideLines" :key="l.k" :x1="l.x1" :y1="l.y1" :x2="l.x2" :y2="l.y2" />
      </svg>
    </Transition>

    <svg v-if="conn" class="conn-line" aria-hidden="true">
      <path :d="`M${conn.x0},${conn.y0} C${conn.x0 + 60},${conn.y0} ${conn.x - 60},${conn.y} ${conn.x},${conn.y}`" />
      <circle :cx="conn.x" :cy="conn.y" :r="dropTarget ? 5 : 4" />
    </svg>

    <TopIslands
      :name="store.spec.module?.name ?? t('需求包')"
      :path-label="pathLabel"
      :pages="pageCount"
      :readiness="readiness"
      :panel-open="store.ui.todoOpen"
      :compact="compact"
      :dirty="store.dirty"
      :saving="store.saving"
      :read-only="pkg.readOnly"
      :copied="store.ui.kickoffCopied"
      :outside-trunk="outsideTrunk"
      :pending="pendingInfo"
      @toggle-panel="store.ui.todoOpen = !store.ui.todoOpen"
      :save="doSave"
      :recheck="recheck"
      :reveal="reveal"
      :kickoff="copyKickoff"
      @open-apis="store.ui.dialog = 'apis'"
      @open-flows="store.ui.dialog = 'flows'"
      @open-notes="openNotes()"
      :home="leaveToStart"
    />
    <Transition :css="false" v-bind="todoGrow">
      <TodoPanel v-if="store.ui.todoOpen" :compact="compact" @close="store.ui.todoOpen = false" />
    </Transition>
    <Transition :css="false" v-bind="sheetGrow">
      <PageSheet v-if="store.ui.sheetId && !store.ui.dialog" :class="{ compact }" />
    </Transition>
    <Transition name="lp">
      <LinkPopover v-if="store.ui.popover && !store.ui.dialog" :key="store.ui.popover.kind === 'edit' ? `e${store.ui.popover.index}` : 'new'" />
    </Transition>
    <Transition name="banner">
      <div v-if="store.saveError" class="banner" role="alert">
        <Icon name="circle-alert" />
        <span class="msg"><b>{{ t('保存失败：') }}</b>{{ store.saveError }}{{ t('。当前修改仍保留在内存里。') }}</span>
        <ActionBtn class="sm" icon="refresh-cw" :busy="store.saving" :run="doSave">{{ t('重试保存') }}</ActionBtn>
        <ActionBtn class="sm" icon="copy" :run="saveCopyAs">{{ t('另存副本…') }}</ActionBtn>
        <button class="btn sm" :aria-label="t('关闭')" @click="store.saveError = null"><Icon name="x" /></button>
      </div>
    </Transition>
    <div v-if="!pageCount && !working" class="empty-hint"><Icon name="image" /><b>{{ t('⌘V 粘贴草稿图，或把图片拖进来') }}</b><span>{{ t('每张图建一个页面，之后选接口、连线') }}</span><span>{{ t('或双击空白处新建空白页面') }}</span></div>
    <DockBar
      v-model:tool="tool" :zoom="viewport.zoom" :can-undo="store.undoN > 0" :can-redo="store.redoN > 0" :shift="sheetShift"
      @add-page="addBlankPage()" @zoom-in="zoomIn()" @zoom-out="zoomOut()" @fit="fit" @undo="undo()" @redo="redo()"
      :has-overview="overviews.length > 0" @overview="overviewOpen = true"
    />
    <Transition :css="false" v-bind="bigwinGrow">
      <DialogApis v-if="store.ui.dialog === 'apis'" />
      <DialogFlows v-else-if="store.ui.dialog === 'flows'" />
      <DialogNotes v-else-if="store.ui.dialog === 'notes'" />
    </Transition>
    <Transition name="split">
      <SplitOverlay
        v-if="split" ref="splitView" :src="split.url" :width="split.w" :height="split.h" :boxes="split.boxes" :recognize="recognizeBox" :cancel-label="split.later ? t('稍后再拆') : undefined" :busy="splitBusy" :hint="splitHint"
        @confirm="onSplitConfirm" @whole="onSplitWhole" @cancel="onSplitCancel"
      />
    </Transition>
    <Transition :css="false" v-bind="viewerGrow">
      <ImageViewer v-if="overviewOpen && overviewSrcs.length" :srcs="overviewSrcs" :title="t('总览图')" @close="overviewOpen = false" />
    </Transition>
    <div v-if="working && !split" class="split-busy" role="status">
      <div><span class="ic spin" aria-hidden="true" />{{ t('正在拆图…') }}</div>
    </div>
    <ApiDocDiffModal />
    <ConfirmModal />
    <ConflictModal />
    <Toast />
  </div>
</template>
