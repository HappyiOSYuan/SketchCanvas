import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import { Document, parse } from 'yaml';
import { saveSpec } from '../src/main/saveSpec';
import type { Spec } from '../src/shared/api';
import { cleanLink, removeScreenPatches, renameScreenPatches, replaceLinkPatches, variantIdsOf } from '../src/renderer/src/lib/specEdit';
import { formatTrigger, parseTrigger } from '../src/renderer/src/lib/trigger';

const cfg = { seed: 20261222, numRuns: 200 };

/** 页面 id 用带定界的形式，残留检查时不会和别的字符串混 */
const ID = ['P_A', 'P_B', 'P_C', 'P_D'];
const id = fc.constantFrom(...ID);
const ids = fc.array(id, { maxLength: 3 });
const opt = <T,>(a: fc.Arbitrary<T>) => fc.option(a, { nil: undefined });

const specArb = fc
  .record({
    variantOf: fc.array(opt(id), { minLength: 4, maxLength: 4 }),
    blocks: fc.array(opt(fc.oneof(id, ids)), { minLength: 4, maxLength: 4 }),
    links: fc.array(fc.record({ from: id, to: id }), { maxLength: 4 }),
    entries: fc.array(id, { maxLength: 3 }),
    flows: fc.array(fc.record({ screens: ids, show: fc.array(opt(id), { maxLength: 3 }), then: fc.array(id, { maxLength: 2 }) }), { maxLength: 2 }),
    notes: fc.array(fc.record({ screens: opt(ids), lands: opt(fc.array(id, { maxLength: 3 })) }), { maxLength: 3 }),
    block: fc.boolean(),
  })
  .map((r) => {
    const spec = {
      version: 1,
      module: {
        name: 'm',
        entries: r.entries.map((to) => ({ to })),
        notes: r.notes.map((n, i) => ({ id: `N${i}`, text: 't', ...(n.screens ? { screens: n.screens } : {}), ...(n.lands ? { lands: n.lands.map((screen) => ({ screen, field: 'on' })) } : {}) })),
      },
      screens: ID.map((x, i) => ({
        id: x,
        // 展示页只能指向非展示页（多层是 S18 的 error）
        ...(r.variantOf[i] && r.variantOf[i] !== x && !r.variantOf[ID.indexOf(r.variantOf[i]!)] ? { variant_of: r.variantOf[i] } : {}),
        ...(r.blocks[i] !== undefined ? { open: [{ q: '?', blocks: r.blocks[i] }] } : {}),
      })),
      links: r.links.map((l) => ({ ...l, trigger: 't', action: 'push' })),
      flows: r.flows.map((f, i) => ({
        id: `F${i}`,
        screens: f.screens,
        state: f.show.map((s, k) => ({ key: `k${k}`, ...(s ? { show_on: s } : {}) })),
        interrupts: f.then.map((to, k) => ({ id: `I${k}`, then: { action: 'push', to } })),
      })),
    };
    const text = new Document(spec, { aliasDuplicateObjects: false }).toString({ collectionStyle: r.block ? 'block' : 'any' });
    return { spec: spec as unknown as Spec, text };
  });

/** 所有值等于 want 的字段路径 */
function refs(v: unknown, want: Set<string>, at = ''): string[] {
  if (typeof v === 'string') return want.has(v) ? [at] : [];
  if (!v || typeof v !== 'object') return [];
  return Object.entries(v).flatMap(([k, x]) => refs(x, want, `${at}.${k}`));
}
const count = (v: unknown, x: string) => refs(v, new Set([x])).length;

describe('改名 / 删页属性', () => {
  it('改名后旧 id 在任何引用位置零残留，引用条数原样挪到新 id', () => {
    fc.assert(fc.property(specArb, id, ({ spec, text }, old) => {
      const out = parse(saveSpec(text, renameScreenPatches(spec, old, 'P_NEW'))) as Spec;
      expect(refs(out, new Set([old]))).toEqual([]);
      expect(count(out, 'P_NEW')).toBe(count(spec, old));
    }), cfg);
  });

  it('删页后除 interrupts.then.to 外零残留；别的页面的引用一个不少；不留没有值的键', () => {
    fc.assert(fc.property(specArb, id, ({ spec, text }, victim) => {
      const gone = new Set([victim, ...variantIdsOf(spec, victim)]);
      const out = parse(saveSpec(text, removeScreenPatches(spec, victim))) as Spec;
      expect(refs(out, gone).filter((p) => !/^\.flows\.\d+\.interrupts\.\d+\.then\.to$/.test(p))).toEqual([]);
      expect(out.flows?.map((f) => f.interrupts) ?? []).toEqual(spec.flows?.map((f) => f.interrupts) ?? []);
      expect(refs(out, new Set(['__none__']))).toEqual([]);
      expect(JSON.stringify(out)).not.toContain(':null');
      for (const keep of ID.filter((x) => !gone.has(x))) {
        const lost = [...(spec.links ?? []).filter((l) => (gone.has(l.from) || gone.has(l.to!)) && (l.from === keep || l.to === keep))];
        const own = count(spec.screens.filter((s) => gone.has(s.id)), keep);
        expect(count(out, keep)).toBeGreaterThanOrEqual(count(spec, keep) - own - lost.length);
      }
    }), cfg);
  });
});

describe('连线文字与触发', () => {
  const free = fc.tuple(fc.string({ unit: 'grapheme', maxLength: 10 }), fc.constantFrom('', ' ', '  ')).map(([a, b]) => `x${a}${b}`);

  it('逐字输入的连线文字（含末尾空格）写回后一字不差', () => {
    fc.assert(fc.property(free, free, fc.boolean(), (trigger, when, block) => {
      const link = { from: 'A', trigger, when, action: 'push', to: 'B' };
      const text = block ? 'links:\n  - from: A\n    trigger: t\n    action: push\n    to: B\n' : 'links:\n  - { from: A, trigger: t, action: push, to: B }\n';
      expect((parse(saveSpec(text, replaceLinkPatches(0, link))) as Spec).links![0]).toEqual(cleanLink(link));
      expect(cleanLink(link).trigger).toBe(trigger);
    }), cfg);
  });

  const name = fc.string({ unit: fc.constantFrom('点', '击', '数', '量', '失', '焦', '行', '返', '回', '导', '航', '栏', '「', '」', '或', '+', ' ', 'a'), maxLength: 6 });

  it('任意字符串：解析再拼回逐字还原', () => {
    fc.assert(fc.property(name, (s) => {
      const p = parseTrigger(s);
      if (s !== '') expect(formatTrigger(p.kind, p.name, p.rowPart)).toBe(s);
    }), { ...cfg, numRuns: 500 });
  });

  it('任意合法输入框名（含以「点」开头的）的失焦都认成失焦', () => {
    fc.assert(fc.property(name.map((s) => s.replace(/[「」或+]/g, '').trim()).filter((s) => s !== ''), fc.boolean(), (n, dian) => {
      const field = dian ? `点${n}` : n;
      expect(parseTrigger(formatTrigger('blur', field))).toEqual({ kind: 'blur', name: field });
    }), cfg);
  });
});
