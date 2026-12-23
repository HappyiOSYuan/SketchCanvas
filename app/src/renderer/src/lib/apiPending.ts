import { t } from './i18n';
import { isPendingApi } from '../../../../../spec-core/src/types';
import type { ApiDoc, ApiRef, Spec } from '../../../shared/api';
import { apisOf } from './branches';
import type { SpecPatch } from '../../../main/saveSpec';
import { screenIndex, setPath } from './specEdit';

type Entry = ApiDoc['entries'][number];

export interface PendingItem { screen: string; index: number; purpose: string }

/** 全部待文档接口（按页面顺序、页内顺序）。 */
export function pendingApis(spec: Spec): PendingItem[] {
  const out: PendingItem[] = [];
  for (const s of Array.isArray(spec.screens) ? spec.screens : []) {
    if (!s || typeof s.id !== 'string') continue;
    apisOf(s).forEach((a, index) => {
      if (isPendingApi(a)) out.push({ screen: s.id, index, purpose: String(a.pending).trim() });
    });
  }
  return out;
}

/** 顶栏徽标：有几个待文档接口；title 逐条列「页面：用途」。没有时返回 null。 */
export function pendingBadge(spec: Spec): { count: number; text: string; title: string } | null {
  const list = pendingApis(spec);
  if (!list.length) return null;
  return { count: list.length, text: t('{n} 个接口待文档', { n: list.length }), title: list.map((p) => t('{id}：{purpose}', { id: p.screen, purpose: p.purpose })).join('\n') };
}

/** 给某页加一条待文档接口（只写用途）。 */
export function addPendingPatches(spec: Spec, id: string, purpose: string): SpecPatch[] {
  const i = screenIndex(spec, id);
  const text = purpose.trim();
  if (i < 0 || !text) return [];
  const item = { pending: text };
  const cur = spec.screens[i].apis;
  if (Array.isArray(cur) && cur.length) return [{ path: ['screens', i, 'apis', cur.length], value: item }];
  return setPath(spec, ['screens', i, 'apis'], [item]);
}

/**
 * 把待文档接口原地换成文档里的接口：写 ref / endpoint，保留 when / branches / ignore 等其余键，删掉 pending。
 * 一条补丁换整个条目，一次撤销就能还原。
 */
export function replacePendingPatches(spec: Spec, id: string, ai: number, entry: Pick<Entry, 'ref' | 'endpointName'>): SpecPatch[] {
  const i = screenIndex(spec, id);
  if (i < 0) return [];
  const cur = spec.screens[i].apis;
  if (!Array.isArray(cur)) return [];
  const old = cur[ai] as ApiRef | undefined;
  if (!old || typeof old !== 'object') return [];
  const { pending: _drop, ref: _r, endpoint: _e, ...rest } = old as Record<string, unknown>;
  void _drop; void _r; void _e;
  const item: Record<string, unknown> = {};
  if (entry.ref) item.ref = entry.ref;
  item.endpoint = entry.endpointName;
  Object.assign(item, rest);
  return [{ path: ['screens', i, 'apis', ai], value: item }];
}
