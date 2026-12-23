import { test } from 'vitest';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync, statSync, utimesSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import fc from 'fast-check';
import { checkText, loadApiDoc, openPackage } from '../src/main/project';
import { parseApiDoc } from '../../spec-core/src/apidoc';

const opts = { seed: 20261222, numRuns: 100 };
const path = fc.constantFrom('/a/x.do', '/a/y.do', '/b/z.do');
const md = fc.array(path, { minLength: 1, maxLength: 3 }).map((ps) => ps.map((p) => `### 1. n\n- ${p}\n\n返回参数说明\n\n| 参数 | 说明 |\n|---|---|\n| page | 跳转 \`W1\` \`W2\` |\n`).join('\n'));
const SPEC = 'version: 1\nmodule: { name: m, repo: ., dir: d, prefix: P, sources: { api_doc: api.md } }\nscreens:\n  - { id: A, apis: [{ endpoint: x.do, branches: [page] }] }\n';

test('检查结果跟着接口文档的内容走：mtime 不变也失效，三道门与重新打开一致', () => {
  const dir = mkdtempSync(join(tmpdir(), 'sc-proj-'));
  try {
    writeFileSync(join(dir, 'spec.yaml'), SPEC);
    const file = join(dir, 'api.md');
    const stamp = new Date(2020, 0, 1);
    fc.assert(fc.property(md, md, (a, b) => {
      for (const text of [a, b, a]) {
        writeFileSync(file, text);
        utimesSync(file, stamp, stamp);
        assert.equal(statSync(file).mtimeMs, stamp.getTime());
        const got = loadApiDoc(dir, '', 'api.md');
        assert.deepEqual(got.doc, parseApiDoc(text));
        const found = /\/a\/x\.do/.test(text);
        const { checks } = checkText(dir, SPEC)!;
        assert.equal(checks.design.some((f) => f.id === 'S03' && f.level === 'error'), !found);
        const opened = openPackage(dir);
        assert.ok(opened.ok);
        assert.deepEqual(opened.data.checks, checks);
      }
    }), opts);
  } finally { rmSync(dir, { recursive: true, force: true }); }
});
