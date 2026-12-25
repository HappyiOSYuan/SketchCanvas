import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { loadEscapes, summarizeEscapes } from '../src/escapes.js';

const GOOD = `version: 1
escapes:
  - id: E01
    date: 2026-12-18
    screen: NoteEdit
    what: success=0 仍提示「保存成功」
    stage: verify
    should_catch: test
    why_missed: 只有正向用例
    fix: rule
  - id: E02
    date: 2026-12-18
    what: 提示写成「见 NoteEdit.messages」
    stage: transmit
    should_catch: S07
    why_missed: S07 当时不查转述
    fix: rule
  - id: E03
    date: 2026-12-19
    what: 口味问题以外的逻辑
    stage: verify
    should_catch: none
    why_missed: 机制管不到
    fix: code
`;

function tmpFile(content: string): string {
  const d = mkdtempSync(join(tmpdir(), 'esc-'));
  const f = join(d, 'escapes.yaml');
  writeFileSync(f, content);
  return f;
}

test('escapes：合法文件汇总计数正确', () => {
  const { escapes, errors } = loadEscapes(tmpFile(GOOD));
  assert.deepEqual(errors, []);
  assert.equal(escapes.length, 3);
  assert.equal(escapes[0].date, '2026-12-18');
  const s = summarizeEscapes(escapes);
  assert.equal(s.total, 3);
  assert.deepEqual(s.byStage, { verify: 2, transmit: 1 });
  assert.deepEqual(s.byShouldCatch, { test: 1, S07: 1, none: 1 });
  assert.deepEqual(s.byFix, { rule: 2, code: 1 });
  assert.deepEqual(s.ruleMisses.map((e) => e.id), ['E02']);
});

test('escapes：缺字段 / stage 非法 → 错误列表，不抛异常', () => {
  const f = tmpFile(`version: 1
escapes:
  - id: E01
    date: 2026-12-18
    what: a
    stage: nope
    should_catch: test
    why_missed: b
    fix: spec
  - id: E02
    date: 2026-12-18
    stage: verify
    should_catch: test
    fix: spec
  - id: E03
    date: 2026-12-18
    what: ok
    stage: record
    should_catch: S99x
    why_missed: b
    fix: spec
`);
  const { escapes, errors } = loadEscapes(f);
  assert.equal(escapes.length, 0);
  assert.equal(errors.length, 3);
  assert.match(errors[0], /E01.*stage 非法/);
  assert.match(errors[1], /E02.*缺 what.*缺 why_missed/);
  assert.match(errors[2], /E03.*should_catch 非法/);
  assert.ok(loadEscapes('/nonexistent/escapes.yaml').errors.length > 0);
});

test('escapes CLI：两个包（一个有文件一个没有）输出汇总且不崩', () => {
  const cwd = fileURLToPath(new URL('..', import.meta.url));
  const root = mkdtempSync(join(tmpdir(), 'escpkg-'));
  mkdirSync(join(root, 'p1'));
  mkdirSync(join(root, 'p2'));
  writeFileSync(join(root, 'p1/escapes.yaml'), GOOD);
  const r = spawnSync(process.execPath, ['--import', 'tsx', 'src/escapes-cli.ts', join(root, 'p1'), join(root, 'p2')], { cwd, encoding: 'utf8' });
  assert.equal(r.status, 0);
  assert.match(r.stdout, /共 3 条/);
  assert.match(r.stdout, /\| verify \| 2 \|/);
  assert.match(r.stdout, /E02（p1，S07）/);
  assert.match(r.stdout, /p2：没有 escapes\.yaml，跳过/);
});
