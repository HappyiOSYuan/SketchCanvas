import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { autoBranchFields, findEntry, parseApiDoc } from '../src/apidoc.js';
import { expandIds, filterSections, parseTests } from '../src/tests.js';

const doc = parseApiDoc(readFileSync(new URL('./fixtures/api.md', import.meta.url), 'utf8'));

test('接口行三种方式写法与 12.1 编号', () => {
  assert.equal(doc.entries.find((e) => e.ref === '1')!.method, '表单');
  assert.equal(doc.entries.find((e) => e.ref === '2')!.method, 'JSON');
  const e = doc.entries.find((x) => x.ref === '12.1')!;
  assert.equal(e.method, 'multipart/form-data');
  assert.equal(e.endpointName, 'other.do');
  // 通用解析：任何接口行都算，不再依赖 ### 标题
  assert.equal(doc.entries.find((x) => x.endpointName === 'ignored.do')!.ref, '');
});

test('分支字段识别含 null；单码字段不算', () => {
  const b = autoBranchFields(doc.entries.find((e) => e.ref === '2')!);
  assert.deepEqual(b, [{ field: 'page', values: ['W39', 'AK39', 'BF2', 'null'] }]);
});

test('入参表必填', () => {
  const e = doc.entries.find((x) => x.ref === '2')!;
  assert.deepEqual(e.params.filter((p) => p.required).map((p) => p.name), ['material', 'num']);
});

test('ref 与 endpoint 查找', () => {
  assert.equal(findEntry(doc, '2', 'judge.do').error, undefined);
  assert.ok(findEntry(doc, '1', 'judge.do').error);
  assert.equal(findEntry(doc, undefined, 'judge.do').entry?.ref, '2');
  assert.ok(findEntry(doc, undefined, 'nope.do').error);
});

test('测试清单只取 iOS 节，并按小节过滤', () => {
  const items = parseTests(readFileSync(new URL('./fixtures/tests.md', import.meta.url), 'utf8'));
  assert.deepEqual(items.map((i) => i.id), ['T01', 'T02', 'T03']);
  assert.deepEqual(filterSections(items, ['便签']).map((i) => i.id), ['T01', 'T02']);
});

test('expandIds 区间', () => {
  assert.deepEqual(expandIds(['T71-T73', 'T01-T03', 'T05']), ['T71', 'T72', 'T73', 'T01', 'T02', 'T03', 'T05']);
});
