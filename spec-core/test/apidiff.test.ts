import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { parseApiDoc } from '../src/apidoc.js';
import { apiDocChangeFindings, diffApiDocs, readApiDocLock, writeApiDocLock } from '../src/apidiff.js';
import { buildCheckContext, checkSpec } from '../src/check.js';

const v1 = readFileSync(new URL('./fixtures/apidiff/v1.md', import.meta.url), 'utf8');
const v2 = readFileSync(new URL('./fixtures/apidiff/v2.md', import.meta.url), 'utf8');

const spec = (): any => ({
  version: 1,
  module: { name: 'm', repo: '.', dir: 'd', prefix: 'P', sources: { api_doc: 'api.md' } },
  screens: [
    { id: 'A', title: 'A', kind: 'form', draft: 'none', design: 'direct', note: 'n', apis: [{ endpoint: 'judge.do', branches: ['page'] }, { endpoint: 'gone.do' }], on: { back: 'keep' } },
    { id: 'B', title: 'B', kind: 'form', draft: 'none', design: 'direct', note: 'n', apis: [{ endpoint: 'judge.do' }, { pending: '提交', when: '确定' }, { endpoint: 'oldName.do' }], on: { back: 'keep' } },
    { id: 'C', title: 'C', kind: 'form', draft: 'none', design: 'direct', note: 'n', apis: 'none', on: { back: 'keep' } },
  ],
});

test('diffApiDocs：删除 / 改路径 / 新增必填 / 取值变化 / 返回字段增减，注明受影响页面', () => {
  const ch = diffApiDocs(parseApiDoc(v1), parseApiDoc(v2), spec());
  const by = (k: string) => ch.filter((c) => c.kind === k);
  assert.deepEqual(by('removed').map((c) => [c.endpoint, c.screens]), [['gone.do', ['A']]]);
  assert.deepEqual(by('moved').map((c) => [c.endpoint, c.newEndpoint, c.screens]), [['oldName.do', 'newName.do', ['B']]]);
  const req = by('param_required_added');
  assert.equal(req.length, 1);
  assert.match(req[0].detail, /orgId/);
  assert.deepEqual(req[0].screens, ['A', 'B']);
  const br = by('branch_values_changed');
  assert.equal(br.length, 1);
  assert.match(br[0].detail, /page 取值 \+BF3 −AK39/);
  const fc = by('fields_changed');
  assert.equal(fc.length, 1);
  assert.match(fc[0].detail, /\+foo/);
  assert.match(fc[0].detail, /−extra/);

  const fs = apiDocChangeFindings(ch);
  assert.ok(fs.every((f) => f.id === 'S20'));
  assert.equal(fs.find((f) => /gone/.test(f.message))!.level, 'error');
  assert.equal(fs.find((f) => /gone/.test(f.message))!.screen, 'A');
  assert.equal(fs.find((f) => /orgId/.test(f.message))!.level, 'warn');
  assert.equal(fs.find((f) => /orgId/.test(f.message))!.screen, undefined);
});

test('diffApiDocs：没引用的接口、pending 接口不报；两版相同没有变化', () => {
  const s = spec();
  s.screens[0].apis = 'none';
  s.screens[1].apis = [{ pending: '待定' }];
  assert.deepEqual(diffApiDocs(parseApiDoc(v1), parseApiDoc(v2), s), []);
  assert.deepEqual(diffApiDocs(parseApiDoc(v1), parseApiDoc(v1), spec()), []);
});

function tmpPkg(docText: string) {
  const dir = mkdtempSync(join(tmpdir(), 'apidiff-'));
  writeFileSync(join(dir, 'api.md'), docText);
  return dir;
}

test('锁：sha 不同 → S20；sha 相同而 source 不同 → 无；无锁 → 无；锁文件坏了 → 当作没有', () => {
  const dir = tmpPkg(v1);
  try {
    const sp = spec();
    assert.equal(readApiDocLock(dir), undefined);
    assert.equal(checkSpec(sp, buildCheckContext(sp, dir)).some((f) => f.id === 'S20'), false);

    writeApiDocLock(dir, 'api.md', join(dir, 'api.md'), v1);
    assert.equal(readApiDocLock(dir)!.entries.length, 3);
    assert.equal(checkSpec(sp, buildCheckContext(sp, dir)).some((f) => f.id === 'S20'), false);

    // 同内容换路径：不算换版
    writeFileSync(join(dir, 'api2.md'), v1);
    const moved = spec();
    moved.module.sources.api_doc = 'api2.md';
    assert.equal(checkSpec(moved, buildCheckContext(moved, dir)).some((f) => f.id === 'S20'), false);

    // 内容变了
    writeFileSync(join(dir, 'api3.md'), v2);
    const changed = spec();
    changed.module.sources.api_doc = 'api3.md';
    const fs = checkSpec(changed, buildCheckContext(changed, dir));
    const s20 = fs.filter((f) => f.id === 'S20');
    assert.ok(s20.some((f) => f.level === 'error' && /gone/.test(f.message)));
    assert.ok(s20.some((f) => f.level === 'info' && /api\.md → api3\.md/.test(f.message)));

    writeFileSync(join(dir, 'api_doc.lock.json'), '{bad');
    assert.equal(readApiDocLock(dir), undefined);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});
