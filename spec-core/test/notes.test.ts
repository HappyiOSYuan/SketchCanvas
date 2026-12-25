import test from 'node:test';
import assert from 'node:assert/strict';
import { resolve } from 'node:path';
import { parse, stringify } from 'yaml';
import { buildCheckContext, checkSpec } from '../src/check.js';
import { buildPlan } from '../src/plan.js';
import { buildTestCases, renderTestsMd } from '../src/testcases.js';

// 计划里的绝对路径按当前平台算（win32 带盘符、用 /）
const abs = (p: string) => resolve(p).replaceAll('\\', '/');

function spec(notes: any[] = [], screenExtra: any = {}, linkExtra: any = {}): any {
  return {
    version: 1,
    module: { name: 'Memo', repo: '/nonexistent', dir: 'Modules/Memo', prefix: 'M', entries: [{ from: 'Home', to: 'List' }], notes },
    screens: [
      { id: 'List', code: 'A12', title: 'L', kind: 'swiftui', draft: 'none', design: 'direct', note: 'n', apis: 'none', on: { back: 'keep', return_from_child: 'keep' }, ...screenExtra },
      { id: 'Detail', title: 'D', kind: 'swiftui', draft: 'none', design: 'direct', note: 'n', apis: 'none', on: { back: 'keep' } },
    ],
    links: [{ from: 'List', trigger: '点一条', action: 'push', to: 'Detail', ...linkExtra }],
  };
}
const run = (s: any, gate: 'design' | 'code' | 'accept' = 'design') => checkSpec(s, buildCheckContext(s, '/nonexistent'), { gate });
const by = (fs: any[], id: string, level?: string) => fs.filter((f) => f.id === id && (!level || f.level === level));

const calcOk = (note?: string) => ({
  name: '字数统计', inputs: { 正文: '文本' }, output: '字数', rule: '去掉空白后数字符',
  examples: [{ given: { 正文: 'ab c' }, expect: { 字数: 3 } }, { given: { 正文: '' }, expect: { 字数: 0 } }],
  ...(note ? { note } : {}),
});

test('S21：没挂的条目 → design 门 error；挂了 / scope: module / skip 带原因 → 不报', () => {
  const bad = run(spec([{ id: '1.1', text: '列表按更新时间倒序' }]));
  const e = by(bad, 'S21', 'error');
  assert.equal(e.length, 1);
  assert.match(e[0].message, /说明 1\.1 没挂到任何页面/);
  assert.match(e[0].message, /列表按更新时间倒序/);
  assert.equal(by(run(spec([{ id: '1.1', text: 'x', screens: ['List'] }])), 'S21', 'error').length, 0);
  assert.equal(by(run(spec([{ id: '1.1', text: 'x', scope: 'module' }])), 'S21', 'error').length, 0);
  assert.equal(by(run(spec([{ id: '1.1', text: 'x', skip: { kind: 'out_of_scope', reason: '本期不做' } }])), 'S21', 'error').length, 0);
});

test('S21：screens 里的页面不存在 / skip.kind 不对 → error；skip 没原因 → S13', () => {
  const fs = run(spec([{ id: '1.1', text: 'x', screens: ['Nope'] }]));
  assert.ok(fs.some((f) => f.id === 'S21' && f.level === 'error' && /Nope/.test(f.message)));
  const k = run(spec([{ id: '1.2', text: 'x', skip: { kind: 'later', reason: 'r' } }]));
  assert.ok(by(k, 'S21', 'error').some((f) => /skip\.kind/.test(f.message)));
  const r = run(spec([{ id: '1.3', text: 'x', skip: { kind: 'background', reason: ' ' } }]));
  assert.equal(by(r, 'S13', 'error').length, 1);
  assert.equal(by(r, 'S21', 'error').length, 0);
});

test('S01：条目 id 缺失 / 重复、页面 code 重复 → error', () => {
  assert.ok(by(run(spec([{ text: 'x', scope: 'module' }])), 'S01', 'error').some((f) => /缺少 id/.test(f.message)));
  assert.ok(by(run(spec([{ id: 'a', text: 'x', scope: 'module' }, { id: 'a', text: 'y', scope: 'module' }])), 'S01', 'error').some((f) => /重复/.test(f.message)));
  const s = spec();
  s.screens[1].code = 'A12';
  assert.ok(by(run(s), 'S01', 'error').some((f) => /code 重复：A12/.test(f.message)));
});

test('S21：条目里的编号等于页面 code → 自动关联（info，不报没挂）；对不上 → 一条 warn；T26 不当编号', () => {
  const fs = run(spec([{ id: '29.6', text: '归档后 A12 括号红字，B12 返回，C34 也一样；T26 按清单' }]));
  assert.equal(by(fs, 'S21', 'error').length, 0);
  const info = by(fs, 'S21', 'info');
  assert.equal(info.length, 1);
  assert.match(info[0].message, /说明 29\.6 提到 A12，自动关联到 List/);
  const w = by(fs, 'S21', 'warn');
  assert.equal(w.length, 1);
  assert.match(w[0].message, /B12、C34/);
  assert.doesNotMatch(w[0].message, /T26/);
  const t = run(spec([{ id: '2', text: '见 T26', scope: 'module' }]));
  assert.equal(by(t, 'S21', 'warn').length, 0);
});

test('S21：ocr: true → warn；画布改过（去掉 ocr）不再 warn', () => {
  assert.equal(by(run(spec([{ id: '1', text: 'x', scope: 'module', ocr: true }])), 'S21', 'warn').length, 1);
  assert.equal(by(run(spec([{ id: '1', text: 'x', scope: 'module' }])), 'S21', 'warn').length, 0);
});

test('S22：没落字段 → code 门 error，design 门降为 info；标记 / lands / manual → 不报', () => {
  const n = [{ id: '1', text: 'x', screens: ['List'] }];
  assert.equal(by(run(spec(n), 'code'), 'S22', 'error').length, 1);
  assert.equal(by(run(spec(n), 'design'), 'S22', 'error').length, 0);
  assert.equal(by(run(spec(n), 'design'), 'S22', 'info').length, 1);
  const withMsg = spec(n, { messages: [{ component: 'toast', text: '已保存', note: '1' }] });
  assert.equal(by(run(withMsg, 'code'), 'S22', 'error').length, 0);
  const withLink = spec(n, {}, { note: ['1'] });
  assert.equal(by(run(withLink, 'code'), 'S22', 'error').length, 0);
  const withLands = spec([{ id: '1', text: 'x', screens: ['List'], lands: [{ screen: 'List', field: 'states' }] }]);
  assert.equal(by(run(withLands, 'code'), 'S22', 'error').length, 0);
  const withManual = spec([{ id: '1', text: 'x', screens: ['List'], manual: '纯视觉' }]);
  assert.equal(by(run(withManual, 'code'), 'S22', 'error').length, 0);
});

test('S22：note 标记指向不存在的 id → error；calc 只有 1 个 example → error；display default 没 value → error', () => {
  const s = spec([], { messages: [{ component: 'toast', text: 't', note: 'ghost' }] });
  assert.ok(by(run(s, 'code'), 'S22', 'error').some((f) => /ghost/.test(f.message)));
  const c = spec([{ id: '1', text: 'x', screens: ['List'] }], { calc: [{ ...calcOk('1'), examples: [calcOk().examples[0]] }] });
  assert.ok(by(run(c, 'code'), 'S22', 'error').some((f) => /至少 2 个/.test(f.message)));
  const d = spec([{ id: '1', text: 'x', screens: ['List'] }], { display: [{ kind: 'default', target: '标题', note: '1' }, { kind: 'bogus', target: '', note: '1' }] });
  const msgs = by(run(d, 'code'), 'S22', 'error').map((f) => f.message).join('\n');
  assert.match(msgs, /必须写 value/);
  assert.match(msgs, /不在枚举/);
  assert.match(msgs, /缺 target/);
});

test('S22：calc 写完整、display 写对 → 通过（note 标记算落了字段）', () => {
  const s = spec([{ id: '1', text: 'x', screens: ['List'] }, { id: '2', text: 'y', screens: ['List'] }], {
    calc: [calcOk('1')], display: [{ kind: 'default', target: '标题', value: '无标题', rule: '标题为空', note: '2' }],
  });
  assert.equal(by(run(s, 'code'), 'S22', 'error').length, 0, JSON.stringify(by(run(s, 'code'), 'S22')));
});

test('展示页允许写 display，不报 S18 warn；calc 仍不允许', () => {
  const s = spec([{ id: '1', text: 'x', screens: ['List'] }], {});
  s.screens.push({ id: 'ListEmpty', variant_of: 'List', when: '没有数据', draft: 'none', note: 'n', display: [{ kind: 'default', target: '提示', value: '暂无', note: '1' }] });
  assert.equal(by(run(s, 'code'), 'S18', 'warn').length, 0);
  s.screens[2].calc = [calcOk()];
  assert.equal(by(run(s, 'code'), 'S18', 'warn').length, 1);
});

test('测试用例：calc 2 个 example → 2 条 rule 用例，source 为 notes.<id>', () => {
  const s = spec([{ id: '30.1', text: 'x', screens: ['List'] }], { calc: [calcOk('30.1')] });
  const set = buildTestCases(s);
  const rules = set.cases.filter((c) => c.kind === 'rule');
  assert.equal(rules.length, 2);
  assert.equal(rules[0].source, 'notes.30.1');
  const r3 = rules.find((c) => c.expect['字数'] === 3)!;
  assert.equal(r3.title, '字数统计：正文=ab c → 字数=3');
  assert.equal(r3.note, 'screens[0].calc[0].examples[0]');
  assert.match(renderTestsMd(set), /\| 计算 \|/);
  assert.deepEqual(buildTestCases(s).cases.map((c) => c.id), set.cases.map((c) => c.id));
});

test('测试用例：display default → 1 条 display 用例；sort 没 examples → manual；sort 有 examples → 每例一条', () => {
  const s = spec([{ id: '2', text: 'x', screens: ['List'] }], {
    display: [
      { kind: 'default', target: '标题', value: '无标题', rule: '标题为空', note: '2' },
      { kind: 'sort', target: '列表', rule: '按更新时间倒序', note: '2' },
      { kind: 'sort', target: '标签', rule: '按名称', examples: [{ given: { 名称: ['b', 'a'] }, expect: { 顺序: ['a', 'b'] } }] },
    ],
  });
  const set = buildTestCases(s);
  const d = set.cases.filter((c) => c.kind === 'display');
  assert.equal(d.length, 2);
  const def = d.find((c) => c.expect.text === '无标题')!;
  assert.deepEqual(def.given, { target: '标题', 条件: '标题为空' });
  assert.equal(def.source, 'notes.2');
  assert.ok(set.manual.some((m) => /^列表：按更新时间倒序/.test(m.what)));
  assert.match(renderTestsMd(set), /\| 展示 \|/);
});

test('测试用例：带 manual 的条目进人工检查', () => {
  const s = spec([{ id: '3', text: 'x', screens: ['List'], manual: '纯视觉：行间距按图' }]);
  assert.ok(buildTestCases(s).manual.some((m) => m.what === '说明 3：纯视觉：行间距按图' && m.screen === 'List'));
});

test('plan：screens/<id>.md 含条目全文（多行保留）、自动关联和 scope: module 的也出现；skip 的不出现', () => {
  const text = '29.6 归档后\nA12 括号红字「尚未归档完」\n第三行';
  const s = spec([
    { id: '29.6', text, image: 'drafts/notes/a.png', ocr: true, manual: '纯视觉' },
    { id: 'M1', text: '全模块适用的一句话', scope: 'module' },
    { id: 'X', text: '不做的一句', skip: { kind: 'out_of_scope', reason: '本期不做' } },
  ], { calc: [calcOk()], display: [{ kind: 'default', target: '标题', value: '无标题' }] });
  const { planMd, screens } = buildPlan(s, { specDir: '/pkg' });
  const md = screens.List;
  assert.ok(md.includes('## 需求说明（来自说明图）'));
  assert.ok(md.includes('29.6 归档后\nA12 括号红字「尚未归档完」\n第三行'));
  assert.ok(md.includes(abs('/pkg/drafts/notes/a.png')));
  assert.ok(md.includes('识别未确认'));
  assert.ok(md.includes('全模块适用的一句话'));
  assert.ok(!md.includes('不做的一句'));
  assert.ok(md.includes('## 展示规则 display') && md.includes('## 计算 calc'));
  assert.ok(screens.Detail.includes('全模块适用的一句话'));
  assert.ok(!screens.Detail.includes('括号红字'));
  assert.ok(planMd.includes('## 说明条目'));
  assert.match(planMd, /总数：3/);
  assert.match(planMd, /跳过（skip）：X：本期不做，本期不做/);
});

test('plan：没有 notes 就没有说明小节', () => {
  const { planMd, screens } = buildPlan(spec(), { specDir: '/pkg' });
  assert.ok(!planMd.includes('## 说明条目'));
  assert.ok(!screens.List.includes('需求说明'));
});

test('识别文字被画布修改后保存不丢（yaml 往返，去掉 ocr）', () => {
  const s = spec([{ id: '1', text: '识别出的字', ocr: true, scope: 'module' }]);
  const edited = parse(stringify(s));
  edited.module.notes[0].text = '改过的字';
  delete edited.module.notes[0].ocr;
  const again = parse(stringify(edited));
  assert.equal(again.module.notes[0].text, '改过的字');
  assert.equal(again.module.notes[0].ocr, undefined);
  assert.equal(by(run(again), 'S21', 'warn').length, 0);
});
