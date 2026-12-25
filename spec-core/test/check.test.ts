import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { buildCheckContext, checkSpec, checkSpecFile, parseWhen } from '../src/check.js';
import { mkdirSync, mkdtempSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { parseApiDoc } from '../src/apidoc.js';
import { fileURLToPath } from 'node:url';
import { existsSync } from 'node:fs';
import { filterSections, parseTests } from '../src/tests.js';

const apiDoc = parseApiDoc(readFileSync(new URL('./fixtures/api.md', import.meta.url), 'utf8'));
const allTests = parseTests(readFileSync(new URL('./fixtures/tests.md', import.meta.url), 'utf8'));

function base(): any {
  return {
    version: 1,
    module: { name: 'm', repo: '.', dir: 'd', prefix: 'P' },
    screens: [
      {
        id: 'A', title: 'A', kind: 'form', draft: 'none', design: 'direct', note: 'n',
        apis: [{ ref: 2, endpoint: 'judge.do', params: { material: 1, num: 2 }, unused: ['passed', 'mode', 'extra'], branches: ['page'] }],
        states: { error: 'x' },
        on: { back: 'keep', return_from_child: 'keep' },
      },
      { id: 'B', title: 'B', kind: 'form', draft: 'none', design: 'direct', note: 'n', apis: 'none', on: { back: 'keep' } },
    ],
    links: [
      { from: 'A', trigger: '失焦', when: 'page=W39', action: 'push', to: 'B' },
      { from: 'A', trigger: '失焦', when: 'page=AK39', action: 'stay' },
      { from: 'A', trigger: '失焦', when: 'page 为空', action: 'stay' },
    ],
  };
}
const run = (spec: any, extra = {}) => checkSpec(spec, { apiDoc, ...extra });
const has = (fs: any[], id: string, level?: string) => fs.some((f) => f.id === id && (!level || f.level === level));

test('parseWhen', () => {
  assert.deepEqual(parseWhen('page=AD76 且 passed=false'), [['page', 'AD76'], ['passed', 'false']]);
  assert.deepEqual(parseWhen('page 为空'), [['page', 'null']]);
  assert.deepEqual(parseWhen('page=null'), [['page', 'null']]);
});

test('S04 漏一个码报错，写进 ignore 不报，ignore * 全部放行', () => {
  const s04 = run(base()).filter((f) => f.id === 'S04');
  assert.equal(s04.length, 1);
  assert.match(s04[0].message, /BF2/);
  const spec = base();
  spec.screens[0].apis[0].ignore = [{ value: 'BF2', reason: '不自动打开（用户）' }];
  assert.equal(run(spec).some((f) => f.id === 'S04'), false);
  const star = base();
  star.links = [];
  star.screens[0].apis[0].ignore = [{ value: '*', reason: '子页总是 popTo（用户）' }];
  assert.equal(run(star).some((f) => f.id === 'S04'), false);
  star.screens[0].apis[0].ignore = [{ value: '*' }];
  assert.ok(has(run(star), 'S13', 'error'));
});

test('S04 只检查声明的字段：字符串 / {field, values} / 声明但无取值 / 未声明只出 info', () => {
  const api = (spec: any) => spec.screens[0].apis[0];
  // 字符串声明：base 已声明 page，漏 BF2
  assert.equal(run(base()).filter((f) => f.id === 'S04' && f.level === 'error').length, 1);
  // {field, values}：values 优先于文档
  const v = base();
  api(v).branches = [{ field: 'page', values: ['W39'] }];
  assert.equal(run(v).filter((f) => f.id === 'S04' && f.level === 'error').length, 0);
  api(v).branches = [{ field: 'page', values: ['W39', 'ZZ9'] }];
  const e = run(v).filter((f) => f.id === 'S04' && f.level === 'error');
  assert.equal(e.length, 1);
  assert.match(e[0].message, /ZZ9/);
  // 声明了字段，文档没列取值（passed 说明里没有码）、也没写 values -> error
  const n = base();
  api(n).branches = ['passed'];
  const ne = run(n).filter((f) => f.id === 'S04' && f.level === 'error');
  assert.equal(ne.length, 1);
  assert.match(ne[0].message, /passed.*未列出取值/);
  api(n).branches = [{ field: 'passed', values: ['true', 'false'] }];
  assert.equal(run(n).filter((f) => f.id === 'S04' && f.level === 'error').length, 2);
  // 未声明：不报 error，只在 info 里提示疑似跳转字段
  const u = base();
  delete api(u).branches;
  const us = run(u).filter((f) => f.id === 'S04');
  assert.equal(us.filter((f) => f.level === 'error').length, 0);
  assert.equal(us.length, 1);
  assert.equal(us[0].level, 'info');
  assert.match(us[0].message, /A：judge\.do 的 page 像是决定跳转（取值 W39、AK39、BF2、null），如果是，在 branches 里声明/);
});

test('三道门：门外 error 降为 info 并带前缀；warn 不受影响', () => {
  const spec = base();
  delete spec.screens[0].on.back;             // S05 -> code 门
  // A 有接口但没写 states.loading → S06 -> code 门
  delete spec.screens[1].apis;                // S02 -> design 门
  spec.screens[0].tests = ['T01'];            // S08 -> accept 门（T02 / T03 未挂）
  const errs = (g: any) => checkSpec(spec, { apiDoc, tests: allTests }, { gate: g }).filter((f) => f.level === 'error');
  const ids = (g: any) => [...new Set(errs(g).map((f) => f.id))].sort();
  assert.deepEqual(ids('design'), ['S02', 'S04']);
  assert.deepEqual(ids('code'), ['S02', 'S04', 'S05', 'S06']);
  assert.deepEqual(ids('accept'), ['S02', 'S04', 'S05', 'S06', 'S08']);
  assert.equal(errs('design').length < errs('code').length && errs('code').length < errs('accept').length, true);
  assert.deepEqual(checkSpec(spec, { apiDoc, tests: allTests }).map((f) => f.message), checkSpec(spec, { apiDoc, tests: allTests }, { gate: 'accept' }).map((f) => f.message));
  const d = checkSpec(spec, { apiDoc, tests: allTests }, { gate: 'design' });
  assert.ok(d.some((f) => f.id === 'S05' && f.level === 'info' && f.message.startsWith('留到 code 门：')));
  assert.ok(d.some((f) => f.id === 'S08' && f.level === 'info' && f.message.startsWith('留到 accept 门：')));
  const c = checkSpec(spec, { apiDoc, tests: allTests }, { gate: 'code' });
  assert.ok(c.some((f) => f.id === 'S08' && f.level === 'info' && f.message.startsWith('留到 accept 门：')));
  // warn 与 S12 blocks: all 不降级
  const w = base();
  w.screens[0].open = [{ q: '问', blocks: 'all' }, { q: '问2', blocks: ['B'] }];
  const wd = checkSpec(w, { apiDoc }, { gate: 'design' });
  assert.ok(wd.some((f) => f.id === 'S12' && f.level === 'error'));
  assert.ok(wd.some((f) => f.id === 'S12' && f.level === 'warn'));
});

test('screen.title 缺省不报 error，出一条 info', () => {
  const spec = base();
  delete spec.screens[1].title;
  const fs = run(spec);
  assert.equal(fs.some((f) => f.id === 'S01' && f.level === 'error'), false);
  assert.ok(fs.some((f) => f.id === 'S01' && f.level === 'info' && f.screen === 'B' && /模块名/.test(f.message)));
});

test('接口文档没给出入参表 / 返回表：S15 / S16 跳过并出 info', () => {
  const bare = parseApiDoc('# 1、只有路径\n\n- /x/bare.do\n');
  const spec = base();
  spec.screens[0].apis = [{ endpoint: 'bare.do' }];
  const fs = checkSpec(spec, { apiDoc: bare });
  assert.equal(fs.some((f) => ['S15', 'S16'].includes(f.id) && f.level !== 'info'), false);
  assert.ok(fs.some((f) => f.id === 'S15' && /文档未给出/.test(f.message)));
  assert.ok(fs.some((f) => f.id === 'S16' && /文档未给出/.test(f.message)));
  assert.ok(fs.some((f) => f.id === 'S03' && /请求方式 文档未给出/.test(f.message)));
  // 声明了分支但文档无返回表、也没写 values -> error；写了 values 则放行
  spec.screens[0].apis[0].branches = ['status'];
  assert.ok(has(checkSpec(spec, { apiDoc: bare }), 'S04', 'error'));
});

test('S13 ignore 无原因', () => {
  const spec = base();
  spec.screens[0].apis[0].ignore = [{ value: 'BF2' }];
  assert.ok(has(run(spec), 'S13', 'error'));
});

test('S03 info 请求方式；ref 与 endpoint 不一致报错', () => {
  assert.ok(run(base()).some((f) => f.id === 'S03' && f.level === 'info' && /JSON/.test(f.message)));
  const spec = base();
  spec.screens[0].apis[0].endpoint = 'getList.do';
  assert.ok(has(run(spec), 'S03', 'error'));
});

test('S05 缺 back / return_from_child', () => {
  const spec = base();
  delete spec.screens[0].on.back;
  delete spec.screens[0].on.return_from_child;
  assert.equal(run(spec).filter((f) => f.id === 'S05').length, 2);
});

test('S01 link.to 不存在', () => {
  const spec = base();
  spec.links[0].to = 'Nope';
  assert.ok(has(run(spec), 'S01', 'error'));
});

test('S02 缺 apis', () => {
  const spec = base();
  delete spec.screens[1].apis;
  assert.ok(has(run(spec), 'S02', 'error'));
});

test('S08 未挂测试报错，tests_sections 过滤生效，区间展开', () => {
  const spec = base();
  spec.screens[0].tests = ['T01'];
  const all = run(spec, { tests: allTests }).filter((f) => f.id === 'S08');
  assert.deepEqual(all.map((f) => /T0[23]/.exec(f.message)![0]).sort(), ['T02', 'T03']);
  const sub = filterSections(allTests, ['便签']);
  assert.equal(run(spec, { tests: sub }).filter((f) => f.id === 'S08').length, 1);
  spec.module.tests_skip = [{ id: 'T02', reason: '不做' }];
  assert.equal(run(spec, { tests: sub }).some((f) => f.id === 'S08'), false);
  const rng = base();
  rng.screens[0].tests = ['T01-T02'];
  assert.equal(run(rng, { tests: sub }).some((f) => f.id === 'S08'), false);
  const rng2 = base();
  rng2.module.tests_skip = [{ id: 'T01-T03', reason: '不做' }];
  assert.equal(run(rng2, { tests: allTests }).some((f) => f.id === 'S08'), false);
});

test('文件读不到：报 error，其余照跑', () => {
  const b = base();
  delete b.screens[1].apis;
  const fs = checkSpec(b, { apiDoc: null, apiDocPath: '/x/api.md', tests: null, testsPath: '/x/t.md' });
  assert.ok(fs.some((f) => f.id === 'S19' && /接口文档不存在：\/x\/api\.md/.test(f.message)));
  assert.ok(fs.some((f) => f.id === 'S08' && /源文件不存在/.test(f.message)));
  assert.ok(has(fs, 'S02', 'error'));
});

test('S06 / S07 / S09 / S12 / S14', () => {
  const spec = base();
  spec.screens[0].kind = 'swiftui';          // 有接口的 swiftui 页：缺 loading + empty
  spec.screens[0].messages = [{ component: 'bogus', text: '' }];
  spec.screens[0].inputs = [{ field: 'f', rules: ['judge_on_blur'] }];
  spec.screens[1].inputs = [{ field: 'g', rules: ['judge_on_blur'] }];
  spec.screens[0].open = [{ q: '问题', blocks: 'all' }];
  spec.flows = [{ id: 'f', screens: ['A'], state: [{ key: 'k' }], interrupts: [{ id: 'i' }], exit: [{ api: 'nope.do' }] }];
  const fs = run(spec);
  assert.equal(fs.filter((f) => f.id === 'S06' && f.screen === 'A').length, 2);
  assert.equal(fs.some((f) => f.id === 'S06' && f.screen === 'B'), false); // apis: none 不要求状态
  assert.equal(fs.filter((f) => f.id === 'S07').length, 2);
  assert.equal(fs.filter((f) => f.id === 'S09').length, 4);
  assert.ok(has(fs, 'S12', 'error'));
  assert.ok(fs.some((f) => f.id === 'S14' && f.screen === 'B'));
  assert.equal(fs.some((f) => f.id === 'S14' && f.screen === 'A'), false);
});

test('S10 popTo 非上游 warn；returns 缺 via warn', () => {
  const spec = base();
  spec.links.push({ from: 'B', trigger: '返回', action: 'popTo', to: 'A', returns: { data: 'x' } });
  spec.module.entries = [{ from: 'X', to: 'A' }];
  assert.equal(run(spec).some((f) => f.id === 'S10' && /popTo/.test(f.message)), false);
  spec.links.push({ from: 'A', trigger: 't', action: 'popTo', to: 'B' });
  assert.ok(run(spec).some((f) => f.id === 'S10' && /popTo B/.test(f.message)));
  assert.ok(run(spec).some((f) => f.id === 'S10' && /缺 via/.test(f.message)));
});

test('S11 找不到类 warn，超时 info', () => {
  const spec = base();
  spec.module.entries = [{ from: 'Foo', to: 'A' }, { from: 'Bar', to: 'A' }];
  const fs = run(spec, { classes: { Foo: false, Bar: undefined } });
  assert.ok(fs.some((f) => f.id === 'S11' && f.level === 'warn'));
  assert.ok(fs.some((f) => f.id === 'S11' && f.level === 'info'));
});

test('S15 未说明用途的返回字段；嵌套行与 data 跳过；uses / unused / flows 文本都算', () => {
  const spec = base();
  spec.screens[0].apis[0].unused = ['passed'];
  let s15 = run(spec).filter((f) => f.id === 'S15');
  assert.equal(s15.length, 1);
  assert.equal(s15[0].level, 'warn');
  assert.match(s15[0].message, /mode、extra/);
  assert.doesNotMatch(s15[0].message, /page|candidates|data/);
  spec.screens[0].apis[0].uses = { mode: '显示' };
  spec.flows = [{ id: 'f', screens: ['A'], state: [{ key: 'k', start: 'extra 非空', show_on: 'A' }] }];
  assert.equal(run(spec).filter((f) => f.id === 'S15').length, 0);
});

test('S15：ignore 里不带 field 的 * 整段交给别处不报；带 field 的仍报', () => {
  const spec = base();
  spec.screens[0].apis[0].unused = ['passed'];
  assert.equal(run(spec).filter((f) => f.id === 'S15').length, 1);
  spec.screens[0].apis[0].ignore = [{ value: '*', reason: '交给 B 处理（用户）' }];
  assert.equal(run(spec).filter((f) => f.id === 'S15').length, 0);
  spec.screens[0].apis[0].ignore = [{ value: '*', field: 'page', reason: '只管 page 分支（用户）' }];
  assert.equal(run(spec).filter((f) => f.id === 'S15').length, 1);
});

test('S15 数组响应：[].x 当作 x', () => {
  const spec = base();
  spec.screens[0].apis = [{ ref: 3, params: { list: [] }, uses: { id: '行' } }];
  const s15 = run(spec).filter((f) => f.id === 'S15');
  assert.equal(s15.length, 1);
  assert.match(s15[0].message, /name/);
  assert.doesNotMatch(s15[0].message, /\[\]|id、/);
});

test('S16 必填入参缺失；嵌套入参只看顶层名', () => {
  const spec = base();
  spec.screens[0].apis[0].params = { material: 1 };
  const s16 = run(spec).filter((f) => f.id === 'S16');
  assert.equal(s16.length, 1);
  assert.equal(s16[0].level, 'error');
  assert.match(s16[0].message, /num/);
  assert.doesNotMatch(s16[0].message, /supplier/);
  const nested = base();
  nested.screens[0].apis = [{ ref: 3, params: {}, unused: ['id', 'name'] }];
  const n = run(nested).filter((f) => f.id === 'S16');
  assert.equal(n.length, 1);
  assert.match(n[0].message, /list/);
  assert.equal((n[0].message.match(/list/g) ?? []).length, 1);
  nested.screens[0].apis[0].params = { list: '行' };
  assert.equal(run(nested).some((f) => f.id === 'S16'), false);
});

test('checkSpecFile：读 yaml 夹具', () => {
  const { findings } = checkSpecFile(fileURLToPath(new URL('./fixtures/spec.yaml', import.meta.url)));
  assert.equal(findings.filter((f) => f.level === 'error').length, 0);
});

test('checkSpecFile：文件不存在', () => {
  assert.equal(checkSpecFile('/nonexistent/spec.yaml').findings[0].level, 'error');
});

const exampleDir = fileURLToPath(new URL('../../examples/demo/', import.meta.url));
test('demo 示例包：三道门都 0 error', () => {
  for (const gate of ['design', 'code', 'accept'] as const) {
    const { findings } = checkSpecFile(`${exampleDir}spec.yaml`, { gate });
    assert.equal(findings.filter((f) => f.level === 'error').length, 0, gate);
  }
});

test('S01 screen.dir：相对路径、不含 ..；目录不存在只出 info', () => {
  const ok = base();
  ok.screens[1].dir = 'Modules/我的请求/便签';
  assert.equal(run(ok).some((f) => f.id === 'S01' && f.level === 'error'), false);
  for (const bad of ['/abs/dir', '../x', 'a/../b', '~/x']) {
    const s = base();
    s.screens[1].dir = bad;
    assert.ok(run(s).some((f) => f.id === 'S01' && f.level === 'error' && f.screen === 'B' && /dir/.test(f.message)), bad);
  }
  const missing = run(ok, { repoExists: true, dirExists: () => false });
  assert.ok(missing.some((f) => f.id === 'S01' && f.level === 'info' && /将新建目录/.test(f.message)));
  assert.equal(missing.some((f) => /将新建目录/.test(f.message) && f.level !== 'info'), false);
  const noRepo = run(ok, { repoExists: false, dirExists: () => false });
  assert.equal(noRepo.some((f) => /将新建目录/.test(f.message)), false);
});

const gatesSample = fileURLToPath(new URL('../../examples/demo/spec.yaml', import.meta.url));
test('checkSpecFileGates 与逐门 checkSpecFile 结果一致', async () => {
  const { checkSpecFileGates, checkSpecFile: one } = await import('../src/check.js');
  const p = gatesSample;
  const all = checkSpecFileGates(p);
  for (const g of ['design', 'code', 'accept'] as const) {
    assert.deepEqual(all.findings[g], one(p, { gate: g }).findings);
  }
});

test('kind 只能是 swiftui / form', () => {
  const spec = base();
  spec.screens[1].kind = 'list';
  assert.ok(run(spec).some((f) => f.id === 'S01' && f.screen === 'B' && /kind/.test(f.message)));
});

test('S01：页面还叫 PageN 报 error，Page / PageList / MyPage1 不报', () => {
  const mk = (id: string) => { const s = base(); s.screens[1].id = id; s.links = []; s.screens[0].apis = 'none'; return run(s); };
  const hit = (fs: any[]) => fs.some((f) => f.id === 'S01' && f.level === 'error' && /页面还没起名/.test(f.message));
  assert.ok(hit(mk('Page1')));
  assert.ok(hit(mk('Page20')));
  for (const ok of ['Page', 'PageList', 'MyPage1']) assert.ok(!hit(mk(ok)), ok);
  const f = mk('Page2').find((x) => /页面还没起名/.test(x.message))!;
  assert.match(f.message, /GFPPage2/);
});

test('S01：module.dir 已有 .swift 代码 -> warn；没有或 repo 不存在不报', () => {
  const root = mkdtempSync(join(tmpdir(), 'sa-repo-'));
  try {
    mkdirSync(join(root, 'd', 'sub'), { recursive: true });
    const spec = () => { const s = base(); s.module.repo = root; return s; };
    const ctx = (r: string) => ({
      repoExists: existsSync(r),
      dirHasSwift: (rel: string) => hasSwiftProbe(join(r, rel)),
    });
    const warn = (fs: any[]) => fs.some((f) => f.id === 'S01' && f.level === 'warn' && /已有代码/.test(f.message));
    assert.ok(!warn(run(spec(), ctx(root))));
    writeFileSync(join(root, 'd', 'sub', 'A.swift'), '');
    assert.ok(warn(run(spec(), ctx(root))));
    assert.ok(warn(checkSpec(spec(), { apiDoc, ...ctx(root) }, { gate: 'design' })));
    assert.ok(!warn(run(spec(), { repoExists: false, dirHasSwift: () => true })));
  } finally { rmSync(root, { recursive: true, force: true }); }
});

test('buildCheckContext：dirHasSwift 只看真实 .swift 文件', () => {
  const root = mkdtempSync(join(tmpdir(), 'sa-repo-'));
  try {
    mkdirSync(join(root, 'd'), { recursive: true });
    writeFileSync(join(root, 'd', 'a.txt'), '');
    const raw = { ...base(), module: { name: 'm', repo: root, dir: 'd', prefix: 'P' } };
    assert.equal(buildCheckContext(raw, root).dirHasSwift!('d'), false);
    mkdirSync(join(root, 'd', 'x'));
    writeFileSync(join(root, 'd', 'x', 'B.swift'), '');
    assert.equal(buildCheckContext(raw, root).dirHasSwift!('d'), true);
    assert.equal(buildCheckContext(raw, root).dirHasSwift!('nope'), false);
  } finally { rmSync(root, { recursive: true, force: true }); }
});

test('S01 附图 / 总览图：存在、不存在、不在 drafts/ 下', () => {
  const raw = base();
  raw.module.overviews = ['drafts/overview/a.png', 'x/b.png', 'drafts/overview/gone.png'];
  raw.screens[0].attachments = ['drafts/notes/a-1.png', 'drafts/notes/gone.png', '/abs/c.png'];
  const have = new Set(['drafts/overview/a.png', 'drafts/notes/a-1.png']);
  const msgs = checkSpec(raw, { fileExists: (p) => have.has(p) }).filter((f) => f.id === 'S01' && f.level === 'warn').map((f) => f.message);
  assert.deepEqual(msgs.sort(), [
    'A：附图不存在：drafts/notes/gone.png',
    'A：附图不在 drafts/ 下：/abs/c.png',
    '总览图不存在：drafts/overview/gone.png',
    '总览图不在 drafts/ 下：x/b.png',
  ].sort());
});

function hasSwiftProbe(dir: string): boolean {
  try {
    return readdirSync(dir, { withFileTypes: true }).some((e) => (e.isFile() && e.name.endsWith('.swift')) || (e.isDirectory() && hasSwiftProbe(join(dir, e.name))));
  } catch { return false; }
}

test('S07：转述式文案报错，原文 / 按清单 / 接口返回不报', () => {
  const texts = (ts: string[]) => {
    const sp = base();
    sp.screens[0].messages = ts.map((text) => ({ when: 'x', component: 'toast', text }));
    return run(sp).filter((f) => f.id === 'S07' && f.level === 'error');
  };
  const bad = texts(['见 MainInput.messages', '同上', '参考上一页', '如上']);
  assert.equal(bad.length, 4);
  assert.match(bad[0].message, /是转述/);
  assert.equal(texts(['按清单 T26 原文', '接口返回的 branchTitle 原文（按接口）', '提交成功', '同步失败，请重试', '接口错误信息']).length, 0);
  const sp = base();
  sp.links[0].message = { component: 'toast', text: '见 A.messages' };
  assert.ok(run(sp).some((f) => f.id === 'S07' && /转述/.test(f.message)));
});
