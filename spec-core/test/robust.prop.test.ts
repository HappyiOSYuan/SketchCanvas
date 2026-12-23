import test from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, lstatSync, mkdirSync, mkdtempSync, realpathSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, sep } from 'node:path';
import fc from 'fast-check';
import { buildCheckContext, checkGates } from '../src/check.js';
import { parseApiDoc, parseWhen } from '../src/apidoc.js';
import { buildTestCases, manualLabel, renderTestsMd } from '../src/testcases.js';
import { buildPlan } from '../src/plan.js';
import { analyzeNotes } from '../src/notes.js';
import { suggestTests } from '../src/suggest.js';
import { extractObjcTypes, extractSwiftTypes, safeRepoPath } from '../src/load.js';
import { spec as anySpec } from './spec.arb.js';

const opts = { seed: 20261222, numRuns: 300 };
const present = (p: string) => { try { lstatSync(p); return true; } catch { return false; } };

// ---------- 任意形状
const KEYS = ['version', 'module', 'screens', 'links', 'flows', 'id', 'from', 'to', 'apis', 'on', 'states', 'notes', 'entries', 'trigger', 'when', 'message', 'messages', 'rules', 'inputs', 'calc', 'display', 'open', 'exit', 'interrupts', 'state', 'ignore', 'branches', 'values', 'field', 'tests', 'tests_skip', 'code', 'lands', 'action', 'attachments', 'existing', 'file', 'class', 'change', 'note', 'variant_of', 'ref', 'endpoint', 'pending', 'params', 'pass', 'text', 'component', 'examples', 'given', 'expect', 'name', 'repo', 'dir', 'prefix', 'sources', 'api_doc', 'tests_sections', 'draft', 'kind', 'prompts', 'do', 'services', 'overviews', 'decisions', 'image', 'skip', 'rule', 'key', 'show_on', 'toString', 'valueOf', '__proto__', 'constructor'];
const { any } = fc.letrec<{ any: unknown; leaf: unknown; obj: unknown }>((tie) => ({
  leaf: fc.constantFrom<unknown>(null, undefined, true, 0, 1, '', 'A', 'none', 'x.do', 'a=1', '.', 'page', '*', 'T1'),
  obj: fc.array(fc.tuple(fc.constantFrom(...KEYS), tie('any')), { maxLength: 6 }).map((e) => Object.fromEntries(e)),
  any: fc.oneof({ depthSize: 'small', withCrossShrink: true }, tie('leaf'), tie('obj'), fc.array(tie('any'), { maxLength: 3 })),
}));
const item = fc.oneof(any, fc.array(fc.tuple(fc.constantFrom(...KEYS), any), { minLength: 3, maxLength: 14 }).map((e) => Object.fromEntries(e)));
const wild = fc.oneof(any, fc.record({
  version: any, module: item,
  screens: fc.array(fc.oneof(item, fc.tuple(item, any).map(([a, apis]) => ({ ...(a as object), id: 'A', apis: [apis] }))), { maxLength: 3 }),
  links: fc.array(fc.oneof(item, item.map((l) => ({ from: 'A', ...(l as object) }))), { maxLength: 3 }), flows: fc.array(item, { maxLength: 2 }),
}, { requiredKeys: [] }));

const apiDoc = parseApiDoc('### 1. a\n- /a/x.do\n| 参数 | 必填 | 说明 |\n|---|---|---|\n| id | 是 | |\n返回\n| 参数 | 说明 |\n|---|---|\n| page | 跳转 `W1` `W2` |\n');

test('任意形状的 spec：检查 / 用例 / 计划 / 说明分析都不抛异常', () => {
  fc.assert(fc.property(wild, (w) => {
    const s = w as any;
    checkGates(s, { apiDoc, repoExists: true, tests: [{ id: 'T1', text: '「x」', section: 's' }] });
    renderTestsMd(buildTestCases(s, apiDoc));
    buildPlan(s, { apiDoc });
    analyzeNotes(s);
  }), { ...opts, numRuns: 500 });
});

// 字段写全的需求包：在任意几个位置换成任意值，专打「某个字段形状不对」
const FULL = {
  version: 1,
  module: {
    name: 'm', repo: '/nonexistent', dir: 'd', prefix: 'P', overviews: ['drafts/o.png'], services: ['S'], sources: { api_doc: 'a.md', tests: 't.md', tests_sections: ['s'] },
    entries: [{ from: 'Z', to: 'A', trigger: 't' }], tests_skip: [{ id: 'T3', reason: 'r' }],
    notes: [{ id: '1', text: 'G7 说明', screens: ['A'], image: 'drafts/n.png', lands: [{ screen: 'A', field: 'on' }], manual: 'm' }, { id: '2', text: 'x', skip: { kind: 'background', reason: 'r' } }],
  },
  screens: [
    {
      id: 'A', code: 'G7', title: 'a', kind: 'form', draft: 'drafts/a.png', design: 'direct', attachments: ['drafts/x.png'], prompts: { do: ['d'], dont: ['n'] },
      apis: [{ ref: 1, endpoint: 'x.do', when: '失焦', params: { id: 'i' }, uses: { data: 'u' }, unused: ['z'], branches: ['page', { field: 'page', values: ['W1', 'W2'] }], ignore: [{ value: 'W2', field: 'page', reason: 'r' }] }, { pending: 'p', branches: [{ field: 'f', values: ['1'] }] }],
      inputs: [{ field: 'n', rules: ['integer', 'judge_on_blur', 'skip_same_value'] }], messages: [{ when: 'a=1', component: 'toast', text: 'x', note: '1' }, { component: 'hud', text: 'y' }],
      display: [{ kind: 'sort', target: 't', examples: [{ given: {}, expect: {} }] }, { kind: 'default', target: 'u', value: 'v' }], calc: [{ name: 'c', inputs: { a: 'b' }, output: 'o', examples: [{ given: { a: 1 }, expect: { b: 2 } }] }],
      states: { loading: 'l', empty: 'e', error: 'r' }, on: { back: 'keep', confirm: 'clear', return_from_child: 'refresh' }, tests: ['T1'], tests_skip: [{ id: 'T2' }], open: [{ q: 'q', blocks: ['B'] }],
    },
    { id: 'B', existing: { file: 'a.swift', class: 'X', change: 'modify' }, note: 'n' },
    { id: 'V', variant_of: 'A', when: 'w', draft: 'none', messages: [{ when: 'a=2', component: 'toast', text: 'z' }], prompts: { do: ['d'] } },
  ],
  links: [{ from: 'A', trigger: '确定', when: 'page=W1', action: 'push', to: 'B', message: { component: 'toast', text: 'm' }, pass: { a: 'b' }, returns: { via: 'v', data: 'd' }, deviation: { reason: 'r' } }, { from: 'V', trigger: 't', action: 'popTo', to: 'A' }],
  flows: [{ id: 'f', screens: ['A', 'B'], state: [{ key: 'k', start: 's', show_on: 'A', rule: '最后 5 秒变红' }], interrupts: [{ id: 'i', when: 'w', message: { component: 'alert', text: 't' }, then: { action: 'push', to: 'A' } }], exit: [{ trigger: 't', api: 'x.do' }] }],
  decisions: [{ about: 'a', text: 't', source: 's' }],
};
const cyclic: Record<string, unknown> = { id: 'c' };
cyclic.self = cyclic;
const BAD: unknown[] = [null, 0, 7, true, '', 'x', [], {}, [null], [1], { toString: 1 }, [{ toString: null, valueOf: 1 }], { id: { toString: 1 } }, cyclic, [cyclic]];
const junk = fc.oneof(fc.constantFrom(...BAD), any);

function paths(v: unknown, at: (string | number)[] = []): (string | number)[][] {
  if (typeof v !== 'object' || v === null) return [];
  return Object.entries(v).flatMap(([k, x]) => [[...at, k], ...paths(x, [...at, k])]);
}
const ALL = paths(FULL);
function damage(edits: [number, unknown][]) {
  const s = structuredClone(FULL) as any;
  for (const [i, v] of edits) {
    let o = s;
    for (const k of ALL[i].slice(0, -1)) o = o?.[k];
    if (typeof o === 'object' && o !== null) o[ALL[i].at(-1)!] = v;
  }
  return s;
}
const broken = fc.array(fc.tuple(fc.nat(ALL.length - 1), junk), { minLength: 1, maxLength: 4 }).map(damage);

const everything = (s: any) => {
  checkGates(s, { apiDoc, repoExists: true, tests: [{ id: 'T1', text: '「确定」', section: '确定' }] });
  renderTestsMd(buildTestCases(s, apiDoc));
  buildPlan(s, { apiDoc });
  analyzeNotes(s);
};
test('写全的需求包里逐个字段换成每种典型坏值都不抛异常', () => {
  ALL.forEach((path, i) => BAD.forEach((v) => {
    try { everything(damage([[i, v]])); } catch (e) { assert.fail(`${path.join('.')} = ${String(v === cyclic ? 'cyclic' : JSON.stringify(v === BAD.at(-1) ? '[cyclic]' : v))}: ${(e as Error).message}`); }
  }));
});

test('写全的需求包里任意字段换成任意值：检查 / 用例 / 计划 / 说明分析都不抛异常', () => {
  fc.assert(fc.property(broken, everything), { ...opts, numRuns: 500 });
});

test('任意形状的 spec：读引用的文档不抛异常（含指到目录、sections 不是列表）', () => {
  const dir = mkdtempSync(join(tmpdir(), 'sc-ctx-'));
  try {
    writeFileSync(join(dir, 'f.md'), '## 待审核测试描述（iOS）\n### s\n- [ ] **T1** x\n');
    const source = fc.oneof(fc.constantFrom<unknown>('.', 'f.md', 'no.md'), any);
    const sections = fc.oneof(fc.constantFrom<unknown>('s', 1, true, { a: 1 }, [1]), any);
    fc.assert(fc.property(source, source, sections, (api_doc, tests, tests_sections) => {
      const s = { module: { repo: dir, sources: { api_doc, tests, tests_sections } } };
      checkGates(s, buildCheckContext(s, dir));
    }), opts);
    // 不是列表 = 不过滤小节（不能当成清单读不到）
    fc.assert(fc.property(fc.constantFrom<unknown>(undefined, null, 's', 1, true, { a: 1 }), (tests_sections) => {
      const got = buildCheckContext({ module: { repo: dir, sources: { tests: 'f.md', tests_sections } } }, dir);
      assert.deepEqual(got.tests?.map((t) => t.id), ['T1']);
    }), opts);
  } finally { rmSync(dir, { recursive: true, force: true }); }
});

test('任意形状的 spec：测试挂载建议不抛异常', () => {
  fc.assert(fc.property(fc.array(item, { maxLength: 3 }), (items) => {
    const screens = items.map((x) => ({ ...(x as object), id: 'A', apis: 'none', tests: [], tests_skip: [] }));
    suggestTests({ module: {}, screens, links: [] } as any, [{ id: 'T1', text: '「确定」', section: '确定' }]);
  }), opts);
});

test('when：标量按字符串处理，其余形状当作没有条件', () => {
  fc.assert(fc.property(fc.anything(), (v) => {
    const got = parseWhen(v);
    assert.deepEqual(got, ['string', 'number', 'boolean'].includes(typeof v) ? parseWhen(String(v)) : []);
  }), opts);
});

// ---------- 测试用例
test('用例：id 唯一、重跑一致', () => {
  fc.assert(fc.property(anySpec, (s) => {
    const a = buildTestCases(s as any, apiDoc);
    assert.deepEqual(buildTestCases(s as any, apiDoc), a);
    assert.equal(new Set(a.cases.map((c) => c.id)).size, a.cases.length);
  }), opts);
});

const conds = fc.uniqueArray(fc.tuple(fc.constantFrom('a', 'page', 'passed', 'x.y'), fc.constantFrom('0', '1', 'true', 'null', 'W1')), { minLength: 1, maxLength: 3, selector: (c) => c[0] });
const oneScreen = (extra: object) => ({ version: 1, module: {}, screens: [{ id: 'A', apis: 'none', ...extra }] }) as any;

test('用例：带条件的提示，每个条件都有一条只翻转它的反向用例', () => {
  fc.assert(fc.property(conds, (cs) => {
    const when = cs.map(([f, v]) => `${f}=${v}`).join(' 且 ');
    const { cases } = buildTestCases(oneScreen({ messages: [{ when, component: 'toast', text: '提示' }] }));
    const reverse = cases.filter((c) => c.expect.notShown);
    assert.equal(reverse.length, cs.length);
    cs.forEach(([f, v]) => {
      assert.ok(reverse.some((c) => {
        const parts = String(c.given.when).split(' 且 ');
        const same = cs.map(([g, w]) => (w === 'null' ? `${g} 为空` : `${g}=${w}`));
        const changed = parts.filter((p, i) => p !== same[i]);
        return changed.length === 1 && changed[0].startsWith(f) && changed[0] !== (v === 'null' ? `${f} 为空` : `${f}=${v}`);
      }), `${f} 没有反向用例`);
    });
  }), opts);
});

test('用例：推断 / 待确认的内容不生成', () => {
  const mark = fc.tuple(fc.constantFrom('默认：', '待确认', '推断', '（猜测）', 'TODO'), fc.constantFrom('甲', '')).map(([m, t]) => m + t);
  fc.assert(fc.property(mark, (m) => {
    const set = buildTestCases(oneScreen({
      messages: [{ when: 'a=1', component: 'toast', text: m }],
      apis: [{ endpoint: 'x.do', params: { id: m }, branches: [{ field: 'page', values: ['W1'] }], ignore: [{ value: 'W1', reason: m }] }],
      calc: [{ name: 'n', rule: m, examples: [{ given: {}, expect: {} }] }], display: [{ kind: 'default', target: 't', value: m }],
    }));
    assert.deepEqual(set.cases, []);
    assert.ok(set.manual.length >= 5);
  }), opts);
});

test('用例：人工检查合并后页面不丢', () => {
  const screens = fc.array(fc.record({ back: fc.constantFrom('keep', 'refresh', 'n/a', 'x'), confirm: fc.constantFrom(undefined, 'keep', 'n/a') }), { minLength: 1, maxLength: 6 });
  fc.assert(fc.property(screens, (ons) => {
    const set = buildTestCases({ version: 1, module: {}, screens: ons.map((on, i) => ({ id: `S${i}`, on })) } as any);
    const lines = renderTestsMd(set).split('## 人工检查')[1].split('\n');
    for (const m of set.manual) {
      const label = manualLabel(m.what);
      assert.ok(lines.some((l) => l.includes(label) && new RegExp(`(^- |：|、)${m.screen}(：|、|（)`).test(l)), `${m.screen} ${label}`);
    }
  }), opts);
});

test('用例：existing change: none 的页面不生成', () => {
  fc.assert(fc.property(anySpec, (s) => {
    const screens = [{ ...s.screens[0], id: 'A', existing: { file: 'a.swift', class: 'X', change: 'none' } }, ...s.screens.filter((x) => x.id !== 'A')];
    const set = buildTestCases({ ...s, screens } as any, apiDoc);
    assert.ok(set.cases.every((c) => c.screen !== 'A'));
  }), opts);
});

test('计划：展示页不进骨架命令和类名', () => {
  const ids = fc.uniqueArray(fc.constantFrom('Main', 'List', 'Edit', 'Pick'), { minLength: 1, maxLength: 4 });
  fc.assert(fc.property(ids, fc.array(fc.nat(3), { minLength: 1, maxLength: 3 }), (mains, vs) => {
    const variants = vs.map((v, i) => ({ id: `Look${i}`, variant_of: mains[v % mains.length], when: 'x' }));
    const { planMd, screens } = buildPlan({ version: 1, module: { name: 'm', repo: '/r', dir: 'd', prefix: 'P' }, screens: [...mains.map((id) => ({ id, kind: 'form' })), ...variants] } as any);
    const skeleton = planMd.split('## 2. 骨架命令')[1].split('## 2b.')[0];
    assert.doesNotMatch(skeleton, /Look\d/);
    for (const id of mains) assert.ok(skeleton.includes(`GFP${id}`));
    assert.deepEqual(Object.keys(screens).sort(), [...mains].sort());
  }), opts);
});

// ---------- 取类名
test('Swift / ObjC 取类名：class func、分类、类扩展、注释、字符串都不误报', () => {
  const name = fc.stringMatching(/^GF[A-Z][a-z]{0,5}$/);
  const swiftNoise = fc.constantFrom('  class func make() {}', '  class var x: Int { 1 }', '// class Ghost', '/* class Ghost */', '/*\nclass Ghost {}\n*/', '/**\n struct Ghost\n*/', 'let s = "/*"', 'let t = """\nclass Ghost\n"""', 'let u = "// x"', 'extension Ghost {}', '');
  const objcNoise = fc.constantFrom('@interface Ghost (Cat)', '@interface Ghost ()', '// @interface Ghost : NSObject', '/*\n@interface Ghost : NSObject\n*/', 'NSString *s = @"/*";', '@implementation Ghost', '@class Ghost;', '');
  const mix = (decl: (n: string) => string, noise: fc.Arbitrary<string>) => fc.array(fc.oneof(name.map((n) => ({ n, line: decl(n) })), noise.map((line) => ({ n: '', line }))), { maxLength: 10 });
  const check = (get: (t: string) => string[]) => (parts: { n: string; line: string }[]) => {
    assert.deepEqual(get(parts.map((p) => p.line).join('\n')), [...new Set(parts.map((p) => p.n).filter(Boolean))]);
  };
  fc.assert(fc.property(mix((n) => `final class ${n}: UIViewController {}`, swiftNoise), check(extractSwiftTypes)), opts);
  fc.assert(fc.property(mix((n) => `@interface ${n} : UIViewController`, objcNoise), check(extractObjcTypes)), opts);
});

// ---------- 路径
test('safeRepoPath：任意输入的结果都在 repo 内（含符号链接）', () => {
  const top = mkdtempSync(join(tmpdir(), 'sc-safe-'));
  try {
    const repo = join(top, 'repo');
    mkdirSync(join(repo, 'd'), { recursive: true });
    mkdirSync(join(top, 'repo-out'));
    writeFileSync(join(top, 'repo-out', 'f.swift'), '');
    writeFileSync(join(repo, 'd', 'f.swift'), '');
    symlinkSync(join(top, 'repo-out'), join(repo, 'out'));
    symlinkSync(join(top, 'repo-out', 'missing'), join(repo, 'dangling'));
    symlinkSync('..', join(repo, 'd', 'up'));
    const seg = fc.constantFrom('d', 'out', 'up', 'dangling', 'f.swift', 'new', '..', '.', '', '~', top, '\0');
    const rel = fc.oneof(fc.string(), fc.array(seg, { maxLength: 5 }).map((s) => s.join('/')));
    const realRepo = realpathSync(repo);
    const inside = (p: string) => p === realRepo || p.startsWith(realRepo + sep);
    fc.assert(fc.property(rel, (r) => {
      const got = safeRepoPath(repo, r);
      if (got === null) return;
      assert.ok(got === repo || got.startsWith(repo + sep), got);
      // 最近的已存在上级（含自身，悬空链接也算存在）必须能解析、且仍在 repo 内
      let p = got;
      while (!present(p)) p = join(p, '..');
      assert.ok(existsSync(p) && inside(realpathSync(p)), r);
    }), { ...opts, numRuns: 500 });
  } finally { rmSync(top, { recursive: true, force: true }); }
});
