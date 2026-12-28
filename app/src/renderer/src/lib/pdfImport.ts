import { reactive } from 'vue';
import { t } from './i18n';
import { badFileName, isWin32Rooted } from '../../../shared/paths';
import { currentPlatform } from '../../../shared/platform';

/** 多页 PDF 导入弹窗：每页可以导入当前需求包、新建一个需求包，或跳过。 */
export type PdfTarget = 'skip' | 'current' | 'new';
export interface PdfRow {
  target: PdfTarget;
  name: string;
  prefix: string;
  /** 新页面代码目录（trunk 下的相对路径）；null = 默认 Modules/<模块名> */
  dir: string | null;
}

/** 这一行实际用的代码目录 */
export function rowDir(r: PdfRow): string {
  return r.dir ?? `Modules/${r.name.trim() || t('模块名')}`;
}
export interface CreatedPackage {
  name: string;
  /** 需求包目录 */
  dir: string;
  /** 来自第几页（0 起） */
  page: number;
}
export interface PdfImportResult {
  /** 导入当前需求包的页（下标） */
  current: number[];
  /** 新建成功的需求包（按页顺序） */
  created: CreatedPackage[];
  /** 完成态里点的按钮：open-first = 打开第 1 个并拆图；back = 回到开始页；null = 只是关掉 */
  action: 'open-first' | 'back' | null;
}
interface PdfImportState {
  pages: Uint8Array[];
  total: number;
  /** 当前打开的需求包（在画布里导入时才有）；没有时只能新建 */
  currentName: string | null;
  /** 当前需求包还没有页面：第 1 页默认导入当前包 */
  currentEmpty: boolean;
  resolve: (r: PdfImportResult | null) => void;
}

export const pdfImport = reactive<{ state: PdfImportState | null }>({ state: null });

/** 打开弹窗，等用户确认（返回结果）或取消（返回 null）。 */
export function openPdfImport(opts: Omit<PdfImportState, 'resolve'>): Promise<PdfImportResult | null> {
  return new Promise((resolve) => {
    // open-first：弹窗留着转圈，打开完由调用方 closePdfImport()
    pdfImport.state = { ...opts, resolve: (r) => { if (r?.action !== 'open-first') closePdfImport(); resolve(r); } };
  });
}

export function closePdfImport(): void {
  pdfImport.state = null;
}

/** 默认怎么处理每页：画布里且当前包还没页面 → 第 1 页导入当前包，其余新建；其他情况全部新建。 */
export function defaultRows(n: number, currentName: string | null, currentEmpty: boolean): PdfRow[] {
  return Array.from({ length: n }, (_, i) => ({ target: currentName && currentEmpty && i === 0 ? 'current' : 'new', name: '', prefix: '', dir: null }));
}

/** 「还没填」不算错（默认态不报红）：只有模块名 / 前缀留空这两种 */
export const isTodoErr = (e: string) => e === t('填模块名') || e === t('填类名前缀');
const isRealErr = (e: string) => !!e && !isTodoErr(e);

/** 底栏汇总：新建几个、跳过几页、导入当前几页、几处要改（真错误）、几页还没填 */
export function summarize(rows: PdfRow[], errs: string[]): { created: number; skipped: number; current: number; errors: number; todo: number } {
  return {
    created: rows.filter((r) => r.target === 'new').length,
    skipped: rows.filter((r) => r.target === 'skip').length,
    current: rows.filter((r) => r.target === 'current').length,
    errors: errs.filter(isRealErr).length,
    todo: errs.filter(isTodoErr).length,
  };
}

export type PdfFilter = 'all' | 'new' | 'skip' | 'err';
/** 工具条筛选：返回符合的页下标（「有错」只含真错误） */
export function filterRows(rows: PdfRow[], errs: string[], f: PdfFilter): number[] {
  return rows.flatMap((r, i) => (f === 'all' || (f === 'new' && r.target === 'new') || (f === 'skip' && r.target === 'skip') || (f === 'err' && isRealErr(errs[i])) ? [i] : []));
}

/** 每页一个状态：ok 填完 / skip 跳过 / cur 导入当前 / todo 未填 / err 有错（胶片条和卡片标题用） */
export type RowState = 'ok' | 'skip' | 'cur' | 'todo' | 'err';
export function rowStates(rows: PdfRow[], errs: string[]): RowState[] {
  return rows.map((r, i) => (r.target === 'skip' ? 'skip' : r.target === 'current' ? 'cur' : isRealErr(errs[i]) ? 'err' : errs[i] ? 'todo' : 'ok'));
}

export const PREFIX_RE = /^[A-Za-z][A-Za-z0-9]*$/;

/** 出在模块名这一格的错（按当前语言的文字认） */
export const isNameErr = (e: string) => [t('填模块名'), t('模块名不能含 / 或 \\'), t('模块名含 Windows 不允许的字符或保留名'), t('模块名重复')].includes(e);
export const isPrefixErr = (e: string) => [t('填类名前缀'), t('前缀只能含字母和数字，以字母开头')].includes(e);
export const isDirErr = (e: string) => [t('代码目录必须是 trunk 下的相对路径'), t('代码目录和别的页重复')].includes(e);

/** 每行的问题（空串 = 没问题）：新建的要有模块名、前缀合法，模块名、代码目录都不重复。 */
export function rowErrors(rows: PdfRow[]): string[] {
  const names = rows.filter((r) => r.target === 'new').map((r) => r.name.trim());
  const dirs = rows.filter((r) => r.target === 'new').map(rowDir);
  return rows.map((r) => {
    if (r.target !== 'new') return '';
    const n = r.name.trim();
    if (!n) return t('填模块名');
    if (/[\\/]/.test(n)) return t('模块名不能含 / 或 \\');
    if (badFileName(n)) return t('模块名含 Windows 不允许的字符或保留名');
    if (names.filter((x) => x === n).length > 1) return t('模块名重复');
    if (!r.prefix.trim()) return t('填类名前缀');
    if (!PREFIX_RE.test(r.prefix.trim())) return t('前缀只能含字母和数字，以字母开头');
    const d = rowDir(r);
    if (!d.trim() || (currentPlatform() === 'win32' && isWin32Rooted(d)) || d.startsWith('/') || d.startsWith('~') || d.split(/[\\/]/).includes('..')) return t('代码目录必须是 trunk 下的相对路径');
    if (dirs.filter((x) => x === d).length > 1) return t('代码目录和别的页重复');
    return '';
  });
}
