import { describe, expect, it } from 'vitest';
import { parse } from 'yaml';
import { saveSpec } from '../src/main/saveSpec';
import type { Spec } from '../src/shared/api';
import { deviationExtra, deviationText, withDeviationText } from '../src/renderer/src/lib/deviation';
import { cleanLink, replaceLinkPatches } from '../src/renderer/src/lib/specEdit';

const text = `version: 1
module: { name: X, repo: ., dir: Modules/X, prefix: X }
screens:
  - { id: A, kind: form, draft: none, design: direct, apis: none }
  - { id: B, kind: form, draft: none, design: direct, apis: none }
links:
  - { from: A, trigger: 点, action: push, to: B, deviation: { text: 不走文档, reason: 用户定的, source: 2026-12-10 } }
  - { from: B, trigger: 回, action: pop, deviation: 老写法字符串 }
`;
const P = (t: string) => parse(t) as Spec;

describe('deviation 编辑后保持原形式', () => {
  it('对象形式：只换 reason，其余键原样，仍是对象', () => {
    const spec = P(text);
    const l = spec.links![0];
    expect(deviationText(l.deviation)).toBe('用户定的');
    expect(deviationExtra(l.deviation)).toBe('不走文档；2026-12-10');
    const out = saveSpec(text, replaceLinkPatches(0, cleanLink({ ...l, deviation: withDeviationText(l.deviation, '改过的原因') })));
    const dev = P(out).links![0].deviation;
    expect(typeof dev).toBe('object');
    expect(dev).toEqual({ text: '不走文档', reason: '改过的原因', source: '2026-12-10' });
    // 另一条连线不动
    expect(P(out).links![1].deviation).toBe('老写法字符串');
  });

  it('字符串形式仍是字符串', () => {
    const spec = P(text);
    const l = spec.links![1];
    const out = saveSpec(text, replaceLinkPatches(1, cleanLink({ ...l, deviation: withDeviationText(l.deviation, '新的说明') })));
    expect(P(out).links![1].deviation).toBe('新的说明');
  });

  it('对象形式没有 reason 时编辑框为空；写入后补上 reason', () => {
    const d = { text: '只有说明' };
    expect(deviationText(d)).toBe('');
    expect(withDeviationText(d, '补原因')).toEqual({ text: '只有说明', reason: '补原因' });
    expect(deviationText(undefined)).toBe('');
  });
});
