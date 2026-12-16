import { suggestTests } from '../../../../../spec-core/src/suggest';
import { expandIds } from '../../../../../spec-core/src/tests';
import type { TestItem } from '../../../../../spec-core/src/tests';
import type { Spec } from '../../../shared/api';

export type MountState = 'mounted' | 'skipped' | 'suggested' | 'unmounted';
export interface TestRow {
  item: TestItem;
  state: MountState;
  /** mounted：挂在哪页；skipped：哪页 / module 跳过的；suggested：程序猜的页面 */
  where?: string;
  reasons: string[];
}

const arr = <T>(v: unknown): T[] => (Array.isArray(v) ? (v as T[]) : []);

/** 测试清单每条的挂载状态：已挂 / 已跳过 / 程序猜了页面 / 没有建议。 */
export function testRows(spec: Spec, items: TestItem[]): TestRow[] {
  const screens = arr<Spec['screens'][number]>(spec.screens).filter((s) => s && typeof s.id === 'string');
  const mountedBy = new Map<string, string>();
  for (const s of screens) for (const id of expandIds(arr<string>(s.tests))) if (!mountedBy.has(id)) mountedBy.set(id, s.id);
  const skippedBy = new Map<string, string>();
  for (const k of arr<{ id: string }>(spec.module?.tests_skip)) for (const id of expandIds([String(k?.id ?? '')])) skippedBy.set(id, 'module');
  for (const s of screens) for (const k of arr<{ id: string }>(s.tests_skip)) for (const id of expandIds([String(k?.id ?? '')])) if (!skippedBy.has(id)) skippedBy.set(id, s.id);
  const sug = new Map(suggestTests(spec, items).map((x) => [x.testId, x]));
  return items.map((item) => {
    const m = mountedBy.get(item.id);
    if (m) return { item, state: 'mounted' as const, where: m, reasons: [] };
    const k = skippedBy.get(item.id);
    if (k) return { item, state: 'skipped' as const, where: k, reasons: [] };
    const s = sug.get(item.id);
    if (s?.screen) return { item, state: 'suggested' as const, where: s.screen, reasons: s.reasons };
    return { item, state: 'unmounted' as const, reasons: [] };
  });
}
