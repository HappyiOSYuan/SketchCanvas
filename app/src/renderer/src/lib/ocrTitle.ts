/** 识别结果怎么落：写入 / 只给提示 / 什么也不做。 */
export type OcrPlan =
  | { action: 'write'; title: string }
  | { action: 'suggest'; title: string }
  | { action: 'none' };

/** 页面 title 为空 → 写入；已填且与识别结果不同 → 提示替换；相同或没识别到 → 不动。 */
export function planOcrTitle(current: unknown, recognized: string | null): OcrPlan {
  const rec = (recognized ?? '').trim();
  if (!rec) return { action: 'none' };
  const cur = typeof current === 'string' ? current.trim() : '';
  if (!cur) return { action: 'write', title: rec };
  if (cur === rec) return { action: 'none' };
  return { action: 'suggest', title: rec };
}

export interface OcrApplyDeps {
  /** 识别（失败返回 null） */
  recognize: () => Promise<string | null>;
  /** 页面还在吗（识别期间可能被删 / 改名） */
  exists: () => boolean;
  getTitle: () => unknown;
  /** 写入 title（走 commit，单独一步历史） */
  write: (title: string) => void;
  suggest: (title: string) => void;
}

/** 后台识别并按 planOcrTitle 落地；返回实际动作。 */
export async function applyOcrTitle(d: OcrApplyDeps): Promise<OcrPlan['action']> {
  let rec: string | null = null;
  try { rec = await d.recognize(); } catch { rec = null; }
  if (!d.exists()) return 'none';
  const plan = planOcrTitle(d.getTitle(), rec);
  if (plan.action === 'write') d.write(plan.title);
  else if (plan.action === 'suggest') d.suggest(plan.title);
  return plan.action;
}
