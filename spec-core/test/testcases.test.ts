import test from 'node:test';
import assert from 'node:assert/strict';
import { cpSync, existsSync, mkdtempSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { createHash } from 'node:crypto';
import { parse } from 'yaml';
import { parseApiDoc } from '../src/apidoc.js';
import { buildTestCases, diffCases, manualLabel, renderTestsMd } from '../src/testcases.js';
import type { TestCase } from '../src/testcases.js';

const apiDoc = parseApiDoc(readFileSync(new URL('./fixtures/api.md', import.meta.url), 'utf8'));
const demoDir = fileURLToPath(new URL('../../examples/demo/', import.meta.url));

function base(): any {
  return {
    version: 1,
    module: { name: 'm', repo: '.', dir: 'd', prefix: 'P' },
    screens: [
      {
        id: 'A', title: 'A', kind: 'form', draft: 'none', design: 'direct', note: 'n',
        apis: [{ ref: 2, endpoint: 'judge.do', when: '失焦', params: { material: 1, num: 2 }, unused: ['passed', 'mode', 'extra'], branches: ['page'] }],
        states: { error: 'x' },
        on: { back: 'keep', return_from_child: 'keep' },
      },
      { id: 'B', title: 'B', kind: 'form', draft: 'none', design: 'direct', note: 'n', apis: 'none', on: { back: 'keep' } },
    ],
    links: [
      { from: 'A', trigger: '失焦', when: 'page=W39', action: 'push', to: 'B' },
      { from: 'A', trigger: '失焦', when: 'page=AK39', action: 'stay', message: { component: 'inline_red', text: '请先选择' } },
      { from: 'A', trigger: '失焦', when: 'page 为空', action: 'stay' },
    ],
  };
}
const build = (s: any) => buildTestCases(s, apiDoc);
const ofKind = (cs: TestCase[], k: string) => cs.filter((c) => c.kind === k);

test('demo：重跑完全相同；插页面 / 连线不改原有 id', () => {
  const spec = parse(readFileSync(demoDir + 'spec.yaml', 'utf8'));
  const doc = parseApiDoc(readFileSync(demoDir + 'api.md', 'utf8'));
  const a = buildTestCases(spec, doc);
  const b = buildTestCases(spec, doc);
  assert.equal(JSON.stringify(a), JSON.stringify(b));
  const sp2 = JSON.parse(JSON.stringify(spec));
  sp2.screens.unshift({ id: 'Extra', title: 'E', kind: 'form', draft: 'none', design: 'direct', apis: 'none', on: { back: 'keep' } });
  sp2.links.unshift({ from: 'Extra', trigger: 'x', action: 'push', to: 'NoteList' });
  const c = buildTestCases(sp2, doc);
  assert.deepEqual(c.cases.map((x) => x.id).sort(), a.cases.map((x) => x.id).sort());
  assert.ok(a.cases.some((x) => x.kind === 'params'));
});

test('branches + ignore', () => {
  const sp = base();
  sp.screens[0].apis[0].ignore = [{ value: 'BF2', reason: '不自动打开（用户）' }];
  const br = ofKind(build(sp).cases, 'branch');
  assert.equal(br.length, 4);
  const w = br.find((c) => (c.given.response as any).page === 'W39')!;
  assert.deepEqual(w.expect, { action: 'push', to: 'B' });
  const ak = br.find((c) => (c.given.response as any).page === 'AK39')!;
  assert.deepEqual(ak.expect.message, { component: 'inline_red', text: '请先选择' });
  const nul = br.find((c) => (c.given.response as any).page === null)!;
  assert.equal(nul.expect.action, 'stay');
  assert.match(nul.title, /为空/);
  const bf = br.find((c) => (c.given.response as any).page === 'BF2')!;
  assert.equal(bf.expect.navigate, false);
  assert.equal(bf.expect.reason, '不自动打开（用户）');
});

test('S16 必填参数；默认 / 待确认的 param 不进 paramKeys', () => {
  const sp = base();
  sp.screens[0].apis[0].params = { material: '选中的便签', num: '默认：1', supplier: '待确认' };
  const set = build(sp);
  const p = ofKind(set.cases, 'params')[0];
  assert.deepEqual(p.expect.paramKeys, ['material']);
  assert.deepEqual(p.expect.required, ['material']);
  assert.ok(set.manual.some((m) => /num/.test(m.what) && /待确认/.test(m.what)));
  assert.ok(set.manual.some((m) => /supplier/.test(m.what)));
  const ok = ofKind(build(base()).cases, 'params')[0];
  assert.deepEqual(ok.expect.required, ['material', 'num']);
});

test('带 when 的 message 生成；无 when / 待确认不生成', () => {
  const sp = base();
  sp.screens[0].messages = [
    { when: '提交失败', component: 'top_failed', text: '提交失败' },
    { component: 'toast', text: '已保存' },
    { when: '超时', component: 'toast', text: '待确认文案' },
  ];
  const set = build(sp);
  const ms = ofKind(set.cases, 'message').filter((c) => c.source.startsWith('screens'));
  assert.equal(ms.length, 1);
  assert.deepEqual(ms[0].expect, { component: 'top_failed', text: '提交失败' });
  assert.ok(set.manual.some((m) => /无条件提示/.test(m.what)));
  assert.ok(set.manual.some((m) => /待确认，未生成/.test(m.what)));
});

test('integer 规则；right_align 进人工检查', () => {
  const sp = base();
  sp.screens[0].inputs = [{ field: '数量', rules: ['integer', 'right_align'] }];
  const set = build(sp);
  const inp = ofKind(set.cases, 'input');
  const valid = (v: string) => inp.find((c) => (c.given as any).value === v)!.expect.valid;
  assert.equal(valid('12'), true);
  assert.equal(valid('0'), true);
  assert.equal(valid('1.5'), false);
  assert.equal(valid('-'), false);
  assert.equal(valid('abc'), false);
  assert.equal(inp.length, 5);
  assert.ok(set.manual.some((m) => /right_align/.test(m.what)));
});

test('未声明 branches 的疑似跳转字段不生成', () => {
  const sp = base();
  delete sp.screens[0].apis[0].branches;
  assert.equal(ofKind(build(sp).cases, 'branch').length, 0);
});

test('flow：两种句式 4 例；其他句式进人工检查', () => {
  const sp = base();
  sp.flows = [{ id: 'f', screens: ['A', 'B'], state: [
    { key: 'countdown', start: 's', show_on: 'A', rule: '剩余 ≤ 60 秒才显示「还剩 X 秒」，最后 10 秒变红' },
    { key: 'other', start: 's', show_on: 'A', rule: '每次保存后重置' },
  ] }];
  const set = build(sp);
  const fl = ofKind(set.cases, 'flow');
  assert.equal(fl.length, 4);
  const at = (n: number, k: string) => fl.find((c) => (c.given as any).remaining === n && k in c.expect)!.expect[k];
  assert.equal(at(61, 'visible'), false);
  assert.equal(at(60, 'visible'), true);
  assert.equal(at(10, 'red'), true);
  assert.equal(at(11, 'red'), false);
  assert.ok(set.manual.some((m) => /每次保存后重置/.test(m.what)));
});

test('diffCases：新增 / 变化 / 删掉', () => {
  const mk = (id: string, e: Record<string, unknown>): TestCase => ({ id, screen: 'A', kind: 'message', title: id, given: {}, expect: e, source: 's' });
  const prev = { version: 1 as const, cases: [mk('a', { x: 1 }), mk('b', {}), mk('c', {})], manual: [] };
  const next = { version: 1 as const, cases: [mk('a', { x: 2 }), mk('b', {}), mk('d', {})], manual: [] };
  assert.deepEqual(diffCases(prev, next), { added: ['d'], changed: ['a'], removed: ['c'] });
  const md = renderTestsMd(next, diffCases(prev, next), { prev });
  assert.match(md, /## 与上次相比/);
  assert.match(md, /删掉：c/);
});

test('plan-cli 端到端：重跑无变化', () => {
  const tmp = mkdtempSync(join(tmpdir(), 'tc-'));
  cpSync(demoDir, join(tmp, 'demo'), { recursive: true });
  const run = () => spawnSync(process.execPath, ['--import', 'tsx', 'src/plan-cli.ts', join(tmp, 'demo/spec.yaml'), '--out-dir', join(tmp, 'plan')], { cwd: fileURLToPath(new URL('..', import.meta.url)), encoding: 'utf8' });
  const r1 = run();
  const j1 = readFileSync(join(tmp, 'plan/tests.json'), 'utf8');
  const r2 = run();
  const j2 = readFileSync(join(tmp, 'plan/tests.json'), 'utf8');
  assert.match(r1.stdout, /测试用例 \d+ 条/);
  assert.match(r2.stdout, /新增 0 · 变化 0 · 删掉 0/);
  assert.equal(j1, j2);
  assert.match(readFileSync(join(tmp, 'plan/plan.md'), 'utf8'), /测试用例：plan\/tests\.md/);
});

function manualMd(mutate: (sp: any) => void): { md: string; before: string; after: string } {
  const sp = base();
  sp.screens = ['A', 'B', 'C', 'D'].map((id) => ({ id, title: id, kind: 'form', draft: 'none', design: 'direct', note: 'n', apis: 'none', on: { back: 'keep' } }));
  sp.links = [];
  mutate(sp);
  const set = build(sp);
  return { md: renderTestsMd(set, undefined, { hasApiDoc: true } as any), before: JSON.stringify(set), after: JSON.stringify(build(sp)) };
}

test('人工检查：相同条目合并成一行', () => {
  const { md } = manualMd(() => {});
  assert.match(md, /^- 返回直接回上一页，不调接口、不撤销：A、B、C、D（4 页）$/m);
  assert.doesNotMatch(md, /on\.back：keep/);
});

test('人工检查：默认 states 合并', () => {
  const { md } = manualMd((sp) => {
    sp.screens[0].states = { loading: '默认：skeleton（骨架屏，不用 HUD）', empty: '默认：工程空态插图 jly_empty_data + 接口 message', error: '默认：工程出错插图 jly_empty_error + 接口错误信息；无网络用 jly_no_network' };
    sp.screens[1].states = JSON.parse(JSON.stringify(sp.screens[0].states));
  });
  assert.match(md, /^- states 都用默认（骨架屏 \/ 工程空态 \/ 出错插图）：A、B（2 页）$/m);
});

test('人工检查：带说明的单列；相同说明合并', () => {
  const { md } = manualMd((sp) => {
    sp.screens[0].on.back = 'keep: 回到打开编辑的页面';
    sp.screens[1].on.back = 'keep: 直接返回';
    sp.screens[2].on.back = 'keep: 直接返回';
  });
  assert.match(md, /^- A：on\.back：keep: 回到打开编辑的页面（screens\[0\]\.on\.back）$/m);
  assert.match(md, /^- on\.back：keep: 直接返回：B、C（2 页）$/m);
  assert.match(md, /^- 返回直接回上一页，不调接口、不撤销：D$|^- D：返回直接回上一页，不调接口、不撤销（/m);
});

test('manualLabel；tests.json 不受渲染影响', () => {
  assert.equal(manualLabel('on.return_from_child：refresh'), '从子页回来刷新');
  assert.equal(manualLabel('on.confirm：n/a'), 'on.confirm 不适用');
  assert.equal(manualLabel('on.swipe：same_as_back'), '侧滑同返回');
  assert.equal(manualLabel('on.back：n/a: 模块根'), 'on.back：n/a: 模块根');
  const { before, after } = manualMd(() => {});
  assert.equal(before, after);
  assert.equal(JSON.parse(before).manual.length, 4);
});

test('check --no-write：不写 report.md 和锁；不带则都写；与 --accept-api-doc 互斥', () => {
  const cwd = fileURLToPath(new URL('..', import.meta.url));
  const tmp = mkdtempSync(join(tmpdir(), 'nw-'));
  cpSync(demoDir, join(tmp, 'demo'), { recursive: true });
  const spec = join(tmp, 'demo/spec.yaml');
  const run = (...a: string[]) => spawnSync(process.execPath, ['--import', 'tsx', 'src/cli.ts', spec, ...a], { cwd, encoding: 'utf8' });
  const r1 = run('--no-write');
  assert.match(r1.stdout, /接口文档：/);
  assert.ok(!existsSync(join(tmp, 'demo/report.md')));
  assert.ok(!existsSync(join(tmp, 'demo/api_doc.lock.json')));
  const r2 = run('--no-write', '--accept-api-doc');
  assert.equal(r2.status, 2);
  assert.match(r2.stderr, /不能同时用/);
  run();
  assert.ok(existsSync(join(tmp, 'demo/report.md')));
  assert.ok(existsSync(join(tmp, 'demo/api_doc.lock.json')));
});

test('反向用例：success=0 → 1 正 1 反；正向 id 不变', () => {
  const sp = base();
  sp.screens[0].messages = [
    { when: 'success=0', component: 'toast', text: '提交失败' },
    { when: '提交失败', component: 'top_failed', text: '提交失败' },
  ];
  const ms = ofKind(build(sp).cases, 'message').filter((c) => c.source.startsWith('screens'));
  assert.equal(ms.length, 3);
  const neg = ms.filter((c) => c.expect.notShown);
  assert.equal(neg.length, 1);
  assert.equal(neg[0].given.when, 'success=1');
  assert.deepEqual(neg[0].expect, { notShown: { component: 'toast', text: '提交失败' } });
  assert.equal(neg[0].title, 'success≠0 时不出「提交失败」');
  assert.ok(ms.some((c) => c.id === 'A_message_' + sha('top_failed|提交失败')));
  assert.ok(ms.some((c) => c.id === 'A_message_' + sha('toast|success=0')));
  assert.ok(neg[0].id.startsWith('A_message_') && neg[0].id === 'A_message_' + sha('toast|success=0|not|success'));
  assert.match(renderTestsMd(build(sp)), /提示（反向）/);
});

test('反向用例：两个条件 → 2 条反向；自由文本 when → 无反向；null → 非空', () => {
  const sp = base();
  sp.screens[0].messages = [
    { when: 'page=E78 且 passed=false', component: 'toast', text: 'x' },
    { when: '超过一分钟', component: 'toast', text: 'y' },
    { when: 'name 为空', component: 'toast', text: 'z' },
  ];
  const ms = ofKind(build(sp).cases, 'message').filter((c) => c.source.startsWith('screens'));
  const neg = ms.filter((c) => c.expect.notShown);
  assert.equal(neg.length, 3);
  const whens = neg.map((c) => c.given.when).sort();
  assert.deepEqual(whens, ['name 非空', 'page=E78 且 passed=true', 'page=非 E78 且 passed=false'].sort());
  assert.ok(!neg.some((c) => (c.expect.notShown as any).text === 'y'));
});

function sha(k: string) { return createHash('sha1').update(k).digest('hex').slice(0, 6); }
