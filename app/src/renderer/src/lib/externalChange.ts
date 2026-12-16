export type ExternalAction = 'ignore' | 'reload' | 'ask';

/**
 * spec.yaml 被外部改动时怎么办。
 * known = 画布最后一次读到 / 写出的磁盘内容；current = 画布内存里的文本。
 * 内容和 known 一样（含自己保存引起的通知）或和内存一样：忽略；没有未保存改动：直接重载；有：问用户。
 */
export function decideExternal(args: { disk: string | null; known: string; current: string; dirty: boolean }): ExternalAction {
  const { disk, known, current, dirty } = args;
  if (disk === null || disk === known || disk === current) return 'ignore';
  return dirty ? 'ask' : 'reload';
}
