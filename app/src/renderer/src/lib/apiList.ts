import { findEntry } from '../../../../../spec-core/src/apidoc';
import type { ApiDoc, ApiEntry } from '../../../../../spec-core/src/apidoc';
import { isPendingApi } from '../../../../../spec-core/src/types';
import type { ApiRef, Spec } from '../../../shared/api';

export interface ApiUsage { entry: ApiEntry; pages: string[] }

const isObj = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v);

/** 接口文档里每个条目被哪些页面引用（按文档顺序；页面按 screens 顺序）。 */
export function apiUsage(doc: ApiDoc | null, spec: Spec): ApiUsage[] {
  if (!doc) return [];
  const screens = Array.isArray(spec.screens) ? spec.screens.filter((s) => isObj(s) && typeof s.id === 'string') : [];
  const out: ApiUsage[] = doc.entries.map((entry) => ({ entry, pages: [] }));
  for (const s of screens) {
    if (!Array.isArray(s.apis)) continue;
    for (const a of s.apis) {
      if (!isObj(a) || isPendingApi(a as ApiRef)) continue; // 待文档接口不对应文档条目
      const hit = findEntry(doc, a.ref as string | number | undefined, a.endpoint as string | undefined).entry;
      const u = hit ? out.find((x) => x.entry === hit) : undefined;
      if (u && !u.pages.includes(s.id)) u.pages.push(s.id);
    }
  }
  return out;
}
