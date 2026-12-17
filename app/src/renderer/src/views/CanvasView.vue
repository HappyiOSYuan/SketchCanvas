<script setup lang="ts">
import { computed, nextTick, onBeforeUnmount, onMounted, ref, watch } from 'vue';
import { MarkerType, VueFlow, useVueFlow } from '@vue-flow/core';
import type { Edge, Node } from '@vue-flow/core';
import { Background } from '@vue-flow/background';
import type { PackageData } from '../../../shared/api';
import ConfirmModal from '../components/ConfirmModal.vue';
import ConflictModal from '../components/ConflictModal.vue';
import DialogApis from '../components/DialogApis.vue';
import DialogFlows from '../components/DialogFlows.vue';
import DockBar from '../components/DockBar.vue';
import EntryNode from '../components/EntryNode.vue';
import FlowNode from '../components/FlowNode.vue';
import Icon from '../components/Icon.vue';
import LinkEdge from '../components/LinkEdge.vue';
import LinkPopover from '../components/LinkPopover.vue';
import PageNode from '../components/PageNode.vue';
import ImageViewer from '../components/ImageViewer.vue';
import PageSheet from '../components/PageSheet.vue';
import SplitOverlay from '../components/SplitOverlay.vue';
import TodoPanel from '../components/TodoPanel.vue';
import TopIslands from '../components/TopIslands.vue';
import { PAGE_H, PAGE_W, buildEdges, buildGraph, flowBoxes, rectsOverlap } from '../lib/graph';
import type { EdgeData } from '../lib/graph';
import { bitmapFrom, cropPng, decodeSheet, fileToPng } from '../lib/image';
import { inpaint, splitSheet } from '../lib/splitSheet';
import { openPdfImport } from '../lib/pdfImport';
import type { SheetBox } from '../lib/splitSheet';
import { inTrunkSpecs } from '../lib/kickoff';
import {
  canvasBus, closeOverlays, copyKickoff, createPageFromImage, createPagesFromSheet, deleteLink, deleteScreen, flash, flushChecks, focusFinding, markMoved, openPopover, openSheet, params, readiness,
  goStart, leaveToStart, openDir, recheck, redo, renameScreen, requestReveal, save, saveBeforeLeave, saveCopyAs, screenIds, store, undo,
} from '../store';
import type { MenuAction } from '../../../shared/api';

const props = defineProps<{ pkg: PackageData }>();

const {
  zoomIn, zoomOut, zoomTo, setViewport, viewport, updateNode, getNodes, findNode, screenToFlowCoordinate,
  onNodeDrag, onNodeDragStart, onNodeDragStop, onNodesInitialized, onMoveEnd, onNodeClick, onEdgeClick, onPaneClick, onEdgeMouseEnter, onEdgeMouseLeave,
} = useVueFlow();

const tool = ref<'select' | 'pan' | 'link'>('select');
const winW = ref(window.innerWidth);
const winH = ref(window.innerHeight);
const compact = computed(() => winW.value < 1360);
const reduced = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
const sheetW = computed(() => (compact.value ? 448 : 520));
const sheetShift = computed(() => (store.ui.sheetId ? sheetW.value + 14 : 0));

const edgeColor = (d: EdgeData) => (d.conditional ? '#0066CC' : '#8A93A3');
const decorate = (es: ReturnType<typeof buildEdges>): Edge[] => es.map((e) => ({
  ...e,
  selectable: true,
  selected: e.id === store.ui.selectedEdge,
  markerEnd: { type: MarkerType.ArrowClosed, color: edgeColor(e.data), width: 16, height: 16 },
}));

function flowNodes(pos: Record<string, { x: number; y: number }>): Node[] {
  const stateKeys = (f: { state?: { key: string }[] }) => (Array.isArray(f.state) ? f.state.map((s) => s.key).join('、') : '');
  const flows = Array.isArray(store.spec.flows) ? store.spec.flows : [];
  return flowBoxes(store.spec, pos).map((b) => ({
    id: b.id, type: 'flow', position: { x: b.x, y: b.y },
    data: { name: b.name, state: stateKeys(flows.find((f) => `flow:${f.id}` === b.id) ?? {}) },
    style: { width: `${b.w}px`, height: `${b.h}px` },
    draggable: false, selectable: false, focusable: false, connectable: false, zIndex: -1,
  }));
}

const nodes = ref<Node[]>([]);
const edges = ref<Edge[]>([]);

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
watch([() => store.rev, () => store.checks, () => store.draftMissing, () => store.kindDefault], rebuild);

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
let dragMoved = false;
onNodeDragStart(() => { dragMoved = false; });
onNodeDrag(() => { dragMoved = true; refreshFlowBoxes(); });
onNodeDragStop(({ node }) => {
  markMoved(node.id, Math.round(node.position.x), Math.round(node.position.y));
  refreshFlowBoxes();
  edges.value = decorate(buildEdges(store.spec, currentPositions(), { doc: store.apiDoc }));
});
onMoveEnd(() => { store.viewport = { x: viewport.value.x, y: viewport.value.y, zoom: viewport.value.zoom }; });

onNodeClick(({ node }) => {
  if (dragMoved || node.type !== 'page' || tool.value === 'link') return;
  if (store.ui.renamingId) return;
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
  if (store.viewport) await setViewport(store.viewport, { duration: 0 });
  else await fitAll(0);
  await nextTick();
  const imgs = [...document.images];
  await Promise.all(imgs.map((i) => (i.complete ? 1 : new Promise((r) => { i.onload = i.onerror = r; setTimeout(r, 3000); }))));
  await new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r)));
  window.__saReady = true;
});

const fit = () => fitAll(reduced ? 0 : 200);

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
  await setViewport({ x: tx, y: ty, zoom: z }, { duration: reduced ? 0 : 260 });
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
function onConnMove(e: PointerEvent) { if (conn.value) { conn.value.x = e.clientX; conn.value.y = e.clientY; } }
function onConnUp(e: PointerEvent) {
  window.removeEventListener('pointermove', onConnMove);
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
  for (let i = 0; i < 40 && tooClose(); i++) p = { x: p.x + 40, y: p.y + 30 };
  return p;
}
function centerSpot() {
  const sr = safeRect();
  const c = screenToFlowCoordinate({ x: (sr.x0 + sr.x1) / 2, y: (sr.y0 + sr.y1) / 2 });
  return freeSpot({ x: c.x - PAGE_W / 2, y: c.y - PAGE_H / 2 });
}
function centerPoint() {
  const sr = safeRect();
  return screenToFlowCoordinate({ x: (sr.x0 + sr.x1) / 2, y: (sr.y0 + sr.y1) / 2 });
}

// 粘贴 / 拖入的每张图先过自动切框：切出 ≥ 2 块就打开拆图浮层，否则照旧建一页。
interface SplitState { url: string; w: number; h: number; boxes: SheetBox[]; png: Uint8Array; bitmap: ImageBitmap; clean: ImageBitmap; spot: () => { x: number; y: number }; later: boolean; finish: (made?: boolean) => void }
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

/** 处理一张图；开了拆图浮层时，等用户处理完（确认 / 整张当一页 / 取消）才返回。返回「是否建了页面」（取消 = false）。 */
async function importImage(png: Uint8Array, spot: () => { x: number; y: number }, later = false): Promise<boolean> {
  let sheet: Awaited<ReturnType<typeof decodeSheet>> | null = null;
  try { sheet = await decodeSheet(png); } catch { sheet = null; }
  const res = sheet ? splitSheet(sheet) : null;
  const boxes = res?.boxes ?? [];
  if (!sheet || boxes.length < 2) { sheet?.bitmap.close(); return !!(await createPageFromImage(png, spot())); }
  // 页面之间的连线（箭头、虚线）擦掉并按周围补色，裁出来的页面图里不带线；整张存档仍用原图
  let clean = sheet.bitmap;
  if (res?.connectors) { try { clean = await bitmapFrom(inpaint(sheet, res.connectors, res.bg), sheet.width, sheet.height); } catch { clean = sheet.bitmap; } }
  const url = await toDataUrl(png);
  splitDone = new Promise<boolean>((resolve) => {
    split.value = { url, w: sheet!.width, h: sheet!.height, boxes, png, bitmap: sheet!.bitmap, clean, spot, later, finish: (made = false) => { sheet!.bitmap.close(); if (clean !== sheet!.bitmap) clean.close(); split.value = null; resolve(made); } };
  });
  return splitDone;
}
async function onSplitConfirm(boxes: SheetBox[], saveOverview: boolean) {
  const st = split.value;
  if (!st) return;
  let made = false;
  try {
    const parts = await Promise.all(boxes.map(async (b) => ({ kind: b.kind, x: b.x, y: b.y, w: b.w, h: b.h, attachTo: b.attachTo ?? null, png: await cropPng(st.clean, b) })));
    const c = centerPoint();
    const ids = await createPagesFromSheet({ overview: saveOverview ? st.png : null, parts, center: { x: c.x, y: c.y } });
    made = !!ids;
    if (ids) { await nextTick(); await new Promise((r) => setTimeout(r, 150)); void fit(); }
  } catch { flash('这张图裁不出来'); }
  st.finish(made);
}
async function onSplitWhole() {
  const st = split.value;
  if (!st) return;
  const id = await createPageFromImage(st.png, st.spot());
  st.finish(!!id);
}
/** 拆图浮层的文字识别兜底：裁出这块图交给主进程 Vision，返回识别出的行（不可用返回 null）。 */
async function recognizeBox(b: SheetBox) {
  const st = split.value;
  if (!st) return null;
  return window.sa.ocrLines(await cropPng(st.clean, b));
}
const onSplitCancel = () => {
  const st = split.value;
  if (!st) return;
  if (st.later) splitLater = true;
  st.finish();
};

const isPdfFile = (f: File) => f.type === 'application/pdf' || /\.pdf$/i.test(f.name);
const PDF_FAIL = 'PDF 读不出来（加密的 PDF 先解除密码）';
/** PDF 超过上限只渲染前面几页：告诉用户 */
function noteTruncated(r: { pages: Uint8Array[]; total: number }) {
  if (r.total > r.pages.length) flash(`PDF 共 ${r.total} 页，只导入前 ${r.pages.length} 页`);
}

/** 多页 PDF：弹窗选每页导入当前包 / 新建需求包 / 跳过 */
async function importPdfPages(r: { pages: Uint8Array[]; total: number }, spot: (n: number) => () => { x: number; y: number }) {
  const res = await openPdfImport({ pages: r.pages, total: r.total, currentName: store.spec.module?.name ?? '当前需求包', currentEmpty: screenIds.value.length === 0 });
  if (!res) return;
  let n = 0;
  let allMade = true;
  for (const i of res.current) { if (!(await importImage(r.pages[i], spot(n++)))) allMade = false; }
  if (res.action && allMade) {
    // 完成态里点了「打开第 1 个」/「回到开始页」：先存当前包再离开
    if (!(await saveBeforeLeave())) return;
    if (res.action === 'open-first' && res.created[0]) await openDir(res.created[0].dir);
    else goStart();
    return;
  }
  if (res.created.length) flash(`新建了 ${res.created.length} 个需求包：${res.created.map((c) => c.name).join('、')}。在开始页「最近打开」里打开，打开时切框`);
}

async function pasteImage() {
  const r = await window.sa.readClipboardPages();
  if (!r) { flash('剪贴板里没有图片或 PDF'); return; }
  if (!r.pages.length) { flash(PDF_FAIL); return; }
  if (r.pages.length > 1) { await importPdfPages(r, () => centerSpot); return; }
  noteTruncated(r);
  for (const png of r.pages) await importImage(png, centerSpot);
}
async function onDrop(e: DragEvent) {
  const files = [...(e.dataTransfer?.files ?? [])].filter((f) => f.type.startsWith('image/') || isPdfFile(f));
  if (!files.length) return;
  let i = 0;
  const spotAt = (n: number) => () => {
    const c = screenToFlowCoordinate({ x: e.clientX + n * 30, y: e.clientY + n * 30 });
    return freeSpot({ x: c.x - PAGE_W / 2, y: c.y - PAGE_H / 2 });
  };
  for (const f of files) {
    if (isPdfFile(f)) {
      // PDF：每页高清渲染成图（长边约 4800px），逐页走拆图
      const r = await window.sa.renderPdf(new Uint8Array(await f.arrayBuffer()));
      if (!r || !r.pages.length) { flash(PDF_FAIL); continue; }
      if (r.pages.length > 1) { await importPdfPages(r, (n) => spotAt(i + n)); i++; continue; }
      noteTruncated(r);
      for (const png of r.pages) await importImage(png, spotAt(i++));
      continue;
    }
    try {
      await importImage(await fileToPng(f), spotAt(i));
    } catch { flash('这张图读不出来'); }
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
  const m = /^link:(\d+)$/.exec(ui.selectedEdge ?? '');
  if (m) { deleteLink(Number(m[1])); return; }
  if (ui.selectedNode) deleteScreen(ui.selectedNode);
}
const ARROWS: Record<string, [number, number]> = { ArrowLeft: [-1, 0], ArrowRight: [1, 0], ArrowUp: [0, -1], ArrowDown: [0, 1] };
/** 方向键微调选中页面：1px，⇧ 10px；同一页连续按合并成一步撤销。 */
function nudge(dx: number, dy: number) {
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
  if (store.conflict || split.value || overviewOpen.value) return;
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
const onResize = () => { winW.value = window.innerWidth; winH.value = window.innerHeight; };
onMounted(() => {
  // 空包没有节点，onNodesInitialized 不会触发：直接算就绪
  if (!nodes.value.length) { inited = true; void nextTick(() => { window.__saReady = true; }); }
  window.addEventListener('keydown', onKey);
  window.addEventListener('resize', onResize);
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
  if (!items.length) return;
  await nextTick();
  await new Promise((r) => setTimeout(r, 200));
  splitLater = false;
  for (const it of items) {
    if (await importImage(it.png, centerSpot, true)) await window.sa.clearInboxItem(dir, it.file);
    if (splitLater) { splitLater = false; await leaveToStart(); return; }
  }
}
onBeforeUnmount(() => {
  window.removeEventListener('keydown', onKey);
  window.removeEventListener('resize', onResize);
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
    openDialog(which: 'apis' | 'flows') { store.ui.dialog = which; },
    failSave(msg: string) { store.saveError = msg; },
    hover(id: string | null) { store.ui.hoverEdge = id; },
    copyKickoff,
    text() { return store.specText; },
    async undoAll() { let n = 0; while (await undo()) n++; return n; },
    rename(a: string, b: string) { return renameScreen(a, b); },
    deleteScreen(id: string) { deleteScreen(id, true); },
    focusFinding(rule: string) {
      const f = (store.checks?.design ?? []).find((x) => x.level === 'error' && x.id === rule);
      if (f) focusFinding(f);
      return !!f;
    },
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
async function refreshTrunkFlag() {
  const home = await window.sa.homeDir();
  outsideTrunk.value = !inTrunkSpecs(props.pkg.dir, store.spec.module?.repo ?? '', home);
}
void refreshTrunkFlag();
watch(() => store.spec.module?.repo, () => { void refreshTrunkFlag(); });

const pathLabel = computed(() => props.pkg.dir.split('/').slice(-2).join('/'));
const pageCount = computed(() => (Array.isArray(store.spec.screens) ? store.spec.screens.length : 0));
const reveal = () => window.sa.revealInFinder(props.pkg.specPath);
async function doSave() { if (await save()) flash('已保存'); }
</script>

<template>
  <div class="canvas-root" @pointerdown.capture="onPointerDown" @dragover.prevent @drop.prevent="onDrop">
    <VueFlow
      v-model:nodes="nodes"
      v-model:edges="edges"
      :min-zoom="0.35"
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
      <Background :gap="24" :size="1" pattern-color="#D6D6CF" />
      <template #node-page="p"><PageNode :data="p.data" :selected="p.selected" /></template>
      <template #node-entry="p"><EntryNode :data="p.data" /></template>
      <template #node-flow="p"><FlowNode :data="p.data" /></template>
      <template #edge-link="p"><LinkEdge v-bind="p" /></template>
    </VueFlow>

    <svg v-if="conn" class="conn-line" aria-hidden="true">
      <path :d="`M${conn.x0},${conn.y0} C${conn.x0 + 60},${conn.y0} ${conn.x - 60},${conn.y} ${conn.x},${conn.y}`" />
      <circle :cx="conn.x" :cy="conn.y" r="4" />
    </svg>

    <TopIslands
      :name="store.spec.module?.name ?? '需求包'"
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
      @toggle-panel="store.ui.todoOpen = !store.ui.todoOpen"
      @save="doSave"
      @recheck="recheck"
      @reveal="reveal"
      @kickoff="copyKickoff"
      @open-apis="store.ui.dialog = 'apis'"
      @open-flows="store.ui.dialog = 'flows'"
      @home="leaveToStart"
    />
    <Transition name="todo">
      <TodoPanel v-if="store.ui.todoOpen" :compact="compact" @close="store.ui.todoOpen = false" />
    </Transition>
    <Transition name="sheet">
      <PageSheet v-if="store.ui.sheetId && !store.ui.dialog" :key="store.ui.sheetId" :class="{ compact }" />
    </Transition>
    <Transition name="lp">
      <LinkPopover v-if="store.ui.popover && !store.ui.dialog" :key="store.ui.popover.kind === 'edit' ? `e${store.ui.popover.index}` : 'new'" />
    </Transition>
    <Transition name="banner">
      <div v-if="store.saveError" class="banner" role="alert">
        <Icon name="circle-alert" />
        <span class="msg"><b>保存失败：</b>{{ store.saveError }}。当前修改仍保留在内存里。</span>
        <button class="btn sm" @click="doSave"><Icon name="refresh-cw" />重试保存</button>
        <button class="btn sm" @click="saveCopyAs"><Icon name="copy" />另存副本…</button>
        <button class="btn sm" aria-label="关闭" @click="store.saveError = null"><Icon name="x" /></button>
      </div>
    </Transition>
    <div v-if="!pageCount" class="empty-hint"><Icon name="image" /><b>⌘V 粘贴草稿图，或把图片拖进来</b><span>每张图建一个页面，之后选接口、连线</span></div>
    <DockBar
      v-model:tool="tool" :zoom="viewport.zoom" :can-undo="store.undoN > 0" :can-redo="store.redoN > 0" :shift="sheetShift"
      @zoom-in="zoomIn()" @zoom-out="zoomOut()" @fit="fit" @undo="undo()" @redo="redo()"
      :has-overview="overviews.length > 0" @overview="overviewOpen = true"
    />
    <Transition name="bigwin">
      <DialogApis v-if="store.ui.dialog === 'apis'" />
      <DialogFlows v-else-if="store.ui.dialog === 'flows'" />
    </Transition>
    <SplitOverlay
      v-if="split" ref="splitView" :src="split.url" :width="split.w" :height="split.h" :boxes="split.boxes" :recognize="recognizeBox" :cancel-label="split.later ? '稍后再拆' : undefined"
      @confirm="onSplitConfirm" @whole="onSplitWhole" @cancel="onSplitCancel"
    />
    <ImageViewer v-if="overviewOpen && overviewSrcs.length" :srcs="overviewSrcs" title="总览图" @close="overviewOpen = false" />
    <ConfirmModal />
    <ConflictModal />
    <div v-if="store.toast" class="toast">{{ store.toast }}</div>
  </div>
</template>
