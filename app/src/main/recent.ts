import { existsSync, mkdirSync, readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import type { RecentEntry } from '../shared/api';
import { atomicWrite } from './atomic';

export const MAX_RECENT = 10;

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
      }))
      .slice(0, MAX_RECENT);
  } catch {
    return [];
  }
}

/** 加一条到最前面（同路径去重），最多 MAX_RECENT 条；返回新列表并写盘。 */
export function addRecent(file: string, entry: RecentEntry): RecentEntry[] {
  const { exists: _drop, ...clean } = entry;
  const list = [clean, ...readRecent(file).filter((e) => e.path !== entry.path)].slice(0, MAX_RECENT);
  mkdirSync(dirname(file), { recursive: true });
  atomicWrite(file, JSON.stringify(list, null, 2));
  return list;
}

/** 读列表并标出路径是否还有效（spec.yaml 还在）。 */
export function listRecent(file: string): RecentEntry[] {
  return readRecent(file).map((e) => ({ ...e, exists: existsSync(join(e.path, 'spec.yaml')) }));
}
