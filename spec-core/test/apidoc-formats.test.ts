import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { parseApiDoc } from '../src/apidoc.js';

const load = (n: string) => parseApiDoc(readFileSync(new URL(`./fixtures/apidoc/${n}.md`, import.meta.url), 'utf8'));

test('写法 1：`# 1、标题` + `- /x.do`，参数名 / 必选表头带粗体，返回表在「返回参数说明」后', () => {
  const d = load('dash');
  assert.deepEqual(d.entries.map((e) => [e.ref, e.endpointName]), [['1', 'addCustomerInterview.do'], ['2', 'updateCustomerInterview.do']]);
  const e = d.entries[0];
  assert.equal(e.title, '新增访谈记录');
  assert.equal(e.methodKnown, false);
  assert.equal(e.method, '');
  assert.equal(e.paramsKnown, true);
  assert.deepEqual(e.params.filter((p) => p.required).map((p) => p.name), ['customer']);
  assert.deepEqual(e.params.map((p) => p.name), ['userIds', 'customer']);
  assert.equal(e.fieldsKnown, true);
  assert.deepEqual(e.fields.map((f) => f.name), ['code', 'msg']);
  assert.equal(d.entries[1].paramsKnown, false);
  assert.equal(d.entries[1].fieldsKnown, false);
});

test('写法 2：无标题、请求URL 下安卓 / ios 两条，共用后面的表与请求方式', () => {
  const d = load('url-two');
  assert.equal(d.entries.length, 2);
  assert.deepEqual(d.entries.map((e) => e.endpointName), ['addPotentialCustomerApp.do', 'addPotentialCustomerAppIos.do']);
  for (const e of d.entries) {
    assert.equal(e.ref, '');
    assert.equal(e.title, '添加潜在客户');
    assert.equal(e.method, 'POST');
    assert.equal(e.methodKnown, true);
    assert.deepEqual(e.params.filter((p) => p.required).map((p) => p.name), ['userId', 'name']);
    assert.equal(e.fieldsKnown, false);
  }
});

test('写法 3：`接口名N：` + `接口链接：`，无编号，按 endpoint 匹配', () => {
  const d = load('link');
  assert.deepEqual(d.entries.map((e) => [e.ref, e.title, e.endpointName]), [
    ['', '查看审批设置详情', 'getItemDetail.do'],
    ['', '提交规则修改', 'updateRule.do'],
  ]);
  assert.equal(d.entries[0].methodKnown, false);
  assert.equal(d.entries[0].paramsKnown, false);
});

test('写法 4：<p>接口名:/x.do</p>，标题编号 `6.`，实体字符还原', () => {
  const d = load('pname');
  assert.deepEqual(d.entries.map((e) => [e.ref, e.endpointName]), [['6', 'addPotentialCustomer.do'], ['7', 'getPotentialCustomer.do']]);
  assert.equal(d.entries[0].title, '我要申请>潜在客户新增');
});

test('写法 5：反引号 + `方式：`；正文里提到的路径不算接口；同一路径只算一次；12.1 编号', () => {
  const d = load('bullet-backtick');
  assert.deepEqual(d.entries.map((e) => [e.ref, e.endpointName, e.method]), [
    ['12', 'getUserMtList.do', '表单'],
    ['12.1', 'getOther.do', 'JSON'],
  ]);
  assert.deepEqual(d.entries[0].params.filter((p) => p.required).map((p) => p.name), ['mtIds']);
  assert.deepEqual(d.entries[0].fields.map((f) => f.name), ['[].id']);
});
