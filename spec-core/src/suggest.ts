import { expandIds } from './tests.js';
import type { TestItem } from './tests.js';
import { endpointBase } from './apidoc.js';
import type { Spec } from './types.js';
import { arr } from './util.js';

export interface TestSuggestion { testId: string; screen: string | null; score: number; reasons: string[] }

/**
 * 打分（全部是字面包含匹配，不调模型）。
 * 测试描述里引号（“…” 「…」 ‘…’ "…"）中的每段文字 q，与页面的各来源 h 双向包含（长度 >= 2）即命中：
 *   接口 endpoint 3 / 页面 title 3 / messages.text 3 / 连线 trigger 2 / inputs.field 2 / prompts.do 2
 * 小节标题（按 “/” 拆开的每一段，长度 >= 2）与本页连线 trigger、prompts.do 的双向包含：每处 1 分。
 * 每个来源每段文字只计一次最高分。总分 < THRESHOLD，或并列第一时 screen 为 null（不硬猜）。
 */
export const THRESHOLD = 2;

const QUOTE = /[“「‘"]([^”」’"]{2,})[”」’"]/g;
const hit = (a: string, b: string) => a.length >= 2 && b.length >= 2 && (a.includes(b) || b.includes(a));

export function suggestTests(spec: Spec, tests: TestItem[]): TestSuggestion[] {
  const screens = Array.isArray(spec.screens) ? spec.screens : [];
  const links = Array.isArray(spec.links) ? spec.links : [];
  const mounted = new Set<string>(expandIds([
    ...screens.flatMap((s) => s.tests ?? []),
    ...screens.flatMap((s) => (s.tests_skip ?? []).map((k) => k.id)),
    ...(spec.module?.tests_skip ?? []).map((k) => k.id),
  ]));
  const out: TestSuggestion[] = [];
  for (const t of tests) {
    if (mounted.has(t.id)) continue;
    const quotes = [...new Set([...t.text.matchAll(QUOTE)].map((m) => m[1].trim()))];
    const parts = t.section.split(/[/／]/).map((x) => x.trim()).filter((x) => x.length >= 2);
    const scored = screens.map((s) => {
      const reasons: string[] = [];
      let score = 0;
      const sources: { label: string; w: number; texts: string[] }[] = [
        { label: '接口', w: 3, texts: (Array.isArray(s.apis) ? s.apis : []).map((a) => (a.endpoint ? endpointBase(a.endpoint) : '')).filter(Boolean) },
        { label: '页面标题', w: 3, texts: [s.title ?? ''] },
        { label: '提示文案', w: 3, texts: arr<{ text: string }>(s.messages).map((m) => m?.text) },
        { label: '连线触发', w: 2, texts: links.filter((l) => l.from === s.id).map((l) => l.trigger) },
        { label: '输入项', w: 2, texts: arr<{ field: string }>(s.inputs).map((i) => i?.field) },
        { label: '页面要求', w: 2, texts: arr<string>(s.prompts?.do) },
      ];
      for (const q of quotes) {
        for (const src of sources) {
          const h = src.texts.find((x) => typeof x === 'string' && hit(q, x));
          if (h !== undefined) { score += src.w; reasons.push(`“${q}” 匹配${src.label}「${h.slice(0, 20)}」`); }
        }
      }
      for (const p of parts) {
        for (const src of sources.filter((x) => x.label === '连线触发' || x.label === '页面要求')) {
          if (src.texts.some((x) => typeof x === 'string' && hit(p, x))) { score += 1; reasons.push(`小节「${p}」匹配${src.label}`); }
        }
      }
      return { screen: s.id, score, reasons };
    }).sort((a, b) => b.score - a.score);
    const top = scored[0];
    const tie = scored.length > 1 && scored[1].score === top?.score;
    if (!top || top.score < THRESHOLD || tie) {
      out.push({ testId: t.id, screen: null, score: top?.score ?? 0, reasons: [] });
    } else {
      out.push({ testId: t.id, screen: top.screen, score: top.score, reasons: top.reasons });
    }
  }
  return out;
}
