import { computed, reactive } from 'vue';
import { parse } from 'yaml';
import { newScreen } from '../../../../spec-core/src/defaults';
import type { SpecPatch } from '../../main/saveSpec';
import type { MenuAction } from '../../shared/api';
import { saveSpecWithData } from '../../main/saveSpec';
import type { ApiDoc, ApiDocChange, CanvasFile, Finding, GateChecks, Link, PackageData, ParseErrorInfo, Screen, Spec, TestsResult } from '../../shared/api';
import { decideExternal } from './lib/externalChange';
import { t } from './lib/i18n';
import { noteIdOfFinding, parseS04, whenFor } from './lib/findings';
import { addNotesPatches, entriesFromImage, notesOf, renameNoteMarkPatches, unrecognizedAttachments } from './lib/notes';
import type { Note } from './lib/notes';
import { inTrunkSpecs, kickoffCommand, portableKickoffCommand, tildePath } from './lib/kickoff';
import { GRID, alignRows, alignSnap } from './lib/align';
import { cardHeight, setDraftAspect } from './lib/draftSize';
import { PAGE_H, PAGE_W, pageHeights } from './lib/graph';
import { History } from './lib/history';
import { applyOcrTitle } from './lib/ocrTitle';
import type { FileMove, Positions, Snap } from './lib/history';
import { summarizeReadiness } from './lib/readiness';
import { gridOf, readingOrder } from './lib/splitSheet';
import {
  ID_RE, blankScreen, isPlaceholderId, pageIdFromClass, addAttachmentPatches, addLinkPatches, addOverviewPatches, removeAttachmentPatches, addScreenPatches, appendTo, confirmAllPatches, delPath, removeIndices, removeLinkPatches, removeScreenInfo, removeScreenPatches,
  renameScreenPatches, replaceLinkPatches, clearVariantPatches, isVariant, removalGroup, setVariantPatches, variantIdFor, variantIdsOf, screenDel, screenIndex, screenSet, setPath, uniqueId,
} from './lib/specEdit';
import { badFileName, baseName } from '../../shared/paths';
import type { YamlPath } from '../../main/saveSpec';

type View = 'start' | 'canvas' | 'error';

export interface Pt { x: number; y: number }
/** 连线气泡：编辑已有连线，或新建（草稿在气泡里改完点「添加」才写进 spec） */
export type Popover =
  | { kind: 'edit'; index: number }
  | { kind: 'new'; draft: Link; fromPort?: string };
export type SheetSection = 'basic' | 'api' | 'out' | 'more';

interface UIState {
  sheetId: string | null;
  sheetSection: SheetSection | null;
  /** 要聚焦的字段（如 api-pick、ignore:0:BF39），配合 focusTick 触发 */
  sheetFocus: string | null;
  focusTick: number;
  popover: Popover | null;
  todoOpen: boolean;
  renamingId: string | null;
  hoverNode: string | null;
  hoverEdge: string | null;
  selectedEdge: string | null;
  selectedNode: string | null;
  confirm: { title: string; lines: string[]; okText: string; danger?: boolean; run: () => unknown } | null;
  /** 居中大浮窗（更多菜单里的两个窗口）；打开时右侧浮卡和连线气泡暂隐，关闭后恢复 */
  dialog: 'apis' | 'flows' | 'notes' | null;
  /** 说明窗打开后要定位的条目 id（配合 focusTick） */
  noteFocus: string | null;
  /** 开工指令按钮的「已复制」状态（2 秒） */
  kickoffCopied: boolean;
  /** 换接口文档的变化清单确认窗（replace = 选了新文件、确认后才替换；confirm = 原地改了、确认这一版） */
  apiDocDiff: { mode: 'replace' | 'confirm'; newSource: string; oldSource: string; baseline: 'lock' | 'current' | 'none'; changes: ApiDocChange[] } | null;
  /** 画布平移请求：由 CanvasView 执行 */
  reveal: { ids: string[]; tick: number; withPopover: boolean } | null;
}

interface State {
  view: View;
  pkg: PackageData | null;
  error: ParseErrorInfo | null;
  specText: string;
  spec: Spec;
  rev: number;
  positions: CanvasFile['nodes'];
  viewport: CanvasFile['viewport'] | undefined;
  checks: GateChecks | null;
  draftMissing: string[];
  apiDoc: ApiDoc | null;
  apiDocState: 'none' | 'missing' | 'ok';
  apiDocPath: string;
  tests: TestsResult;
  /** 磁盘上 spec.yaml 最后一次读到 / 写出的内容（外部修改的比对基准） */
  diskText: string;
  /** 有未保存改动时 spec.yaml 被外部改了：等用户选重新载入还是保留 */
  conflict: { text: string } | null;
  kindDefault: string[];
  dirty: boolean;
  saving: boolean;
  saveError: string | null;
  openError: string | null;
  toast: string | null;
  seq: number;
  undoN: number;
  redoN: number;
  /** 本会话内「图中识别」的导航标题（不写进 spec）：title = 写入过的识别值，suggest = 与现值不同的识别结果 */
  ocr: Record<string, { title?: string; suggest?: string }>;
  ui: UIState;
}

const blankUi = (): UIState => ({
  sheetId: null, sheetSection: null, sheetFocus: null, focusTick: 0, popover: null, todoOpen: false, renamingId: null,
  hoverNode: null, hoverEdge: null, selectedEdge: null, selectedNode: null, confirm: null, apiDocDiff: null, reveal: null, dialog: null, noteFocus: null, kickoffCopied: false,
});

export const store = reactive<State>({
  view: 'start',
  pkg: null,
  error: null,
  specText: '',
  spec: { version: 1, module: { name: '', repo: '', dir: '', prefix: '' }, screens: [] },
  rev: 0,
  positions: {},
  viewport: undefined,
  checks: null,
  draftMissing: [],
  apiDoc: null,
  apiDocState: 'none',
  apiDocPath: '',
  tests: { state: 'none', items: [] },
  diskText: '',
  conflict: null,
  kindDefault: [],
  dirty: false,
  saving: false,
  saveError: null,
  openError: null,
  toast: null,
  seq: 0,
  undoN: 0,
  redoN: 0,
  ocr: {},
  ui: blankUi(),
});

export const params = new URLSearchParams(location.search);
export const isShot = params.get('shot') === '1';

/** 画布组件登记进来的动作（菜单 ⌘V 要用到视口位置） */
export const canvasBus: { pasteImage?: () => Promise<void>; run?: (a: MenuAction) => void } = {};

const history = new History(100);
const syncHistoryCounts = () => { store.undoN = history.undoStack.length; store.redoN = history.redoStack.length; };

export const screens = computed<Screen[]>(() => (Array.isArray(store.spec.screens) ? store.spec.screens.filter((s) => s && typeof s.id === 'string') : []));
export const screenIds = computed(() => screens.value.map((s) => s.id));
export const links = computed<Link[]>(() => (Array.isArray(store.spec.links) ? store.spec.links : []));
export const readiness = computed(() => (store.checks ? summarizeReadiness(store.checks, screenIds.value) : null));

const asSpec = (js: unknown) => (typeof js === 'object' && js !== null ? js : {}) as Spec;

function parseSpec(text: string): Spec {
  try {
    return asSpec(parse(text));
  } catch {
    return store.spec;
  }
}

/** data = saveSpec 写回时已经解析好的对象（有就不再解析一遍） */
function applyText(text: string, data?: unknown) {
  store.specText = text;
  store.spec = data === undefined ? parseSpec(text) : asSpec(data);
  store.rev++;
}

export async function openDir(dir: string): Promise<boolean> {
  store.openError = null;
  const r = await window.sa.openPackage(dir);
  if (r.ok) {
    store.pkg = r.data;
    store.error = null;
    store.specText = r.data.specText;
    store.diskText = r.data.specText;
    store.conflict = null;
    store.spec = r.data.spec;
    store.rev++;
    store.positions = { ...r.data.canvas.nodes };
    store.viewport = r.data.canvas.viewport;
    store.checks = r.data.checks;
    store.draftMissing = [...r.data.draftMissing];
    store.kindDefault = [];
    store.dirty = false;
    store.saveError = null;
    store.ui = blankUi();
    store.ocr = {};
    history.clear();
    syncHistoryCounts();
    store.view = 'canvas';
    store.seq++;
    void loadApiDoc();
    void loadTests();
    return true;
  }
  if (r.error.line === undefined && r.error.context.length === 0) {
    // 没有 spec.yaml：留在启动页提示，不进错误页
    store.openError = t('{a}：{b}', { a: r.error.dir, b: r.error.reason });
    return false;
  }
  store.pkg = null;
  store.error = r.error;
  store.view = 'error';
  return false;
}

/** 离开当前需求包前：有改动先保存；保存失败返回 false（留在原地，错误已显示）。 */
export async function saveBeforeLeave(): Promise<boolean> {
  if (store.view !== 'canvas' || !store.pkg || !store.dirty || store.pkg.readOnly) return true;
  return save();
}

/** 回开始页（打开其他需求包 / 新建）：有改动先保存 */
export async function leaveToStart(): Promise<void> {
  if (await saveBeforeLeave()) goStart();
}

export function goStart() {
  store.view = 'start';
  store.pkg = null;
  store.error = null;
  store.dirty = false;
  store.saveError = null;
}

/** 接口文档（module.sources.api_doc）读进来：接口选择、分支端口、取值网格都用它。 */
export async function loadApiDoc(): Promise<void> {
  const pkg = store.pkg;
  if (!pkg) return;
  const m = store.spec.module;
  const r = await window.sa.loadApiDoc(pkg.dir, m?.repo ?? '', m?.sources?.api_doc ?? '');
  store.apiDoc = r.doc;
  store.apiDocState = r.state;
  store.apiDocPath = r.path ?? '';
  store.rev++;
}

const API_DOC_PATH = ['module', 'sources', 'api_doc'];

/** 「更换 / 选择接口文档」：选文件 → 先对比 → 没变化直接换，有变化弹确认窗。 */
export async function chooseApiDoc(): Promise<void> {
  const p = await window.sa.chooseFile(t('选择接口文档（.md）'), ['md', 'markdown', 'txt']);
  if (!p) return;
  const home = await window.sa.homeDir();
  await proposeApiDoc(tildePath(p, home), 'replace');
}

/** replace：newSource 是刚选的新文件；confirm：newSource 就是当前 api_doc（原地改了内容，查看变化并确认）。 */
export async function proposeApiDoc(newSource: string, mode: 'replace' | 'confirm'): Promise<void> {
  const pkg = store.pkg;
  if (!pkg) return;
  const repo = store.spec.module?.repo ?? '';
  const d = await window.sa.apiDocDiff(pkg.dir, repo, store.specText, newSource);
  if (d.state === 'missing') { flash(t('这个文件读不到：{name}', { name: baseName(newSource) })); return; }
  const oldSource = d.oldSource ?? '';
  if (mode === 'replace' && (d.baseline === 'none' || !d.changes.length)) {
    await applyApiDoc('replace', newSource);
    flash(t('已换成 {name}，没有影响本包的接口变化', { name: baseName(newSource) }));
    return;
  }
  store.ui.apiDocDiff = { mode, newSource, oldSource, baseline: d.baseline, changes: d.changes };
}

/** 确认换版：replace 先把路径写进 spec，再读文档、记下这一版、重新检查。锁在确认时立即写（不等保存），所以换版后即使不保存，下次对比的基线也是这一版。 */
export async function applyApiDoc(mode: 'replace' | 'confirm', newSource: string): Promise<void> {
  const pkg = store.pkg;
  if (!pkg) return;
  if (mode === 'replace') editPath(t('换接口文档'), API_DOC_PATH, newSource);
  await loadApiDoc();
  await window.sa.apiDocAccept(pkg.dir, store.spec.module?.repo ?? '', newSource);
  await recheck();
}

/** 检查结果里是否有「接口文档已换版」（S20）：原地改了内容、还没确认。 */
export const apiDocStale = computed(() => !!store.checks && store.checks.design.some((f) => f.id === 'S20'));

// ---------- 编辑：补丁 → 新文本 → 历史 → 防抖检查 ----------

/** 测试清单（module.sources.tests）读进来：「接口与清单」窗口的挂载确认用它。 */
export async function loadTests(): Promise<void> {
  const pkg = store.pkg;
  if (!pkg) return;
  const m = store.spec.module;
  const r = await window.sa.loadTests(pkg.dir, m?.repo ?? '', m?.sources?.tests ?? '', [...(m?.sources?.tests_sections ?? [])].map(String));
  store.tests = r;
}

const snap = (): Snap => ({ text: store.specText, positions: { ...store.positions } });

export interface CommitOpts { coalesce?: string; files?: FileMove[]; positions?: Positions }

/** 把一组补丁写进内存里的 spec，记一步历史并标记未保存。写不进去（如结构不对）返回 false。 */
export function commit(label: string, patches: SpecPatch[], opts: CommitOpts = {}): boolean {
  if (!patches.length && !opts.positions && !opts.files) return false;
  const before = snap();
  let next: ReturnType<typeof saveSpecWithData>;
  // 写出的文本解析不了、或和预期不一致时 saveSpec 会抛错：不改内存、不进历史
  try {
    next = saveSpecWithData(store.specText, patches);
  } catch (e) {
    flash(t('这处修改写不进 spec：{reason}', { reason: (e as Error).message }));
    return false;
  }
  if (opts.positions) store.positions = { ...store.positions, ...opts.positions };
  if (next.text !== store.specText) applyText(next.text, next.data);
  else if (!opts.positions && !opts.files) return false;
  history.push({ label, before, after: snap(), key: opts.coalesce, files: opts.files, t: Date.now() });
  syncHistoryCounts();
  store.dirty = true;
  scheduleCheck();
  return true;
}

let checkTimer: ReturnType<typeof setTimeout> | undefined;
let checkSeq = 0;
let pendingCheck: Promise<void> | null = null;
let resolvePending: (() => void) | null = null;

export function scheduleCheck(delay = 400) {
  clearTimeout(checkTimer);
  if (!pendingCheck) pendingCheck = new Promise((r) => { resolvePending = r; });
  checkTimer = setTimeout(() => { void runCheck(); }, delay);
}

async function runCheck() {
  const pkg = store.pkg;
  const my = ++checkSeq;
  const done = () => { if (my === checkSeq) { resolvePending?.(); pendingCheck = null; resolvePending = null; } };
  if (!pkg) return done();
  try {
    const r = await window.sa.checkText(pkg.dir, store.specText);
    if (my !== checkSeq || !r) return done();
    store.checks = r.checks;
    store.draftMissing = r.draftMissing;
  } finally { done(); }
}

/** 等待进行中的防抖检查结束（截图 / 测试用）。 */
export async function flushChecks(): Promise<void> {
  if (!pendingCheck) return;
  clearTimeout(checkTimer);
  void runCheck();
  await pendingCheck;
}

async function moveFiles(files: FileMove[] | undefined, reverse: boolean) {
  const pkg = store.pkg;
  if (!pkg || !files) return;
  const list = reverse ? [...files].reverse().map((f) => ({ from: f.to, to: f.from })) : files;
  for (const f of list) await window.sa.renameDraft(pkg.dir, f.from, f.to);
}

function restore(s: Snap) {
  store.positions = { ...s.positions };
  if (s.text !== store.specText) applyText(s.text);
  else store.rev++;
  const ui = store.ui;
  if (ui.sheetId && !screenIds.value.includes(ui.sheetId)) ui.sheetId = null;
  if (ui.popover?.kind === 'edit' && ui.popover.index >= links.value.length) ui.popover = null;
  store.dirty = true;
  scheduleCheck();
}

export async function undo(): Promise<boolean> {
  const e = history.takeUndo();
  syncHistoryCounts();
  if (!e) return false;
  await moveFiles(e.files, true);
  restore(e.before);
  flash(t('已撤销：{label}', { label: e.label }));
  return true;
}

export async function redo(): Promise<boolean> {
  const e = history.takeRedo();
  syncHistoryCounts();
  if (!e) return false;
  await moveFiles(e.files, false);
  restore(e.after);
  flash(t('已重做：{label}', { label: e.label }));
  return true;
}

export function markMoved(id: string, x: number, y: number, coalesce?: string) {
  const p = store.positions[id];
  if (p && p.x === x && p.y === y) return;
  const before = snap();
  store.positions[id] = { x, y };
  history.push({ label: t('移动 {id}', { id }), before, after: snap(), key: coalesce, t: Date.now() });
  syncHistoryCounts();
  store.dirty = true;
}

/** 画布位置 + 视口，去掉响应式代理后才能跨进程传。 */
function plainCanvas(): CanvasFile {
  return JSON.parse(JSON.stringify({ nodes: store.positions, ...(store.viewport ? { viewport: store.viewport } : {}) })) as CanvasFile;
}

export async function save(): Promise<boolean> {
  const pkg = store.pkg;
  if (!pkg || pkg.readOnly || store.saving) return false;
  store.saving = true;
  try {
    const canvas = plainCanvas();
    const text = store.specText;
    const prevDisk = store.diskText;
    store.diskText = text; // 写盘会触发文件监听：先登记，比对时才认得出是自己写的
    const r = await window.sa.save(pkg.dir, canvas, text);
    if (r.ok) {
      store.checks = r.checks;
      store.dirty = text !== store.specText;
      store.saveError = null;
      store.conflict = null;
      return true;
    }
    store.diskText = prevDisk;
    store.saveError = t('无法写入 {path}：{reason}', { path: r.code ? t('{a}（{b}）', { a: pkg.dir, b: r.code }) : pkg.dir, reason: r.message });
    return false;
  } finally {
    store.saving = false;
  }
}

/** 保存失败后的出路：选一个空文件夹，把整个包连同内存里的修改存过去，并改到副本上继续。 */
export async function saveCopyAs(): Promise<boolean> {
  const pkg = store.pkg;
  if (!pkg) return false;
  const dest = await window.sa.chooseDirectory(t('选择另存副本的文件夹（建议新建一个空文件夹）'));
  if (!dest) return false;
  const canvas = plainCanvas();
  const r = await window.sa.saveCopy(pkg.dir, dest, canvas, store.specText);
  if (!r.ok) { flash(t('另存副本失败：{reason}', { reason: r.message })); return false; }
  store.dirty = false;
  await openDir(r.dir);
  flash(t('已另存副本，现在编辑的是 {path}', { path: r.dir }));
  return true;
}

export async function recheck() {
  const pkg = store.pkg;
  if (!pkg) return;
  await flushChecks();
  const r = await window.sa.checkText(pkg.dir, store.specText);
  if (r) {
    store.checks = r.checks;
    store.draftMissing = r.draftMissing;
    flash(t('已重新检查'));
  }
}

let toastTimer: ReturnType<typeof setTimeout> | undefined;
export function flash(msg: string) {
  store.toast = msg;
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => { store.toast = null; }, 2600);
}

export const windowTitle = computed(() => (store.pkg ? `${store.pkg.spec.module?.name ?? t('需求包')} — Sketch Canvas` : 'Sketch Canvas'));

// ---------- spec.yaml 被外部修改 ----------

/** 磁盘上的 spec.yaml 变了：自己保存的忽略；没有未保存改动直接重载；有就问。 */
export async function onSpecChanged(disk: string | null) {
  if (store.view === 'error' && store.error && disk !== null) {
    // 解析错误页：外面改好保存后自动重新载入
    if (await openDir(store.error.dir)) flash(t('spec.yaml 已改好，重新载入了'));
    return;
  }
  if (store.view !== 'canvas' || !store.pkg) return;
  const act = decideExternal({ disk, known: store.diskText, current: store.specText, dirty: store.dirty });
  if (act === 'ignore') {
    if (disk !== null && disk === store.specText) store.diskText = disk;
    return;
  }
  if (act === 'reload') { await reloadFromDisk(); flash(t('spec.yaml 被外部修改，已重新载入')); return; }
  store.conflict = { text: disk ?? '' };
}

/** 丢掉内存里的版本，按磁盘上的 spec.yaml 重新载入（画布位置、视口保留，撤销历史清空）。 */
export async function reloadFromDisk(): Promise<void> {
  const pkg = store.pkg;
  if (!pkg) return;
  await window.sa.discardUnsaved(pkg.dir);
  const r = await window.sa.openPackage(pkg.dir);
  store.conflict = null;
  if (!r.ok) {
    store.pkg = null;
    store.error = r.error;
    store.view = 'error';
    return;
  }
  store.pkg = r.data;
  store.specText = r.data.specText;
  store.diskText = r.data.specText;
  store.spec = r.data.spec;
  store.checks = r.data.checks;
  store.draftMissing = [...r.data.draftMissing];
  store.dirty = false;
  history.clear();
  syncHistoryCounts();
  const ui = store.ui;
  if (ui.sheetId && !screenIds.value.includes(ui.sheetId)) ui.sheetId = null;
  if (ui.selectedNode && !screenIds.value.includes(ui.selectedNode)) ui.selectedNode = null;
  ui.popover = null;
  ui.selectedEdge = null;
  store.rev++;
  void loadApiDoc();
  void loadTests();
}

/** 保留内存里的改动：把磁盘版本当作已知，之后保存就会覆盖它。 */
export function keepMine() {
  if (store.conflict) store.diskText = store.conflict.text;
  store.conflict = null;
  store.dirty = true;
}

// ---------- 开工指令 ----------

export const designErrorCount = computed(() => (store.checks?.design ?? []).filter((f) => f.level === 'error').length);

export async function kickoffInfo(): Promise<{ text: string; inTrunk: boolean; portable: boolean } | { error: string } | null> {
  const pkg = store.pkg;
  if (!pkg) return null;
  const m = store.spec.module;
  const home = await window.sa.homeDir();
  const prep = await window.sa.prepareKickoff(pkg.dir);
  if (!prep.ok) return { error: prep.message };
  const name = m?.name ?? '';
  const text = prep.skillPath ? kickoffCommand(name, pkg.dir, prep.skillPath) : portableKickoffCommand(name, pkg.dir);
  return { text, inTrunk: inTrunkSpecs(pkg.dir, m?.repo ?? '', home), portable: !prep.skillPath };
}

let kickoffTimer: ReturnType<typeof setTimeout> | undefined;
/** 先保存再复制：设计门有 error、保存失败都不复制。返回是否已复制。 */
export async function copyKickoff(): Promise<boolean> {
  const pkg = store.pkg;
  if (!pkg) return false;
  if (designErrorCount.value > 0) { flash(t('设计门还差 {n} 项，清零后才能复制开工指令', { n: designErrorCount.value })); return false; }
  if (store.dirty && !(await save())) { flash(t('保存失败，没有复制开工指令（保存修好后再试）')); return false; }
  const info = await kickoffInfo();
  if (info && 'error' in info) { flash(t('开工文件写不进需求包，没有复制：{reason}', { reason: info.error })); return false; }
  if (!info || !(await window.sa.writeClipboard(info.text))) { flash(t('写剪贴板失败，没有复制')); return false; }
  store.ui.kickoffCopied = true;
  clearTimeout(kickoffTimer);
  kickoffTimer = setTimeout(() => { store.ui.kickoffCopied = false; }, 2000);
  flash(info.portable ? t('已复制开工指令：粘贴给能读写工程文件的 AI') : t('已复制开工指令：直接粘贴到 trunk 的 AI 会话'));
  return true;
}

// ---------- 页面 ----------

export const screenById = (id: string | null) => (id ? screens.value.find((s) => s.id === id) : undefined);

const draftRelOf = (id: string) => `drafts/${id}.png`;

/** 图片字节存成 drafts/<id>.png 并在 at 处建页面卡；id 先给 Page1、Page2…，建完进入改名状态。 */
export async function createPageFromImage(png: Uint8Array, at: Pt): Promise<string | null> {
  const pkg = store.pkg;
  if (!pkg) return null;
  const id = uniqueId(screenIds.value, 'Page');
  const rel = draftRelOf(id);
  if (!(await window.sa.writeDraft(pkg.dir, rel, png))) {
    flash(t('草稿图写不进 drafts/，没有新建页面'));
    return null;
  }
  const s = newScreen({ id, kind: 'swiftui', draft: rel });
  delete (s as { title?: string }).title; // 导航标题缺省 = 模块名
  const ok = commit(t('新建页面 {id}', { id }), addScreenPatches(store.spec, s), { positions: { [id]: { x: Math.round(at.x), y: Math.round(at.y) } } });
  if (!ok) return null;
  store.kindDefault = [...store.kindDefault, id];
  store.draftMissing = store.draftMissing.filter((x) => x !== id);
  store.ui.selectedNode = id;
  store.ui.renamingId = id;
  store.ui.sheetId = null;
  store.ui.popover = null;
  void autoTitle(id, rel);
  return id;
}

/** 手动新建空白页（不导入图片）：无 draft 字段，建完进入改名；一步撤销。 */
export function createBlankPage(at: Pt): string | null {
  if (!store.pkg) return null;
  const id = uniqueId(screenIds.value, 'Page');
  const ok = commit(t('新建页面 {id}', { id }), addScreenPatches(store.spec, blankScreen(id)), { positions: { [id]: { x: Math.round(at.x), y: Math.round(at.y) } } });
  if (!ok) return null;
  store.kindDefault = [...store.kindDefault, id];
  store.ui.selectedNode = id;
  store.ui.renamingId = id;
  store.ui.sheetId = null;
  store.ui.popover = null;
  return id;
}

/** 「本页无草稿图」开关：开 = draft: none（note 必填由设计门检查）；关 = 去掉 draft 字段，回到缺图状态。 */
export function setDraftNone(id: string, on: boolean): boolean {
  const patches = on ? screenSet(store.spec, id, ['draft'], 'none') : screenDel(store.spec, id, ['draft']);
  return commit(on ? t('{id} 标记无草稿图', { id }) : t('{id} 取消无草稿图', { id }), patches);
}

const pad2 = (n: number) => String(n).padStart(2, '0');
/** 本地时间 yyyyMMdd-HHmmss：一次拆图 / 一次粘贴附图共用一个，用来给图片文件命名。 */
export function timeStamp(d = new Date()): string {
  return `${d.getFullYear()}${pad2(d.getMonth() + 1)}${pad2(d.getDate())}-${pad2(d.getHours())}${pad2(d.getMinutes())}${pad2(d.getSeconds())}`;
}

export interface SheetPart {
  kind: 'page' | 'note'; x: number; y: number; w: number; h: number; attachTo: number | null; png: Uint8Array;
  /** 说明框的识别（浮层里可能已经识别过）；不给就现识别 */
  lines?: () => ReturnType<typeof window.sa.ocrLines>;
}
export interface SheetInput {
  /** 原图字节；null = 不存总览图 */
  overview: Uint8Array | null;
  parts: SheetPart[];
  /** 画布空时，新页面的网格以它为中心（画布坐标） */
  center: Pt;
}

/**
 * 拆图确认：每个页面框存成草稿图建一页，说明框存成附图挂到所挂页面的 attachments，原图（可选）存成总览图。
 * 文件先全部写完再 commit（一步撤销）；任何一个文件写失败就不 commit。返回新页面 id（按阅读顺序），失败 null。
 */
export async function createPagesFromSheet(input: SheetInput): Promise<string[] | null> {
  const pkg = store.pkg;
  if (!pkg) return null;
  const order = readingOrder(input.parts);
  const parts = order.map((i) => input.parts[i]);
  const remap = new Map(order.map((oldIdx, newIdx) => [oldIdx, newIdx]));
  const pageIdx = parts.flatMap((p, i) => (p.kind === 'page' ? [i] : []));
  if (!pageIdx.length) { flash(t('没有页面框，没有新建')); return null; }

  const stamp = timeStamp();
  const used = [...screenIds.value];
  const ids = new Map<number, string>();
  for (const i of pageIdx) { const id = uniqueId(used, 'Page'); used.push(id); ids.set(i, id); }

  const attach = new Map<string, string[]>();
  let noteN = 0;
  const noteParts: { rel: string; png: Uint8Array; pid?: string; lines?: SheetPart['lines'] }[] = [];
  const writes: { rel: string; png: Uint8Array }[] = [];
  for (const i of pageIdx) writes.push({ rel: draftRelOf(ids.get(i)!), png: parts[i].png });
  parts.forEach((p, i) => {
    if (p.kind !== 'note') return;
    const to = p.attachTo === null ? undefined : remap.get(p.attachTo);
    const pid = to === undefined ? undefined : ids.get(to);
    const rel = `drafts/notes/${stamp}-${++noteN}.png`;
    writes.push({ rel, png: p.png });
    noteParts.push({ rel, png: p.png, pid, lines: p.lines });
    if (pid) attach.set(pid, [...(attach.get(pid) ?? []), rel]);
  });
  const overviewRel = input.overview ? `drafts/overview/${stamp}.png` : null;
  if (overviewRel && input.overview) writes.push({ rel: overviewRel, png: input.overview });
  // 写图和说明识别同时进行（识别的并发上限在 lines() 里）。图要全部写完（主进程都登记上了）才往下走
  const writing = Promise.allSettled(writes.map((w) => window.sa.writeDraft(pkg.dir, w.rel, w.png)));
  const reading = Promise.all(noteParts.map(async (np) => {
    try { return await (np.lines ? np.lines() : window.sa.ocrLines(np.png)); } catch { return null; }
  }));
  const written = await writing;
  for (const [i, r] of written.entries()) {
    if (r.status === 'rejected') throw r.reason;
    if (!r.value) { flash(t('图片写不进 {path}，没有新建页面', { path: writes[i].rel })); return null; }
  }

  // 说明图识别成文字条目（识别是异步的：先识别完再 commit）；没挂页面的也进 module.notes，由检查（S21）提醒
  const texts = await reading;
  const taken = notesOf(store.spec).map((n) => n.id);
  const noteEntries: Note[] = [];
  let ocrFailed = false;
  noteParts.forEach((np, k) => {
    const lines = texts[k];
    if (!lines) ocrFailed = true;
    const es = entriesFromImage(np.rel, lines, np.pid ? [np.pid] : [], taken);
    for (const e of es) { taken.push(e.id); noteEntries.push(e); }
  });

  // 摆放：中心 y 聚成行、中心 x 聚成列（说明框也参与，上排子页才留在原来那一列）；只留有页面的行 / 列
  const g = gridOf(parts);
  const rankOf = (vals: number[]) => new Map([...new Set(vals)].sort((a, b) => a - b).map((v, k) => [v, k]));
  const rowRank = rankOf(pageIdx.map((i) => g[i].row));
  const colRank = rankOf(pageIdx.map((i) => g[i].col));
  const GAP_X = 160;
  const GAP_Y = 120;
  // 新页面卡高按各自截图的宽高比；已有页面用缓存里的真实卡高
  const newH = new Map(pageIdx.map((i) => [ids.get(i)!, cardHeight(parts[i].w > 0 && parts[i].h > 0 ? parts[i].h / parts[i].w : undefined)]));
  for (const i of pageIdx) if (parts[i].w > 0 && parts[i].h > 0) setDraftAspect(draftRelOf(ids.get(i)!), parts[i].w, parts[i].h);
  const oldH = pageHeights(store.spec);
  const existing = screenIds.value.flatMap((id) => (store.positions[id] ? [{ ...store.positions[id], h: oldH.get(id) ?? PAGE_H }] : []));
  // 每一行的行高 = 该行最高的卡；rowTop[r] = 第 r 行相对起点的纵向偏移
  const rowH: number[] = Array(rowRank.size).fill(0);
  for (const i of pageIdx) { const r = rowRank.get(g[i].row)!; rowH[r] = Math.max(rowH[r], newH.get(ids.get(i)!)!); }
  const rowTop = rowH.map((_, r) => rowH.slice(0, r).reduce((a, h) => a + h + GAP_Y, 0));
  const totalH = rowH.reduce((a, h) => a + h, 0) + (rowH.length - 1) * GAP_Y;
  const nCols = colRank.size;
  const anchor = existing.length
    ? { x: Math.max(...existing.map((p) => p.x)) + PAGE_W + GAP_X, y: Math.min(...existing.map((p) => p.y)) }
    : { x: input.center.x - (nCols * PAGE_W + (nCols - 1) * GAP_X) / 2, y: input.center.y - totalH / 2 };
  const positions: Record<string, Pt> = {};
  const newIds: string[] = [];
  const patches: SpecPatch[] = [];
  const cur = store.spec.screens;
  const base = Array.isArray(cur) ? cur.length : 0;
  if (!Array.isArray(cur)) patches.push({ path: ['screens'], value: [] });
  pageIdx.forEach((i, k) => {
    const id = ids.get(i)!;
    const s = newScreen({ id, kind: 'swiftui', draft: draftRelOf(id) });
    delete (s as { title?: string }).title;
    const att = attach.get(id);
    if (att) (s as { attachments?: string[] }).attachments = att;
    patches.push({ path: ['screens', base + k], value: s });
    positions[id] = {
      x: Math.round(anchor.x + colRank.get(g[i].col)! * (PAGE_W + GAP_X)),
      y: Math.round(anchor.y + rowTop[rowRank.get(g[i].row)!]),
    };
    newIds.push(id);
  });
  // 整理成行（顶边对齐、取整、间距不小于 GAP_X），再把整组对已有页面做一次对齐吸附（只吸附，不动已有节点）
  const placed = alignRows(newIds.map((id) => ({ ...positions[id], w: PAGE_W, h: newH.get(id)! })), GRID, GAP_X);
  newIds.forEach((id, k) => { positions[id] = placed[k]; });
  if (existing.length) {
    const x0 = Math.min(...placed.map((p) => p.x));
    const y0 = Math.min(...placed.map((p) => p.y));
    const box = { x: x0, y: y0, w: Math.max(...placed.map((p) => p.x)) + PAGE_W - x0, h: Math.max(...placed.map((p, k) => p.y + newH.get(newIds[k])!)) - y0 };
    const r = alignSnap(box, existing.map((p) => ({ x: p.x, y: p.y, w: PAGE_W, h: p.h })), 6 / (store.viewport?.zoom || 1), GRID);
    const dx = r.x >= x0 ? r.x - x0 : 0; // 只往远离已有页面的方向挪，保证间距不缩小
    const dy = r.y - y0;
    for (const id of newIds) positions[id] = { x: positions[id].x + dx, y: positions[id].y + dy };
  }
  if (overviewRel) patches.push(...addOverviewPatches(store.spec, overviewRel));
  patches.push(...addNotesPatches(store.spec, noteEntries));
  if (!commit(t('拆图新建 {n} 个页面', { n: newIds.length }), patches, { positions })) return null;

  store.kindDefault = [...store.kindDefault, ...newIds];
  store.draftMissing = store.draftMissing.filter((x) => !newIds.includes(x));
  store.ui.selectedNode = newIds[0];
  store.ui.renamingId = null;
  store.ui.sheetId = null;
  store.ui.popover = null;
  for (const id of newIds) void autoTitle(id, draftRelOf(id));
  const loose = noteParts.filter((x) => !x.pid).length;
  if (loose) flash(t('有 {n} 段说明还没挂页面，在「说明」里指定', { n: loose }));
  else if (ocrFailed && noteParts.length) flash(t('说明图没能识别成文字，在「说明」里补上文字'));
  return newIds;
}

/** 给页面加一张附图（图片字节存进 drafts/notes/，路径追加到 attachments）。 */
export async function addAttachment(id: string, png: Uint8Array): Promise<boolean> {
  const pkg = store.pkg;
  if (!pkg || !screenById(id)) return false;
  const taken = new Set(screens.value.flatMap((s) => (Array.isArray(s.attachments) ? s.attachments : [])));
  const stamp = timeStamp();
  let n = 1;
  while (taken.has(`drafts/notes/${stamp}-${n}.png`)) n++;
  const rel = `drafts/notes/${stamp}-${n}.png`;
  if (!(await window.sa.writeDraft(pkg.dir, rel, png))) { flash(t('附图写不进 drafts/')); return false; }
  return commit(t('{id} 添加附图', { id }), addAttachmentPatches(store.spec, id, rel));
}
/** 去掉第 ai 张附图：只改 spec，文件留在 drafts/ 里。 */
export function removeAttachment(id: string, ai: number) {
  commit(t('{id} 去掉附图', { id }), removeAttachmentPatches(store.spec, id, ai));
}

// ---------- 说明条目（module.notes） ----------

const notePath = (i: number, key?: string): YamlPath => ['module', 'notes', i, ...(key ? [key] : [])];
const noteAt = (i: number): Note | undefined => notesOf(store.spec)[i];

/** 旧包迁移：页面附图里还没识别成条目的图，逐张识别并一次 commit；返回新增条目数。 */
export async function recognizeAttachments(): Promise<number> {
  const pkg = store.pkg;
  if (!pkg) return 0;
  const todo = unrecognizedAttachments(store.spec);
  if (!todo.length) return 0;
  const taken = notesOf(store.spec).map((n) => n.id);
  const entries: Note[] = [];
  let failed = 0;
  for (const t of todo) {
    let lines: Awaited<ReturnType<typeof window.sa.ocrLines>> = null;
    try { lines = await window.sa.ocrLinesOfDraft(pkg.dir, t.rel); } catch { lines = null; }
    if (!lines) failed++;
    for (const e of entriesFromImage(t.rel, lines, t.screens, taken)) { taken.push(e.id); entries.push(e); }
  }
  if (store.pkg?.dir !== pkg.dir) return 0;
  if (!commit(t('识别 {n} 张附图成说明条目', { n: todo.length }), addNotesPatches(store.spec, entries))) return 0;
  flash(failed ? t('识别了 {ok} 张；{failed} 张没识别出文字，在「说明」里补', { ok: todo.length - failed, failed }) : t('已识别 {n} 条说明，核对一下文字', { n: entries.length }));
  return entries.length;
}

/** 改说明文字：连续输入合并成一步；文字一改就去掉 ocr 标记（不再是识别原样） */
export function editNoteText(i: number, text: string) {
  const n = noteAt(i);
  if (!n) return;
  const patches = setPath(store.spec, notePath(i, 'text'), text);
  if (n.ocr !== undefined && text !== n.text) patches.push(...delPath(store.spec, notePath(i, 'ocr')));
  commit(t('说明 {id} 文字', { id: n.id }), patches, { coalesce: `note:${i}:text` });
}
/** 「确认无误」：识别的文字核对过了，去掉 ocr */
export function confirmNote(i: number) {
  const n = noteAt(i);
  if (n) commit(t('确认说明 {id}', { id: n.id }), delPath(store.spec, notePath(i, 'ocr')));
}
/** 改条目编号（模块内唯一；字段上标记它的 note 一起改）。返回错误说明，成功 null。 */
export function renameNote(i: number, raw: string): string | null {
  const n = noteAt(i);
  if (!n) return t('条目不存在');
  const id = raw.trim();
  if (id === n.id) return null;
  if (!id) return t('编号不能为空');
  if (notesOf(store.spec).some((x, k) => k !== i && x.id === id)) return t('已经有编号 {id} 的说明', { id });
  const ok = commit(t('说明 {id} 改编号为 {next}', { id: n.id, next: id }), [...setPath(store.spec, notePath(i, 'id'), id), ...renameNoteMarkPatches(store.spec, n.id, id)]);
  return ok ? null : t('没能写入 spec');
}
export function setNoteScreens(i: number, ids: string[]) {
  const n = noteAt(i);
  if (!n) return;
  commit(t('说明 {id} 归属页面', { id: n.id }), ids.length ? setPath(store.spec, notePath(i, 'screens'), ids) : delPath(store.spec, notePath(i, 'screens')));
}
export function toggleNoteScreen(i: number, sid: string) {
  const n = noteAt(i);
  if (!n) return;
  const cur = Array.isArray(n.screens) ? n.screens.filter((x) => typeof x === 'string') : [];
  setNoteScreens(i, cur.includes(sid) ? cur.filter((x) => x !== sid) : [...cur, sid]);
}
export function setNoteScope(i: number, on: boolean) {
  const n = noteAt(i);
  if (!n) return;
  commit(on ? t('说明 {id} 适用整个模块', { id: n.id }) : t('说明 {id} 不再适用整个模块', { id: n.id }), on ? setPath(store.spec, notePath(i, 'scope'), 'module') : delPath(store.spec, notePath(i, 'scope')));
}
/** 「本期不做 / 只是背景」：skip 为 null = 取消；原因逐字输入合并成一步 */
export function setNoteSkip(i: number, skip: { kind: 'out_of_scope' | 'background'; reason: string } | null) {
  const n = noteAt(i);
  if (!n) return;
  commit(skip ? t('说明 {id} 标记不做', { id: n.id }) : t('说明 {id} 取消不做', { id: n.id }), skip ? setPath(store.spec, notePath(i, 'skip'), skip) : delPath(store.spec, notePath(i, 'skip')), { coalesce: `note:${i}:skip` });
}
/** 说明里提到、包里没有的页面编号：新建一页「工程里已有」（要改），code 写成这个编号；放在画布最右边。返回页面 id。 */
export function createExistingPageForCode(code: string): string | null {
  if (!store.pkg) return null;
  const used = screenIds.value;
  const id = ID_RE.test(code) && !badFileName(code) && !used.includes(code) ? code : uniqueId(used, 'Page');
  const ex = screenIds.value.flatMap((x) => (store.positions[x] ? [store.positions[x]] : []));
  const at = ex.length ? { x: Math.max(...ex.map((p) => p.x)) + PAGE_W + 160, y: Math.min(...ex.map((p) => p.y)) } : { x: 0, y: 0 };
  const s = { ...blankScreen(id), code, existing: { file: '', class: '', change: 'modify' as const } };
  const ok = commit(t('新建已有页面 {id}', { id }), addScreenPatches(store.spec, s as Screen), { positions: { [id]: { x: Math.round(at.x), y: Math.round(at.y) } } });
  return ok ? id : null;
}

/** 打开说明窗，可选定位到某条 */
export function openNotes(id: string | null = null) {
  const ui = store.ui;
  ui.popover = null;
  ui.dialog = 'notes';
  ui.noteFocus = id;
  ui.focusTick++;
}

/** 后台识别草稿图里的导航标题：title 为空就写入（单独一步「识别导航标题」，可撤销），已填且不同就记成提示。 */
export function autoTitle(id: string, rel: string): Promise<unknown> {
  const pkg = store.pkg;
  if (!pkg) return Promise.resolve();
  const dir = pkg.dir;
  delete store.ocr[id];
  return applyOcrTitle({
    recognize: () => window.sa.ocrNavTitle(dir, rel),
    exists: () => !!screenById(id) && store.pkg?.dir === dir,
    getTitle: () => screenById(id)?.title,
    write: (title) => {
      if (commit(t('识别导航标题'), screenSet(store.spec, id, ['title'], title))) store.ocr[id] = { title };
    },
    suggest: (title) => { store.ocr[id] = { suggest: title }; },
  });
}

export async function replaceDraft(id: string, png: Uint8Array): Promise<boolean> {
  const pkg = store.pkg;
  const s = screenById(id);
  if (!pkg || !s) return false;
  const current = typeof s.draft === 'string' && s.draft !== 'none' && s.draft !== '' ? s.draft : '';
  const rel = current.startsWith('drafts/') ? current : draftRelOf(id);
  if (!(await window.sa.writeDraft(pkg.dir, rel, png))) { flash(t('草稿图写不进 drafts/')); return false; }
  if (rel !== s.draft) commit(t('{id} 换草稿图', { id }), screenSet(store.spec, id, ['draft'], rel));
  store.draftMissing = store.draftMissing.filter((x) => x !== id);
  store.rev++;
  store.dirty = true;
  draftBust.value++;
  void autoTitle(id, rel);
  return true;
}
export const draftBust = reactive({ value: 0 });

/** 改页面 id（同步所有引用）。返回错误说明，成功返回 null。 */
export async function renameScreen(oldId: string, rawNext: string): Promise<string | null> {
  const next = rawNext.trim();
  if (next === oldId) return null;
  if (!ID_RE.test(next)) return t('id 只能含字母、数字、下划线，且以字母开头（类名 = GF + 前缀 + id）');
  if (badFileName(next)) return t('{id} 是 Windows 的保留名，不能做页面 id', { id: next });
  if (screenIds.value.includes(next)) return t('已经有叫 {id} 的页面', { id: next });
  const pkg = store.pkg;
  const s = screenById(oldId);
  if (!pkg || !s) return t('页面不存在');
  let draft: { from: string; to: string } | undefined;
  const files: FileMove[] = [];
  if (s.draft === draftRelOf(oldId)) {
    const from = draftRelOf(oldId);
    const to = draftRelOf(next);
    if (!store.draftMissing.includes(oldId) && (await window.sa.renameDraft(pkg.dir, from, to))) {
      draft = { from, to };
      files.push({ from, to });
    } else if (store.draftMissing.includes(oldId)) {
      draft = { from, to }; // 文件本来就丢了：只改路径
    }
  }
  const pos = store.positions[oldId];
  const ok = commit(t('{id} 改名为 {next}', { id: oldId, next }), renameScreenPatches(store.spec, oldId, next, draft), { files: files.length ? files : undefined });
  if (!ok) {
    await moveFiles(files, true); // 写不进去：刚改名的草稿图改回来
    return t('没能写入 spec');
  }
  if (pos) {
    const p = { ...store.positions };
    p[next] = pos;
    delete p[oldId];
    store.positions = p;
    // 位置迁移也算在刚才那一步里
    history.undoStack[history.undoStack.length - 1].after = snap();
  }
  if (store.kindDefault.includes(oldId)) store.kindDefault = store.kindDefault.map((x) => (x === oldId ? next : x));
  const ui = store.ui;
  if (ui.sheetId === oldId) ui.sheetId = next;
  if (ui.selectedNode === oldId) ui.selectedNode = next;
  return null;
}

export function deleteScreen(id: string, force = false) {
  const info = removeScreenInfo(store.spec, id);
  const group = removalGroup(store.spec, id);
  const run = () => {
    const p = { ...store.positions };
    const before = snap();
    for (const g of group) delete p[g];
    if (!commit(t('删除页面 {id}', { id }), removeScreenPatches(store.spec, id))) return;
    store.positions = p;
    const last = history.undoStack[history.undoStack.length - 1];
    if (last) { last.before = before; last.after = snap(); }
    const ui = store.ui;
    if (ui.sheetId && group.includes(ui.sheetId)) ui.sheetId = null;
    if (ui.selectedNode && group.includes(ui.selectedNode)) ui.selectedNode = null;
    ui.popover = null;
  };
  if (!force && (info.links || info.entries || info.variants)) {
    const lines = [
      ...(info.variants ? [t('它的 {n} 种展示（{ids}）也会一起删除。', { n: info.variants, ids: variantIdsOf(store.spec, id).join(t('、')) })] : []),
      ...(info.links || info.entries ? [info.entries ? t('会一起删掉 {links} 条连线和 {entries} 个入口。', { links: info.links, entries: info.entries }) : t('会一起删掉 {n} 条连线。', { n: info.links })] : []),
      t('草稿图文件不会删，只从 spec 里移除；⌘Z 可以撤销。'),
    ];
    store.ui.confirm = { title: t('删除页面 {id}？', { id }), lines, okText: t('删除'), danger: true, run };
    return;
  }
  run();
}

export function confirmAllDefaults(id: string) {
  const patches = confirmAllPatches(store.spec, id);
  if (store.kindDefault.includes(id)) store.kindDefault = store.kindDefault.filter((x) => x !== id);
  if (patches.length) commit(t('{id} 确认默认值', { id }), patches);
}

export function confirmKind(id: string) {
  store.kindDefault = store.kindDefault.filter((x) => x !== id);
}

/** 页面来源：new = 新建；existing = 工程里已有（先写空壳，等选文件）；variant = 某页的另一种展示（先写空壳，等选主页面）。 */
export function setSource(id: string, source: 'new' | 'existing' | 'variant') {
  const s = screenById(id);
  if (!s) return;
  const cur = isVariant(s) ? 'variant' : s.existing ? 'existing' : 'new';
  if (cur === source) return;
  if (source === 'variant') {
    const n = variantIdsOf(store.spec, id).length;
    if (n) { flash(t('{id} 自己已有 {n} 种展示，不能再当别的页面的展示', { id, n })); return; }
    commit(t('{id} 来源：某页的另一种展示', { id }), setVariantPatches(store.spec, id, ''));
    return;
  }
  const patches = [...(cur === 'variant' ? clearVariantPatches(store.spec, id) : []), ...(cur === 'existing' ? screenDel(store.spec, id, ['existing']) : [])];
  if (source === 'existing') patches.push(...screenSet(store.spec, id, ['existing'], { file: '', class: '', change: 'none' }));
  commit(source === 'existing' ? t('{id} 来源：工程里已有', { id }) : t('{id} 来源：新建', { id }), patches);
}
/**
 * 设为 main 的另一种展示（展示页的画布名还是 PageN 时，自动改成 <main>V2、V3…；forceRename = 无论叫什么都改，撞名捷径用）。
 * 返回改名后的页面名。
 */
export async function setVariantOf(id: string, main: string, opts: { forceRename?: boolean; focusWhen?: boolean } = {}): Promise<string> {
  const s = screenById(id);
  const m = screenById(main);
  if (!s || !m || main === id || isVariant(m)) return id;
  if (variantIdsOf(store.spec, id).length) { flash(t('{id} 自己已有展示，不能再当别的页面的展示', { id })); return id; }
  commit(t('{id} 设为 {main} 的另一种展示', { id, main }), setVariantPatches(store.spec, id, main));
  let now = id;
  if (opts.forceRename || isPlaceholderId(id)) {
    const next = variantIdFor(main, screenIds.value.filter((x) => x !== id));
    if (next && next !== id && (await renameScreen(id, next)) === null) now = next;
  }
  if (opts.focusWhen) { store.ui.sheetFocus = 'variant-when'; store.ui.focusTick++; }
  return now;
}
/** 展示页换主页面（不改名）。 */
export function changeVariantMain(id: string, main: string) {
  const m = screenById(main);
  if (!screenById(id) || !m || main === id || isVariant(m)) return;
  commit(t('{id} 主页面改为 {main}', { id, main }), screenSet(store.spec, id, ['variant_of'], main));
}
/** 选好已有页面的文件和类（change 沿用原值，缺省只跳转）。 */
export function setExistingPick(id: string, file: string, cls: string) {
  const change = screenById(id)?.existing?.change === 'modify' ? 'modify' : 'none';
  commit(t('{id} 选择已有页面', { id }), screenSet(store.spec, id, ['existing'], { file, class: cls, change }));
  // 页面名还是占位名：紧接着用同一个改名流程（renameScreen）改成类名推出的名字
  if (isPlaceholderId(id)) {
    const next = pageIdFromClass(cls, screenIds.value.filter((x) => x !== id));
    if (next && next !== id) void renameScreen(id, next);
  }
}
export function setExistingChange(id: string, change: 'none' | 'modify') {
  editField(id, ['existing', 'change'], change, change === 'modify' ? t('要改已有页面') : t('只跳转已有页面'));
}

export function setKind(id: string, kind: string) {
  store.kindDefault = store.kindDefault.filter((x) => x !== id);
  commit(t('{id} 类型', { id }), screenSet(store.spec, id, ['kind'], kind));
}

// ---------- 页面字段（子路径相对该页） ----------

/** 改某页的一个字段；同一字段的连续输入合并成一步历史。 */
export function editField(id: string, sub: YamlPath, value: unknown, label = t('修改')) {
  commit(`${id} ${label}`, screenSet(store.spec, id, sub, value), { coalesce: `f:${id}:${sub.join('.')}` });
}
/** 接受「图中识别为 X」的提示：把 title 换成识别结果（单独一步历史）。 */
export function acceptOcrSuggest(id: string) {
  const title = store.ocr[id]?.suggest;
  if (!title) return;
  if (commit(t('识别导航标题'), screenSet(store.spec, id, ['title'], title))) store.ocr[id] = { title };
}
export function clearField(id: string, sub: YamlPath, label = t('修改')) {
  commit(`${id} ${label}`, screenDel(store.spec, id, sub));
}
export function appendField(id: string, sub: YamlPath, item: unknown, label = t('添加')) {
  const i = screenIndex(store.spec, id);
  if (i < 0) return;
  commit(`${id} ${label}`, appendTo(store.spec, ['screens', i, ...sub], item));
}
export function removeFieldAt(id: string, sub: YamlPath, indices: number[], label = t('删除')) {
  const i = screenIndex(store.spec, id);
  if (i < 0) return;
  commit(`${id} ${label}`, removeIndices(store.spec, ['screens', i, ...sub], indices));
}
/** 任意路径（模块级）写入，如 module.sources.api_doc。 */
export function editPath(label: string, path: YamlPath, value: unknown) {
  commit(label, setPath(store.spec, path, value));
}
/** 逐字输入用：同一路径的连续改动合并成一步；空串 = 删掉这个键。 */
export function editPathText(label: string, path: YamlPath, value: string, opts: { keepEmpty?: boolean } = {}) {
  const patches = value === '' && !opts.keepEmpty ? delPath(store.spec, path) : setPath(store.spec, path, value);
  commit(label, patches, { coalesce: `p:${path.join('.')}` });
}
/** 逗号 / 顿号分隔的文字写成列表；空 = 删掉这个键。 */
export function editPathList(label: string, path: YamlPath, text: string) {
  const list = text.split(/[,，、]/).map((x) => x.trim()).filter(Boolean);
  commit(label, list.length ? setPath(store.spec, path, list) : delPath(store.spec, path), { coalesce: `p:${path.join('.')}` });
}
export function appendPath(label: string, listPath: YamlPath, item: unknown) {
  commit(label, appendTo(store.spec, listPath, item));
}
export function removePathAt(label: string, listPath: YamlPath, index: number) {
  commit(label, removeIndices(store.spec, listPath, [index]));
}

// ---------- 连线 ----------

export function addLink(link: Link): number | null {
  const idx = links.value.length;
  return commit(t('新增连线 {id}', { id: link.from }), addLinkPatches(store.spec, link)) ? idx : null;
}
export function updateLink(index: number, link: Link, coalesce?: string) {
  commit(t('改连线'), replaceLinkPatches(index, link), { coalesce: coalesce ?? `link:${index}` });
}
export function deleteLink(index: number) {
  commit(t('删除连线'), removeLinkPatches(store.spec, index));
  const ui = store.ui;
  ui.popover = null;
  ui.selectedEdge = null;
}

// ---------- 界面状态 ----------

export function openSheet(id: string, section: SheetSection | null = null, focus: string | null = null) {
  const ui = store.ui;
  ui.popover = null;
  ui.selectedEdge = null;
  ui.sheetId = id;
  ui.selectedNode = id;
  ui.sheetSection = section;
  ui.sheetFocus = focus;
  ui.focusTick++;
}

export function openPopover(p: Popover) {
  const ui = store.ui;
  ui.sheetId = null;
  ui.popover = p;
}

export function closeOverlays(): boolean {
  const ui = store.ui;
  if (ui.apiDocDiff) { ui.apiDocDiff = null; return true; }
  if (ui.confirm) { ui.confirm = null; return true; }
  if (ui.dialog) { ui.dialog = null; return true; }
  if (ui.popover) { ui.popover = null; ui.selectedEdge = null; return true; }
  if (ui.sheetId) { ui.sheetId = null; return true; }
  if (ui.todoOpen) { ui.todoOpen = false; return true; }
  if (ui.selectedNode || ui.selectedEdge) { ui.selectedNode = null; ui.selectedEdge = null; return true; }
  return false;
}

export function requestReveal(ids: string[], withPopover = false) {
  store.ui.reveal = { ids, tick: (store.ui.reveal?.tick ?? 0) + 1, withPopover };
}

/** 设计门 error 的跳转目标：去哪个编辑器、聚焦哪一项。 */
export function focusFinding(f: Finding) {
  const sid = f.screen;
  const m = f.message;
  const nid = noteIdOfFinding(f);
  if (nid && ['S21', 'S22', 'S13', 'S01'].includes(f.id)) { openNotes(nid); return; }
  if (f.id === 'S04') {
    const mm = parseS04(m);
    if (sid && mm) {
      const { field, value } = mm;
      openPopover({ kind: 'new', draft: { from: sid, trigger: '', when: whenFor(field, value), action: 'push' }, fromPort: `${field}=${value}` });
      requestReveal([sid], true);
      return;
    }
    if (sid) { openSheet(sid, 'api', 'api-branches'); requestReveal([sid]); }
    return;
  }
  if (!sid) {
    if (f.id === 'S19' || f.id === 'S20' || f.id === 'S03') store.ui.dialog = 'apis';
    return;
  }
  if (f.id === 'S13' && /deviation/.test(m)) {
    const li = /links\[(\d+)\]/.exec(m);
    if (li) {
      openPopover({ kind: 'edit', index: Number(li[1]) });
      const l = links.value[Number(li[1])];
      requestReveal([l?.from ?? sid, ...(typeof l?.to === 'string' ? [l.to] : [])], true);
      return;
    }
  }
  if (f.id === 'S13') { openSheet(sid, 'api', 'ignore-reason'); requestReveal([sid]); return; }
  if (f.id === 'S02' || f.id === 'S03' || f.id === 'S19' || f.id === 'S20') { openSheet(sid, 'api', 'api-pick'); requestReveal([sid]); return; }
  if (/links\[/.test(m)) { openSheet(sid, 'out'); requestReveal([sid]); return; }
  openSheet(sid, 'basic', 'basic-first');
  requestReveal([sid]);
}

export { screenIndex };
