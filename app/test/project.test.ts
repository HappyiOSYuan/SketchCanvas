import { existsSync, mkdirSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { parse } from 'yaml';
import { describe, expect, it } from 'vitest';
import { readCanvas, writeCanvas } from '../src/main/canvas';
import { createPackage } from '../src/main/create';
import { openPackage } from '../src/main/project';
import { listTrunkDirs } from '../src/main/trunkTree';

const tmp = () => mkdtempSync(join(tmpdir(), 'sa-proj-'));

describe('打开 / 新建需求包', () => {
  it('spec.yaml 语法错：不崩，给出行号、列号、原因和上下文', () => {
    const d = tmp();
    writeFileSync(join(d, 'spec.yaml'), 'version: 1\nmodule:\n  name: x\n  dir: a: b\nscreens: []\n');
    const r = openPackage(d, true);
    expect(r.ok).toBe(false);
    if (r.ok) return;
    expect(r.error.line).toBe(4);
    expect(r.error.col).toBeGreaterThan(0);
    expect(r.error.reason).not.toBe('');
    expect(r.error.context.find((c) => c.hit)!.text).toContain('dir: a: b');
  });

  it('attachments / overviews 原样读进来，保存往返不丢', async () => {
    const { saveSpec } = await import('../src/main/saveSpec');
    const d = tmp();
    const text = 'version: 1\nmodule:\n  name: x\n  overviews:\n    - drafts/overview/a.png\nscreens:\n  - id: A\n    draft: drafts/A.png\n    attachments:\n      - drafts/notes/a-1.png\n';
    writeFileSync(join(d, 'spec.yaml'), text);
    const r = openPackage(d, true);
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    expect(r.data.spec.module.overviews).toEqual(['drafts/overview/a.png']);
    expect(r.data.spec.screens[0].attachments).toEqual(['drafts/notes/a-1.png']);
    expect(saveSpec(text, [{ path: ['screens', 0, 'draft'], value: 'drafts/B.png' }])).toBe(text.replace('A.png', 'B.png'));
  });

  it('没有 spec.yaml：返回说明，不抛错', () => {
    const r = openPackage(tmp(), true);
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.error.reason).toContain('spec.yaml');
  });

  it('新建：生成 spec.yaml 骨架 + drafts/，能读回；已存在的非空目录拒绝', () => {
    const repo = tmp();
    const r = createPackage({ repo, name: '便签', prefix: 'Memo', dir: 'Modules/便签' });
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    expect(r.dir).toBe(join(repo, 'ModuleDocs', 'Specs', '便签'));
    expect(existsSync(join(r.dir, 'drafts'))).toBe(true);
    const y = parse(readFileSync(join(r.dir, 'spec.yaml'), 'utf8'));
    expect(y.module).toMatchObject({ name: '便签', dir: 'Modules/便签', prefix: 'Memo' });
    const open = openPackage(r.dir, true);
    expect(open.ok).toBe(true);
    const noPrefix = createPackage({ repo, name: '便签', prefix: '', dir: 'Modules/便签' });
    expect(noPrefix.ok).toBe(false);
    expect(createPackage({ repo, name: '便签', prefix: '1ab', dir: 'Modules/便签' }).ok).toBe(false);
    expect(createPackage({ repo, name: 'a/b', prefix: 'X', dir: 'Modules/x' }).ok).toBe(false);
    expect(createPackage({ repo, name: 'ok', prefix: 'X', dir: '../x' }).ok).toBe(false);
  });

  it('canvas.json 读写往返；坏文件当没有', () => {
    const d = tmp();
    expect(readCanvas(d).exists).toBe(false);
    writeCanvas(d, { nodes: { A: { x: 1, y: 2 } }, viewport: { x: 0, y: 0, zoom: 1 } });
    expect(readCanvas(d).canvas).toEqual({ nodes: { A: { x: 1, y: 2 } }, viewport: { x: 0, y: 0, zoom: 1 } });
    writeFileSync(join(d, 'canvas.json'), 'nope');
    expect(readCanvas(d).canvas.nodes).toEqual({});
  });

  it('trunk 目录树只列 Modules 下，拒绝 ..', () => {
    const repo = tmp();
    mkdirSync(join(repo, 'Modules', 'B', 'sub'), { recursive: true });
    mkdirSync(join(repo, 'Modules', 'A'), { recursive: true });
    mkdirSync(join(repo, 'Modules', '.hidden'));
    mkdirSync(join(repo, 'Other'));
    expect(listTrunkDirs(repo, 'Modules')).toEqual(['A', 'B']);
    expect(listTrunkDirs(repo, 'Modules/B')).toEqual(['sub']);
    expect(listTrunkDirs(repo, 'Other')).toEqual([]);
    expect(listTrunkDirs(repo, 'Modules/../Other')).toEqual([]);
  });
});
