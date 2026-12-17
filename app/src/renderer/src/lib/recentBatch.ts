import type { RecentEntry } from '../../../shared/api';

export interface BatchGroup {
  /** 本批次的包（保持最近列表里的顺序） */
  items: RecentEntry[];
  total: number;
  done: number;
  /** 下一个待拆图的包 */
  next: RecentEntry | null;
}

/**
 * 「本次 PDF 导入」分组：取最近一个批次（批次号 = Date.now() 字符串，最大的最新）；
 * 其中还有待拆图的包才显示分组，否则返回 null（全部回到普通列表）。
 * rest = 不属于分组的条目（原顺序）。
 */
export function pdfBatchGroup(list: RecentEntry[]): { group: BatchGroup | null; rest: RecentEntry[] } {
  const batches = list.filter((e) => e.batch).map((e) => Number(e.batch) || 0);
  if (!batches.length) return { group: null, rest: list };
  const latest = String(Math.max(...batches));
  const items = list.filter((e) => e.batch && (Number(e.batch) || 0) === Number(latest));
  if (!items.some((e) => e.pendingSplit)) return { group: null, rest: list };
  // 按 PDF 里的页序；老记录没有页序时退回按建包时间
  const ordered = [...items].sort((a, b) => (a.batchPage ?? 0) - (b.batchPage ?? 0) || a.openedAt - b.openedAt);
  const pending = ordered.filter((e) => e.pendingSplit && e.exists !== false);
  return {
    group: { items: ordered, total: items.length, done: items.filter((e) => !e.pendingSplit).length, next: pending[0] ?? null },
    rest: list.filter((e) => !items.includes(e)),
  };
}
