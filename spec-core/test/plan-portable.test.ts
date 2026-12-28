import test from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { buildPlan } from '../src/plan.js';
import { richCtx, richSpec } from './plan-rich.js';

const snap = new URL('./fixtures/plan-legacy.json', import.meta.url);
/** win32 的绝对路径带盘符：换成占位符再比 */
const norm = (s: string) => s.replaceAll(resolve('/tmp/pkg').replaceAll('\\', '/'), '<PKG>').replaceAll(resolve('/tmp/repo').replaceAll('\\', '/'), '<REPO>').replaceAll('/tmp/repo', '<REPO>');

test('旧流程的计划逐字不变', () => {
  const got = norm(JSON.stringify(buildPlan(richSpec(), richCtx()), null, 1)) + '\n';
  if (process.env.UPDATE_SNAPSHOT || !existsSync(snap)) writeFileSync(snap, got);
  assert.equal(got, readFileSync(snap, 'utf8').replaceAll('\r\n', '\n'));
});
