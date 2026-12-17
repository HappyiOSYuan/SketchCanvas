import test from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, readFileSync } from 'node:fs';
import { parse } from 'yaml';
import { checkSpec } from '../src/check.js';
import { applyDefaults, DEFAULT_STATES, newScreen } from '../src/defaults.js';
import { suggestTests } from '../src/suggest.js';
import { parseTests } from '../src/tests.js';
import { renderReport } from '../src/report.js';
import * as api from '../src/index.js';

test('newScreen：只填必需字段 + 默认值，apis 不写', () => {
  const s = newScreen({ id: 'Foo' });
  assert.deepEqual(s, {
    id: 'Foo', title: 'Foo', kind: 'swiftui', draft: 'drafts/Foo.png', design: 'direct',
    states: DEFAULT_STATES, on: { swipe: 'same_as_back' },
  });
  assert.equal('apis' in s, false);
  const t = newScreen({ id: 'B', title: '标题', kind: 'jlybase', draft: 'x.png' });
  assert.equal(t.title, '标题');
  assert.equal(t.kind, 'jlybase');
  assert.equal(t.draft, 'x.png');
});

test('applyDefaults：不覆盖已有值，filled 列出填了哪些', () => {
  const s: any = { id: 'A', title: 'A', kind: 'swiftui', draft: 'd', design: 'direct', states: { loading: '自己的' }, on: { swipe: 'keep' } };
  const r = applyDefaults(s);
  assert.equal(r.screen.states!.loading, '自己的');
  assert.equal(r.screen.on!.swipe, 'keep');
  assert.deepEqual(r.filled, ['states.empty', 'states.error']);
  assert.equal(s.states.empty, undefined);
});

test('默认值不报 S06 error，但出 info；自己写的值不出 info', () => {
  const spec: any = {
    version: 1, module: { name: 'm', repo: '.', dir: 'd', prefix: 'P' },
    screens: [{ ...newScreen({ id: 'A', kind: 'swiftui' }), apis: 'none', on: { back: 'keep' } }],
  };
  const fs = checkSpec(spec);
  assert.equal(fs.filter((f) => f.id === 'S06' && f.level === 'error').length, 0);
  assert.equal(fs.filter((f) => f.id === 'S06' && f.level === 'info').length, 3);
  spec.screens[0].states = { loading: '菊花', empty: '自己的空态', error: '自己的' };
  assert.equal(checkSpec(spec).filter((f) => f.id === 'S06').length, 0);
});

const day0 = new URL('../../examples/_private/spec.day0.yaml', import.meta.url);
// 本地样例包不进公开仓库；不存在时跳过
test('day0 每页套默认值后 S06 error 归零', { skip: !existsSync(day0) }, () => {
  const raw: any = parse(readFileSync(day0, 'utf8'));
  const before = checkSpec(raw).filter((f) => f.id === 'S06' && f.level === 'error').length;
  assert.ok(before > 0);
  raw.screens = raw.screens.map((s: any) => applyDefaults(s).screen);
  assert.equal(checkSpec(raw).filter((f) => f.id === 'S06' && f.level === 'error').length, 0);
});

const tests = parseTests(readFileSync(new URL('./fixtures/tests.md', import.meta.url), 'utf8'))
  .concat([{ id: 'T04', text: '点击“数量输入框”后失焦', section: '工作 / 便签' }]);

function suggestSpec(): any {
  return {
    version: 1, module: { name: 'm', repo: '.', dir: 'd', prefix: 'P' },
    screens: [
      { id: 'Main', title: '便签', kind: 'form', draft: 'none', design: 'direct', inputs: [{ field: '数量输入框' }], tests: ['T01'] },
      { id: 'Sub', title: '选供应商', kind: 'form', draft: 'none', design: 'direct' },
    ],
    links: [{ from: 'Sub', trigger: '提交', action: 'stay' }],
  };
}

test('suggestTests：命中、低于阈值返回 null，已挂的不建议', () => {
  const r = suggestTests(suggestSpec(), tests);
  assert.equal(r.some((x) => x.testId === 'T01'), false);
  const t04 = r.find((x) => x.testId === 'T04')!;
  assert.equal(t04.screen, 'Main');
  assert.ok(t04.reasons.length > 0);
  const t02 = r.find((x) => x.testId === 'T02')!;
  assert.equal(t02.screen, null);
  const t03 = r.find((x) => x.testId === 'T03')!;
  assert.equal(t03.screen, null); // 小节「提交」只有 1 分，低于阈值
});

test('报告追加建议挂载表；index 统一导出', () => {
  const md = renderReport([], undefined, suggestTests(suggestSpec(), tests));
  assert.match(md, /建议挂载/);
  assert.match(md, /\| T04 \| Main \|/);
  for (const k of ['checkSpec', 'checkSpecFile', 'newScreen', 'applyDefaults', 'suggestTests']) assert.equal(typeof (api as any)[k], 'function');
});
