import type { ApiDoc } from '../../../spec-core/src/apidoc';
import type { TestItem } from '../../../spec-core/src/tests';
import type { ApiRef, Finding, Flow, Gate, Link, Screen, Spec } from '../../../spec-core/src/types';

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
  /** 读取时附加：spec.yaml 是否还在 */
  exists?: boolean;
}

export interface ApiDocResult {
  /** none = 没配置；missing = 配了但文件读不到；ok = 已解析 */
  state: 'none' | 'missing' | 'ok';
  path?: string;
  doc: ApiDoc | null;
}

export interface TestsResult {
  /** none = 没配置；missing = 配了但文件读不到；ok = 已解析（已按 tests_sections 过滤） */
  state: 'none' | 'missing' | 'ok';
  path?: string;
  items: TestItem[];
}

export interface TextCheck { checks: GateChecks; draftMissing: string[] }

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
  | 'zoom-in' | 'zoom-out' | 'zoom-fit' | 'zoom-reset' | 'toggle-todo' | 'open-apis' | 'open-flows' | 'copy-kickoff' | 'close-overlay';

export interface SaApi {
  recentList(): Promise<RecentEntry[]>;
  chooseDirectory(title: string, defaultPath?: string): Promise<string | null>;
  chooseFile(title: string, extensions: string[]): Promise<string | null>;
  openPackage(dir: string): Promise<OpenResult>;
  createPackage(args: CreateArgs): Promise<CreateResult>;
  /** 新建需求包，页面图（PNG）放进待导入目录 drafts/inbox/，并加进最近列表 */
  createPackageWithPages(args: CreateArgs, pngs: Uint8Array[]): Promise<CreateResult>;
  /** 取出需求包待导入目录里的页面图（取完即删）；没有返回 [] */
  takeInbox(dir: string): Promise<Uint8Array[]>;
  listTrunkDirs(repo: string, rel: string): Promise<string[]>;
  /** specText 非空时同时写回 spec.yaml（画布里改过的内容） */
  save(dir: string, canvas: CanvasFile, specText: string | null): Promise<SaveResult>;
  /** 对内存里的 spec 文本跑三道门检查，并核对各页面草稿图文件是否还在 */
  checkText(dir: string, text: string): Promise<TextCheck | null>;
  loadApiDoc(dir: string, repo: string, apiDoc: string): Promise<ApiDocResult>;
  loadTests(dir: string, repo: string, tests: string, sections: string[]): Promise<TestsResult>;
  writeClipboard(text: string): Promise<boolean>;
  /** 保存失败时另存一份副本（整包复制 + 写入内存里的 spec） */
  saveCopy(dir: string, dest: string, canvas: CanvasFile, specText: string): Promise<{ ok: true; dir: string } | { ok: false; message: string }>;
  /** spec.yaml 在磁盘上变了（含自己保存引起的）：text 为新内容，读不到时为 null */
  onSpecChanged(cb: (text: string | null) => void): () => void;
  writeDraft(dir: string, rel: string, data: Uint8Array): Promise<boolean>;
  renameDraft(dir: string, from: string, to: string): Promise<boolean>;
  /** 剪贴板里的图（PNG 字节）；没有图返回 null */
  readClipboardImage(): Promise<Uint8Array | null>;
  /** 剪贴板里要建成页面的图：PDF 每页一张（长边约 4800px，最多 20 页；total 是 PDF 总页数），普通图就一张；都没有返回 null */
  readClipboardPages(): Promise<{ pages: Uint8Array[]; total: number; pdf: boolean } | null>;
  /** 把 PDF（字节或文件路径）每页渲染成 PNG；不是 PDF / 工具不可用 / 读不了返回 null */
  renderPdf(src: Uint8Array | string): Promise<{ pages: Uint8Array[]; total: number } | null>;
  /** 用 macOS Vision 识别草稿图（包内相对路径）的导航标题；识别不到 / 工具不可用返回 null */
  ocrNavTitle(dir: string, rel: string): Promise<string | null>;
  /** 识别一张图（PNG 字节）里的全部文字行（x 为中心、top 为距顶比例，归一化）；工具不可用返回 null */
  ocrLines(png: Uint8Array): Promise<{ text: string; x: number; top: number; h: number }[] | null>;
  recheck(dir: string): Promise<GateChecks | null>;
  revealInFinder(path: string): Promise<void>;
  openInEditor(path: string): Promise<void>;
  setDirty(dirty: boolean, title: string): Promise<void>;
  closeNow(): Promise<void>;
  onMenu(cb: (a: MenuAction) => void): () => void;
  homeDir(): Promise<string>;
  /** skill/SKILL.md 的绝对路径（开发 = 仓库内；打包 = $SKETCH_CANVAS_HOME 或 ~/Documents/SketchCanvas） */
  skillPath(): Promise<string>;
}

export const DRAFT_SCHEME = 'sa-draft';
