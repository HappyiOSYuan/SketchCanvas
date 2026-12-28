import type { ApiDoc } from '../../../spec-core/src/apidoc';
import type { TestItem } from '../../../spec-core/src/tests';
import type { LangPref, LangState } from './i18n';
import type { UpdateApi, UpdateSnapshot } from './updateTypes';
import type { ChromeMode, ChromeShade } from './platform';
import type { ApiRef, Finding, Flow, Gate, Link, Screen, Spec } from '../../../spec-core/src/types';

export type { LangPref, LangState, UpdateSnapshot };
export type { ApiDoc, ApiRef, Finding, Flow, Gate, Link, Screen, Spec, TestItem };

export interface CanvasFile {
  nodes: Record<string, { x: number; y: number }>;
  viewport?: { x: number; y: number; zoom: number };
}

export type GateChecks = Record<Gate, Finding[]>;

export interface PackageData {
  dir: string;
  specPath: string;
  /** spec.yaml 原文（画布里的修改都是对这段文本打补丁） */
  specText: string;
  spec: Spec;
  canvas: CanvasFile;
  hasCanvasFile: boolean;
  checks: GateChecks;
  /** 草稿图文件不存在的页面 id（draft 为 none 的不算） */
  draftMissing: string[];
  readOnly: boolean;
}

export interface ParseErrorInfo {
  dir: string;
  specPath: string;
  /** 1 起；缺失时为空 */
  line?: number;
  col?: number;
  code?: string;
  reason: string;
  rawMessage: string;
  context: { no: number; text: string; hit: boolean }[];
}

export type OpenResult = { ok: true; data: PackageData } | { ok: false; error: ParseErrorInfo };

export interface RecentEntry {
  path: string;
  name: string;
  pages: number;
  designErrors: number;
  designWarns: number;
  openedAt: number;
  /** 多页 PDF 一次导入建出的包共用一个批次号 */
  batch?: string;
  /** 在那份 PDF 里是第几页（分组按它排序） */
  batchPage?: number;
  /** 读取时附加：spec.yaml 是否还在 */
  exists?: boolean;
  /** 读取时附加（只对有 batch 的）：待导入目录里还有拼图没拆 */
  pendingSplit?: boolean;
  /** 读取时附加（只对有 batch 的）：spec.yaml 里的类名前缀和新页面代码目录 */
  prefix?: string;
  codeDir?: string;
}

export interface ApiDocResult {
  /** none = 没配置；missing = 配了但文件读不到；ok = 已解析 */
  state: 'none' | 'missing' | 'ok';
  path?: string;
  doc: ApiDoc | null;
}

/** 与 spec-core 的 ApiDocChange 同形（渲染端不能引 spec-core/src/apidiff，它用了 node:fs） */
export interface ApiDocChange {
  kind: 'removed' | 'moved' | 'param_required_added' | 'branch_values_changed' | 'fields_changed';
  endpoint: string;
  newEndpoint?: string;
  detail: string;
  screens: string[];
}

/** 换接口文档前的对比结果：baseline 说明「旧版」从哪来（lock = 锁文件；current = spec 当前指向的文件；none = 第一次配，不用对比） */
export interface ApiDocDiff {
  state: 'ok' | 'missing';
  newPath: string;
  oldSource?: string;
  baseline: 'lock' | 'current' | 'none';
  changes: ApiDocChange[];
}

export interface TestsResult {
  /** none = 没配置；missing = 配了但文件读不到；ok = 已解析（已按 tests_sections 过滤） */
  state: 'none' | 'missing' | 'ok';
  path?: string;
  items: TestItem[];
}

export interface TextCheck { checks: GateChecks; draftMissing: string[] }

export type KickoffPrep = { ok: true; skillPath: string | null } | { ok: false; message: string };

export type SaveResult = { ok: true; checks: GateChecks } | { ok: false; code?: string; message: string };

export interface CreateArgs {
  repo: string;
  name: string;
  prefix: string;
  /** 相对 repo，如 Modules/便签 */
  dir: string;
}
export type CreateResult = { ok: true; dir: string } | { ok: false; message: string };

export type MenuAction =
  | 'new' | 'open' | 'save' | 'recheck' | 'save-and-close' | 'undo' | 'redo' | 'paste-image'
  | 'zoom-in' | 'zoom-out' | 'zoom-fit' | 'zoom-reset' | 'toggle-todo' | 'open-apis' | 'open-flows' | 'copy-kickoff' | 'close-overlay'
  | 'settings' | 'check-update';

/** 剪贴板里拷贝的图片文件，主进程解不开时（只在 Windows 出现） */
export type ClipboardFileImage = { kind: 'encoded'; bytes: Uint8Array; mime: string } | { kind: 'unsupported' } | { kind: 'unreadable' };

export interface SaApi {
  recentList(): Promise<RecentEntry[]>;
  /** 只从最近列表去掉，文件夹不动 */
  recentRemove(dir: string): Promise<void>;
  /** 把需求包文件夹移到废纸篓并从列表移除（主进程检查：在列表里、有 spec.yaml、不是家目录） */
  recentTrash(dir: string): Promise<{ ok: true } | { ok: false; message: string }>;
  chooseDirectory(title: string, defaultPath?: string): Promise<string | null>;
  chooseFile(title: string, extensions: string[]): Promise<string | null>;
  openPackage(dir: string): Promise<OpenResult>;
  createPackage(args: CreateArgs): Promise<CreateResult>;
  /** 检查 trunk 根目录：empty / missing / inside（选成了子目录，root = 真正的根目录）/ ok */
  checkRepo(repo: string): Promise<{ state: 'empty' | 'missing' | 'inside' | 'ok'; root?: string }>;
  /** 新建需求包，页面图（PNG）放进待导入目录 drafts/inbox/，并加进最近列表 */
  createPackageWithPages(args: CreateArgs, pngs: Uint8Array[], batch: string, batchPage: number): Promise<CreateResult>;
  /** 读出需求包待导入目录里的页面图（不删）；没有返回 [] */
  peekInbox(dir: string): Promise<{ file: string; png: Uint8Array }[]>;
  /** 待导入的某一张拆完了：只登记，保存成功后才真删（不保存则留着下次再拆） */
  clearInboxItem(dir: string, file: string): Promise<void>;
  /** 丢弃未保存的改动：删自上次保存以来新写进 drafts 的图 */
  discardUnsaved(dir: string): Promise<void>;
  /** 建包时存的拼图缩略图；没有返回 null */
  recentThumb(dir: string): Promise<Uint8Array | null>;
  listTrunkDirs(repo: string, rel: string): Promise<string[]>;
  /** 选已有页面文件的树：repo 内某目录的子目录（'' = 根；根下隐藏非代码目录） */
  listTrunkPickDirs(repo: string, rel: string): Promise<string[]>;
  /** 列 repo 内某目录下的 .swift 文件名（只读，选「工程里已有的页面」用） */
  listTrunkFiles(repo: string, rel: string): Promise<string[]>;
  /** 读 repo 下某个 .swift / .h / .m 文件里的类名；不合法路径或读不到返回 [] */
  readTrunkClasses(repo: string, rel: string): Promise<string[]>;
  /** specText 非空时同时写回 spec.yaml（画布里改过的内容） */
  save(dir: string, canvas: CanvasFile, specText: string | null): Promise<SaveResult>;
  /** 对内存里的 spec 文本跑三道门检查，并核对各页面草稿图文件是否还在 */
  checkText(dir: string, text: string): Promise<TextCheck | null>;
  loadApiDoc(dir: string, repo: string, apiDoc: string): Promise<ApiDocResult>;
  /** 换版前对比：新文件 newSource 相对旧版的变化（受影响页面按 specText 算，含未保存修改） */
  apiDocDiff(dir: string, repo: string, specText: string, newSource: string): Promise<ApiDocDiff>;
  /** 确认这一版：写 api_doc.lock.json（立即写，不等保存）；截图模式不写 */
  apiDocAccept(dir: string, repo: string, source: string): Promise<boolean>;
  loadTests(dir: string, repo: string, tests: string, sections: string[]): Promise<TestsResult>;
  writeClipboard(text: string): Promise<boolean>;
  /** 保存失败时另存一份副本（整包复制 + 写入内存里的 spec） */
  saveCopy(dir: string, dest: string, canvas: CanvasFile, specText: string): Promise<{ ok: true; dir: string } | { ok: false; message: string }>;
  /** spec.yaml 在磁盘上变了（含自己保存引起的）：text 为新内容，读不到时为 null */
  onSpecChanged(cb: (text: string | null) => void): () => void;
  writeDraft(dir: string, rel: string, data: Uint8Array): Promise<boolean>;
  renameDraft(dir: string, from: string, to: string): Promise<boolean>;
  /** 剪贴板里的图（PNG 字节）；没有图返回 null */
  readClipboardImage(): Promise<Uint8Array | ClipboardFileImage | null>;
  /** 剪贴板里要建成页面的图：PDF 每页一张（长边约 4800px，最多 20 页；total 是 PDF 总页数），普通图就一张；都没有返回 null */
  readClipboardPages(): Promise<{ pages: Uint8Array[]; total: number; pdf: boolean } | ClipboardFileImage | null>;
  /** 把 PDF（字节或文件路径）每页渲染成 PNG；不是 PDF / 工具不可用 / 读不了返回 null */
  renderPdf(src: Uint8Array | string): Promise<{ pages: Uint8Array[]; total: number } | null>;
  /** 用 macOS Vision 识别草稿图（包内相对路径）的导航标题；识别不到 / 工具不可用返回 null */
  ocrNavTitle(dir: string, rel: string): Promise<string | null>;
  /** 识别工具首次运行的预热还没做完（mac），这期间的识别要等它 */
  ocrWarming(): Promise<boolean>;
  /** 识别一张图（PNG 字节）里的全部文字行（x 为中心、top 为距顶比例，归一化）；工具不可用返回 null */
  ocrLines(png: Uint8Array): Promise<{ text: string; x: number; top: number; h: number }[] | null>;
  /** 识别包内草稿图（相对路径）里的全部文字行；读不到 / 工具不可用返回 null */
  ocrLinesOfDraft(dir: string, rel: string): Promise<{ text: string; x: number; top: number; h: number }[] | null>;
  recheck(dir: string): Promise<GateChecks | null>;
  revealInFinder(path: string): Promise<void>;
  openInEditor(path: string): Promise<void>;
  setDirty(dirty: boolean, title: string): Promise<void>;
  /** 系统窗口按钮跟着顶栏走：mac 调红绿灯位置，Windows 改右上角按钮区的高度和颜色（shade 只对 Windows 有用） */
  setTrafficLights(mode: ChromeMode, shade?: ChromeShade): Promise<void>;
  closeNow(): Promise<void>;
  /** 「保存并关闭」没存成：窗口留下，挂着的退出 / 安装请求作废 */
  closeAborted(): Promise<void>;
  update: UpdateApi;
  onMenu(cb: (a: MenuAction) => void): () => void;
  homeDir(): Promise<string>;
  getLang(): Promise<LangState>;
  /** 保存语言设置并立即生效（菜单重建，所有窗口收到 lang-changed） */
  setLang(pref: LangPref): Promise<LangState>;
  onLangChanged(cb: (s: LangState) => void): () => void;
  /** 复制开工指令前的准备：本机有仓库里的 skill 就返回它的路径；否则把 ai/、plan/ 写进需求包，skillPath 为 null */
  prepareKickoff(dir: string): Promise<KickoffPrep>;
}

export const DRAFT_SCHEME = 'sa-draft';
