import { existsSync, mkdirSync, readFileSync } from 'node:fs';
import { dirname, join, posix, win32 } from 'node:path';
import { parse } from 'yaml';
import type { RecentEntry } from '../shared/api';
import { foldPath } from '../shared/paths';
import { atomicWrite } from './atomic';
import { inboxFiles } from './create';
import { t } from './i18n';

export const MAX_RECENT = 30;

/** 比较用：解析成绝对路径；win32 不分大小写和斜杠方向 */
const pathKey = (p: string, platform: string = process.platform) => foldPath((platform === 'win32' ? win32 : posix).resolve(p), platform);

export function readRecent(file: string): RecentEntry[] {
  try {
    const raw = JSON.parse(readFileSync(file, 'utf8')) as unknown;
    if (!Array.isArray(raw)) return [];
    return raw
      .filter((e): e is RecentEntry => !!e && typeof e === 'object' && typeof (e as RecentEntry).path === 'string')
      .map((e) => ({
        path: e.path,
        name: typeof e.name === 'string' ? e.name : e.path,
        pages: Number(e.pages) || 0,
        designErrors: Number(e.designErrors) || 0,
        designWarns: Number(e.designWarns) || 0,
        openedAt: Number(e.openedAt) || 0,
        ...(typeof e.batch === 'string' && e.batch ? { batch: e.batch, ...(Number(e.batchPage) > 0 ? { batchPage: Number(e.batchPage) } : {}) } : {}),
      }))
      .slice(0, MAX_RECENT);
  } catch {
    return [];
  }
}

/** 加一条到最前面（同路径去重），最多 MAX_RECENT 条；返回新列表并写盘。重新打开时沿用原来的批次号。 */
export function addRecent(file: string, entry: RecentEntry): RecentEntry[] {
  const { exists: _e, pendingSplit: _p, prefix: _x, codeDir: _c, ...clean } = entry;
  const old = readRecent(file);
  const key = pathKey(entry.path);
  const prev = old.find((e) => pathKey(e.path) === key);
  const batch = clean.batch ?? prev?.batch;
  const batchPage = clean.batch ? clean.batchPage : prev?.batchPage;
  const next: RecentEntry = batch ? { ...clean, batch, ...(batchPage ? { batchPage } : {}) } : clean;
  const list = [next, ...old.filter((e) => pathKey(e.path) !== key)].slice(0, MAX_RECENT);
  mkdirSync(dirname(file), { recursive: true });
  atomicWrite(file, JSON.stringify(list, null, 2));
  return list;
}

/** spec.yaml 里 screens 的个数和 module 的类名前缀 / 代码目录；读不到返回 null。 */
function specInfo(dir: string): { screens: number | null; prefix?: string; dir?: string } | null {
  try {
    const js = parse(readFileSync(join(dir, 'spec.yaml'), 'utf8')) as { screens?: unknown; module?: { prefix?: unknown; dir?: unknown } } | null;
    const m = js?.module;
    return {
      screens: Array.isArray(js?.screens) ? js.screens.length : null,
      ...(typeof m?.prefix === 'string' ? { prefix: m.prefix } : {}),
      ...(typeof m?.dir === 'string' ? { dir: m.dir } : {}),
    };
  } catch {
    return null;
  }
}

/** 读列表并标出路径是否还有效（spec.yaml 还在）；PDF 批次里的包再现读页数、看待导入目录里还有没有图。 */
export function listRecent(file: string): RecentEntry[] {
  return readRecent(file).map((e) => {
    const exists = existsSync(join(e.path, 'spec.yaml'));
    if (!e.batch || !exists) return { ...e, exists };
    const info = specInfo(e.path);
    return { ...e, exists, pages: info?.screens ?? e.pages, pendingSplit: inboxFiles(e.path).length > 0, prefix: info?.prefix, codeDir: info?.dir };
  });
}

/** 从最近列表移除一条（文件夹不动）；返回新列表并写盘。 */
export function removeRecent(file: string, dir: string): RecentEntry[] {
  const list = readRecent(file).filter((e) => pathKey(e.path) !== pathKey(dir));
  mkdirSync(dirname(file), { recursive: true });
  atomicWrite(file, JSON.stringify(list, null, 2));
  return list;
}

/** 删除需求包前的安全检查（主进程用，不信任渲染进程）：在最近列表里、有 spec.yaml、不是家目录或根目录（含任何盘符根目录）。 */
export function checkTrashable(dir: string, list: RecentEntry[], home: string, platform: string = process.platform): { ok: true } | { ok: false; message: string } {
  const path = platform === 'win32' ? win32 : posix;
  const d = path.resolve(dir);
  const key = pathKey(dir, platform);
  if (path.parse(d).root === d || key === pathKey(home, platform)) return { ok: false, message: t('不能删除家目录或根目录') };
  if (!list.some((e) => pathKey(e.path, platform) === key)) return { ok: false, message: t('这个文件夹不在最近列表里，不能删除') };
  if (!existsSync(join(d, 'spec.yaml'))) return { ok: false, message: t('这个文件夹里没有 spec.yaml，不像需求包，不能删除') };
  return { ok: true };
}
