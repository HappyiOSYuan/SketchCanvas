import type { Finding } from './types.js';
import type { TestSuggestion } from './suggest.js';

const LABEL = { error: '错误', warn: '警告', info: '事实（文档推导）' } as const;

export function summarize(findings: Finding[]) {
  const c = { error: 0, warn: 0, info: 0 };
  for (const f of findings) c[f.level]++;
  return c;
}

export function renderReport(findings: Finding[], title = '就绪检查报告', suggestions?: TestSuggestion[], headerLines: string[] = []): string {
  const s = summarize(findings);
  const lines = [`# ${title}`, '', `错误 ${s.error} · 警告 ${s.warn} · 事实 ${s.info} —— ${s.error ? '未就绪，先补错误' : '可以开工'}`, ''];
  for (const h of headerLines) lines.push(h, '');
  const groups = new Map<string, Finding[]>();
  for (const f of findings) {
    const k = f.screen ?? '';
    if (!groups.has(k)) groups.set(k, []);
    groups.get(k)!.push(f);
  }
  const keys = [...groups.keys()].sort((a, b) => (a === '' ? -1 : b === '' ? 1 : 0));
  for (const k of keys) {
    lines.push(`## ${k === '' ? '模块 / 流程' : k}`, '');
    for (const level of ['error', 'warn', 'info'] as const) {
      const fs = groups.get(k)!.filter((f) => f.level === level);
      if (!fs.length) continue;
      lines.push(`### ${LABEL[level]}`, '');
      for (const f of fs) lines.push(`- [${f.id}] ${f.message}`);
      lines.push('');
    }
  }
  if (findings.length === 0) lines.push('没有任何发现。', '');
  if (suggestions) {
    lines.push('## 建议挂载（S08 未挂的测试条目）', '');
    if (suggestions.length === 0) lines.push('没有未挂的条目。', '');
    else {
      lines.push('| 测试 | 建议页面 | 依据 |', '|---|---|---|');
      for (const g of suggestions) {
        lines.push(`| ${g.testId} | ${g.screen ?? '（无建议）'} | ${g.screen ? g.reasons.join('；').replace(/\|/g, '/') : '低于阈值或并列，不硬猜'} |`);
      }
      lines.push('');
    }
  }
  return lines.join('\n');
}
