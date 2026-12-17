import type { Screen } from './types.js';

export type Kind = 'swiftui' | 'form' | 'jlybase';

/** trunk 现有约定的默认状态文案（原文照用）。默认值不是用户确认过的内容，就绪检查会出 info 提醒。 */
export const DEFAULT_STATES: Record<'loading' | 'empty' | 'error', string> = {
  loading: '默认：skeleton（骨架屏，不用 HUD）',
  empty: '默认：工程空态插图 jly_empty_data + 接口 message',
  error: '默认：工程出错插图 jly_empty_error + 接口错误信息；无网络用 jly_no_network',
};

const DEFAULT_SWIPE = 'same_as_back';

/** 新页面：只填必需字段；apis 不写，让 S02 继续提醒用户明确「有哪些接口 / none」。 */
export function newScreen(input: { id: string; title?: string; kind?: Kind; draft?: string }): Screen {
  const screen: Screen = {
    id: input.id,
    title: input.title ?? input.id,
    kind: input.kind ?? 'swiftui',
    draft: input.draft ?? `drafts/${input.id}.png`,
    design: 'direct',
  };
  return applyDefaults(screen).screen;
}

/** 只填空缺字段，不覆盖已有值；返回新对象，filled 列出填了哪些（如 "states.loading"）。 */
export function applyDefaults(screen: Screen): { screen: Screen; filled: string[] } {
  const filled: string[] = [];
  const out: Screen = { ...screen, states: { ...(screen.states ?? {}) }, on: { ...(screen.on ?? {}) } };
  const blank = (v: unknown) => v === undefined || v === null || (typeof v === 'string' && v.trim() === '');
  for (const k of ['loading', 'empty', 'error'] as const) {
    if (blank(out.states![k])) { out.states![k] = DEFAULT_STATES[k]; filled.push(`states.${k}`); }
  }
  if (blank(out.on!.swipe)) { out.on!.swipe = DEFAULT_SWIPE; filled.push('on.swipe'); }
  return { screen: out, filled };
}
