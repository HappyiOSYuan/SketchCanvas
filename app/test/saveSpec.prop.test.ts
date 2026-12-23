import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import { Document, isMap, isScalar, isSeq, parse, visit } from 'yaml';
import { SpecSaveError, saveSpec } from '../src/main/saveSpec';
import type { SpecPatch, YamlPath } from '../src/main/saveSpec';

const cfg = { seed: 20261222, numRuns: 500 };

const STR = ['a', '页面', 'a: b', '# x', '', 'true', '1', 'a\nb', 'a\nb\n', 'x\n\ny', "it's", 'x #c', 'a, b', '[x]', '{y}', '- z', '-', '? q', 'null', '后 ', '---', '.inf', '  缩\n进', '&a', '*b', 'k:', 'x\r\ny'];
const KEYS = ['k', 'm', '键', 'a b', 'to', '1', 'true', 'a: b', '# h'];
const scalar = fc.oneof({ weight: 6, arbitrary: fc.constantFrom(...STR) }, { weight: 1, arbitrary: fc.constantFrom<unknown>(3, -1.5, true, null) });
const { node } = fc.letrec<{ node: unknown }>((tie) => ({
  node: fc.oneof(
    { maxDepth: 3, depthSize: 'small' },
    scalar,
    fc.array(tie('node'), { maxLength: 3 }),
    fc.uniqueArray(fc.tuple(fc.constantFrom(...KEYS), tie('node')), { maxLength: 3, selector: (e) => e[0] }).map((e) => Object.fromEntries(e)),
  ),
}));
const rootArb = fc.record({ module: node, screens: node, links: node }, { requiredKeys: ['module'] });

function prng(seed: number) {
  let s = seed >>> 0;
  return (p: number) => {
    s = (s + 0x6d2b79f5) >>> 0;
    let t = Math.imul(s ^ (s >>> 15), s | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 2 ** 32 < p;
  };
}

/** 同一份数据的各种写法：块式 / 流式 / 混合、注释、空行、`key:`、缩进、CRLF、末尾无换行 */
function render(data: unknown, seed: number): string {
  const ch = prng(seed);
  const flowRate = [0, 0, 1, 0.35][seed % 4];
  const d = new Document(data, { aliasDuplicateObjects: false });
  let c = 0;
  visit(d, {
    Node(key, n) {
      if (key === 'key') return;
      if (isMap(n) || isSeq(n)) { if (n !== d.contents && ch(flowRate)) n.flow = true; }
      else if (isScalar(n) && typeof n.value === 'string' && ch(0.4)) n.type = ch(0.5) ? 'BLOCK_LITERAL' : ch(0.5) ? 'BLOCK_FOLDED' : 'QUOTE_SINGLE';
      if (ch(0.12)) n.commentBefore = ` 前${c++}`;
      if (ch(0.12)) n.comment = ` 后${c++}`;
      if (ch(0.06)) n.spaceBefore = true;
    },
  });
  let t = d.toString({ lineWidth: 0, indentSeq: ch(0.6), indent: ch(0.3) ? 4 : 2, nullStr: ch(0.3) ? '' : 'null' });
  if (ch(0.25)) t = t.replace(/\n+$/, '');
  if (ch(0.05)) t = t.replace(/\n/g, '\r\n');
  return t;
}

/** 写法要能原样读回来才算数 */
const textArb = fc
  .tuple(rootArb, fc.nat())
  .map(([data, seed]) => ({ data: data as unknown, text: render(data, seed) }))
  .filter(({ data, text }) => {
    try { return JSON.stringify(parse(text, { logLevel: 'error' })) === JSON.stringify(data); } catch { return false; }
  });

type Tree = Record<string | number, unknown>;
const paths = (v: unknown, at: YamlPath = []): YamlPath[] => {
  if (!v || typeof v !== 'object') return at.length ? [at] : [];
  const kids = Array.isArray(v) ? v.map((x, i) => paths(x, [...at, i])) : Object.entries(v).map(([k, x]) => paths(x, [...at, k]));
  return [...(at.length ? [at] : []), ...kids.flat()];
};
const get = (v: unknown, p: YamlPath) => p.reduce((c, k) => (c as Tree)?.[k], v);

interface Op { kind: 'set' | 'del' | 'add'; at: number; value: unknown; key: number }
const opArb: fc.Arbitrary<Op> = fc.record({ kind: fc.constantFrom('set' as const, 'del' as const, 'add' as const), at: fc.nat(), value: node, key: fc.nat({ max: 2 }) });

/** 在当前数据上造一个合法补丁，返回补丁和改完应有的数据 */
function patchOf(data: unknown, op: Op): { patch: SpecPatch; next: unknown } | null {
  const all = paths(data);
  if (!all.length) return null;
  const next = structuredClone(data);
  const path = all[op.at % all.length];
  const parent = get(next, path.slice(0, -1)) as Tree;
  const last = path[path.length - 1];
  if (op.kind === 'set') { parent[last] = op.value; return { patch: { path, value: op.value }, next }; }
  if (op.kind === 'del') {
    if (Array.isArray(parent)) parent.splice(Number(last), 1);
    else delete parent[last];
    return { patch: { op: 'delete', path }, next };
  }
  const target = parent[last];
  if (!target || typeof target !== 'object') return null;
  if (Array.isArray(target)) {
    target.push(op.value);
    return { patch: { path: [...path, target.length - 1], value: op.value }, next };
  }
  const k = `新${op.key}`;
  (target as Tree)[k] = op.value;
  return { patch: { path: [...path, k], value: op.value }, next };
}

function run(data: unknown, ops: Op[]) {
  const patches: SpecPatch[] = [];
  for (const op of ops) {
    const r = patchOf(data, op);
    if (r) { patches.push(r.patch); data = r.next; }
  }
  return { patches, data };
}

/** short 的行是否是 long 删掉一段连续的行得到的 */
function removedOneBlock(long: string[], short: string[]): boolean {
  let a = 0;
  while (a < short.length && long[a] === short[a]) a++;
  let b = 0;
  while (b < short.length - a && long[long.length - 1 - b] === short[short.length - 1 - b]) b++;
  return a + b >= short.length;
}

describe('saveSpec 属性', () => {
  it('任意写法 + 任意补丁序列：读回来 = 在对象上做同样修改', () => {
    fc.assert(fc.property(textArb, fc.array(opArb, { minLength: 1, maxLength: 4 }), ({ data, text }, ops) => {
      const r = run(data, ops);
      expect(parse(saveSpec(text, r.patches), { logLevel: 'error' })).toEqual(r.data);
    }), cfg);
  });

  it('批量一次写 = 逐个写，逐字相同', () => {
    const one_ = fc.record({ at: fc.nat(), value: scalar, del: fc.boolean() });
    fc.assert(fc.property(textArb, fc.array(one_, { minLength: 2, maxLength: 7 }), ({ data, text }, ops) => {
      const all = paths(data);
      fc.pre(all.length > 0);
      // 删除排在改值后面、下标从大到小（和画布删页的补丁一样）
      const picked = ops.map((o) => ({ ...o, path: all[o.at % all.length] }));
      const dels = picked.filter((o) => o.del).sort((a, b) => b.at % all.length - (a.at % all.length));
      const patches: SpecPatch[] = [
        ...picked.filter((o) => !o.del).map((o) => ({ path: o.path, value: o.value })),
        ...dels.map((o) => ({ op: 'delete' as const, path: o.path })),
      ];
      let one: string;
      try { one = patches.reduce((t, p) => saveSpec(t, [p]), text); } catch { fc.pre(false); return; }
      expect(saveSpec(text, patches)).toBe(one);
    }), cfg);
  });

  // 手写常见的块状写法：每行都带注释，未碰到的行必须逐字还在
  const word = fc.constantFrom('a', '页面', 'x y', '12');
  const item = fc.record({ k: word, m: fc.array(word, { minLength: 1, maxLength: 3 }), n: word });
  const blockArb = fc.array(item, { minLength: 2, maxLength: 4 }).map((items) => ({
    data: { l: items, z: 'end' },
    text: ['l:', ...items.flatMap((it, i) => [`  # 第 ${i} 项`, `  - k: ${it.k}   # k${i}`, `    m:   # m${i}`, ...it.m.map((x, j) => `      - ${x} # ${i}.${j}`), `    n: |`, `      ${it.n}`]), 'z: end', ''].join('\n'),
  }));

  it('删任意一处：原文只少一段连续的行（首键则「- 」挪给下一键）', () => {
    fc.assert(fc.property(blockArb, fc.nat(), ({ data, text }, at) => {
      const all = paths(data);
      const path = all[at % all.length];
      const out = saveSpec(text, [{ op: 'delete', path }]);
      const before = text.split('\n');
      const after = out.split('\n');
      const unit = (s: string) => s.replace(/^([ \t]*)(- )?/, '');
      if (path.length === 3 && path[2] === 'k') expect(removedOneBlock(before.map(unit), after.map(unit))).toBe(true);
      else if ((get(data, path.slice(0, -1)) as unknown[]).length !== 1) expect(removedOneBlock(before, after)).toBe(true);
      else expect(before.filter((l) => !after.includes(l)).length).toBeLessThanOrEqual(2); // 删空：键行变 []，项行去掉
      expect(out.match(/# 第/g)?.length ?? 0).toBeGreaterThanOrEqual(path.length === 1 ? 0 : data.l.length - 1);
    }), cfg);
  });

  it('块列表末尾追加：原有的行一行不变、不并行；逐项删光变 [] 且下一个键还在自己那一行', () => {
    fc.assert(fc.property(blockArb, word, fc.boolean(), (b, v, newline) => {
      const text = newline ? b.text : b.text.replace(/\n$/, '');
      const added = saveSpec(text, [{ path: ['l', 0, 'm', b.data.l[0].m.length], value: v }]);
      expect(removedOneBlock(added.split('\n'), text.split('\n'))).toBe(true);
      expect(added.split('\n')).toHaveLength(text.split('\n').length + 1);
      let t = text;
      for (let i = b.data.l.length - 1; i >= 0; i--) t = saveSpec(t, [{ op: 'delete', path: ['l', i] }]);
      expect(parse(t)).toEqual({ l: [], z: 'end' });
      expect(t).toMatch(/^l: \[\]$/m);
      expect(t).toMatch(/^z: end$/m);
    }), cfg);
  });

  it('任意多行文字写进去再读回来不丢，改了再改回也不丢', () => {
    const multi = fc.array(fc.string({ unit: 'grapheme', maxLength: 8 }), { minLength: 1, maxLength: 4 }).map((l) => l.join('\n'));
    const src = fc.constantFrom('a:\n  t: x  # c\n  u: 1\n', 'a:\n  t: |\n    old\n  u: 1\n', 'a: { t: x, u: 1 }\n', 'a:\n  u: 1\n  t: >-\n    old');
    fc.assert(fc.property(src, multi, multi, (text, x, y) => {
      const one = saveSpec(text, [{ path: ['a', 't'], value: x }]);
      expect(parse(one)).toEqual({ a: { t: x, u: 1 } });
      expect(parse(saveSpec(one, [{ path: ['a', 't'], value: y }]))).toEqual({ a: { t: y, u: 1 } });
    }), cfg);
  });

  it('锚点 / 复杂键这类写法：要么写对，要么抛 SpecSaveError，绝不写坏或改到别处', () => {
    const weird = fc.constantFrom(
      'a: &x\n  k: 1\nb: *x\n', 'a: &x v\nb: *x\nc: 2\n', 'l:\n  - &i { k: 1 }\n  - *i\n', '? [a, b]\n: 1\nc: 2\n', '? k\n: v\nc: 2\n',
      'a: !!str 1\nb: 2\n', '- &q k: 1\n  m: 2\n', 'a: &x\n  - 1\nb: *x\n', '{ a: &x [1], b: *x }\n', '1: a\ntrue: b\n~: c\n',
    );
    fc.assert(fc.property(weird, opArb, (text, op) => {
      // 独立拷贝：别名指向的对象拆开，才是「只改这一处」的标准答案
      const data = JSON.parse(JSON.stringify(parse(text, { logLevel: 'error' }))) as unknown;
      const r = patchOf(data, op);
      fc.pre(r !== null);
      try {
        expect(parse(saveSpec(text, [r!.patch]), { logLevel: 'error' })).toEqual(r!.next);
      } catch (e) {
        expect(e).toBeInstanceOf(SpecSaveError);
      }
    }), cfg);
  });
});
