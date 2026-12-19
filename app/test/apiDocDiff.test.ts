import { copyFileSync, existsSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import { apiDocAccept, apiDocDiff, ensureApiDocLock } from '../src/main/project';
import { changeText, groupChanges } from '../src/renderer/src/lib/apiDocChange';

const FX = resolve(__dirname, '../../spec-core/test/fixtures/apidiff');
const SPEC = (apiDoc?: string) => `version: 1
module:
  name: m
  repo: .
  dir: d
  prefix: P
${apiDoc ? `  sources:\n    api_doc: ${apiDoc}\n` : ''}screens:
  - id: A
    apis:
      - { endpoint: judge.do, branches: [page] }
      - { endpoint: gone.do }
  - id: B
    apis:
      - { endpoint: judge.do }
      - { pending: 提交 }
      - { endpoint: oldName.do }
`;

function pkg(files: Record<string, string>) {
  const dir = mkdtempSync(join(tmpdir(), 'sa-apidiff-'));
  for (const [name, f] of Object.entries(files)) copyFileSync(join(FX, f), join(dir, name));
  return dir;
}

describe('apidoc:diff 三种基线', () => {
  it('有锁：旧版取锁文件里记的那一版（即使 spec 当前指向的文件已被覆盖）', () => {
    const dir = pkg({ 'old.md': 'v1.md', 'new.md': 'v2.md' });
    expect(apiDocAccept(dir, '', 'old.md')).toBe(true);
    // spec 指向的 api.md 已经是新内容，锁里仍是旧版
    copyFileSync(join(FX, 'v2.md'), join(dir, 'api.md'));
    const d = apiDocDiff(dir, '', SPEC('api.md'), 'new.md');
    expect(d.state).toBe('ok');
    expect(d.baseline).toBe('lock');
    expect(d.oldSource).toBe('old.md');
    const kinds = d.changes.map((c) => c.kind).sort();
    expect(kinds).toContain('removed');
    expect(kinds).toContain('param_required_added');
    expect(d.changes.find((c) => c.kind === 'removed')!.screens).toEqual(['A']);
  });

  it('无锁但 spec 当前 api_doc 读得到：拿它当旧版', () => {
    const dir = pkg({ 'api.md': 'v1.md', 'new.md': 'v2.md' });
    expect(existsSync(join(dir, 'api_doc.lock.json'))).toBe(false);
    const d = apiDocDiff(dir, '', SPEC('api.md'), 'new.md');
    expect(d.baseline).toBe('current');
    expect(d.oldSource).toBe('api.md');
    expect(d.changes.map((c) => c.kind)).toEqual(expect.arrayContaining(['removed', 'moved', 'param_required_added', 'branch_values_changed', 'fields_changed']));
  });

  it('都没有（第一次配文档）：baseline none，没有对比', () => {
    const dir = pkg({ 'new.md': 'v2.md' });
    const d = apiDocDiff(dir, '', SPEC(), 'new.md');
    expect(d).toMatchObject({ state: 'ok', baseline: 'none', changes: [] });
    // spec 指向的文件不存在，也算没有
    expect(apiDocDiff(dir, '', SPEC('nope.md'), 'new.md').baseline).toBe('none');
  });

  it('新文件读不到：state missing', () => {
    const dir = pkg({ 'api.md': 'v1.md' });
    expect(apiDocDiff(dir, '', SPEC('api.md'), 'nope.md').state).toBe('missing');
  });

  it('不改磁盘：diff 不写锁；accept 才写；ensure 已有锁不覆盖', () => {
    const dir = pkg({ 'api.md': 'v1.md', 'new.md': 'v2.md' });
    apiDocDiff(dir, '', SPEC('api.md'), 'new.md');
    expect(existsSync(join(dir, 'api_doc.lock.json'))).toBe(false);
    expect(ensureApiDocLock(dir, '', 'api.md')).toBe(true);
    const first = readFileSync(join(dir, 'api_doc.lock.json'), 'utf8');
    expect(ensureApiDocLock(dir, '', 'new.md')).toBe(false);
    expect(readFileSync(join(dir, 'api_doc.lock.json'), 'utf8')).toBe(first);
    expect(apiDocAccept(dir, '', 'new.md')).toBe(true);
    expect(readFileSync(join(dir, 'api_doc.lock.json'), 'utf8')).not.toBe(first);
    expect(apiDocAccept(dir, '', 'nope.md')).toBe(false);
  });
});

describe('变化清单分组', () => {
  const d = apiDocDiff(pkg({ 'api.md': 'v1.md', 'new.md': 'v2.md' }), '', SPEC('api.md'), 'new.md');
  it('红：消失 / 改路径；黄：新增必填、取值、返回字段；空组不出', () => {
    const g = groupChanges(d.changes);
    expect(g.map((x) => [x.key, x.tone])).toEqual([['gone', 'err'], ['param', 'warn'], ['branch', 'warn'], ['fields', 'warn']]);
    expect(groupChanges([])).toEqual([]);
    expect(changeText(d.changes.find((c) => c.kind === 'removed')!)).toContain('gone.do');
  });
});

describe('spec 里 api_doc 内容被覆盖（路径没变）', () => {
  it('锁里是旧版，当前文件是新版：用 confirm 方式 diff（newSource = 当前 api_doc）', () => {
    const dir = pkg({ 'api.md': 'v1.md' });
    ensureApiDocLock(dir, '', 'api.md');
    writeFileSync(join(dir, 'api.md'), readFileSync(join(FX, 'v2.md'), 'utf8'));
    const d = apiDocDiff(dir, '', SPEC('api.md'), 'api.md');
    expect(d.baseline).toBe('lock');
    expect(d.changes.length).toBeGreaterThan(0);
  });
});
