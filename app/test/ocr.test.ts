import { chmodSync, mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { parseDocument } from 'yaml';
import { History } from '../src/renderer/src/lib/history';
import { applyOcrTitle, planOcrTitle } from '../src/renderer/src/lib/ocrTitle';
import { screenSet } from '../src/renderer/src/lib/specEdit';
import { navtitleBinary, ocrNavTitle, parseNavTitle } from '../src/main/ocr';
import { saveSpec } from '../src/main/saveSpec';

describe('navtitle JSON 解析', () => {
  it('取 title，去空白', () => {
    expect(parseNavTitle('{"title":" 便签 ","lines":[]}')).toBe('便签');
  });
  it('空标题 / error / 坏 JSON / 类型不对 都降级为 null', () => {
    expect(parseNavTitle('{"title":"","lines":[]}')).toBeNull();
    expect(parseNavTitle('{"error":"cannot read"}')).toBeNull();
    expect(parseNavTitle('not json')).toBeNull();
    expect(parseNavTitle('{"title":3}')).toBeNull();
    expect(parseNavTitle('')).toBeNull();
  });
  // 下面走的是原生小工具那条路，win32 上换成 engine/（见 engine.test.ts）
  it.skipIf(process.platform === 'win32')('二进制不存在 → null；假二进制输出 JSON → 解析；失败退出 → null', async () => {
    expect(await ocrNavTitle('/nonexistent.png', { binary: '/nonexistent/navtitle' })).toBeNull();
    const dir = mkdtempSync(join(tmpdir(), 'sa-ocr-test-'));
    const ok = join(dir, 'ok.sh');
    writeFileSync(ok, '#!/bin/sh\necho \'{"title":"便签","lines":[]}\'\n');
    chmodSync(ok, 0o755);
    expect(await ocrNavTitle('/x.png', { binary: ok })).toBe('便签');
    expect(await ocrNavTitle(new Uint8Array([1, 2, 3]), { binary: ok })).toBe('便签');
    const bad = join(dir, 'bad.sh');
    writeFileSync(bad, '#!/bin/sh\nexit 1\n');
    chmodSync(bad, 0o755);
    expect(await ocrNavTitle('/x.png', { binary: bad })).toBeNull();
  });
  it('二进制路径：开发在 resources/，打包在 resourcesPath', () => {
    expect(navtitleBinary({ appPath: '/a', packaged: false, resourcesPath: '/r' })).toBe(join('/a', 'resources', 'navtitle'));
    expect(navtitleBinary({ appPath: '/a', packaged: true, resourcesPath: '/r' })).toBe(join('/r', 'navtitle'));
  });
});

describe('识别结果怎么落', () => {
  it('title 为空 → 写入；已有不同 → 提示；相同 / 没识别到 → 不动', () => {
    expect(planOcrTitle(undefined, '便签')).toEqual({ action: 'write', title: '便签' });
    expect(planOcrTitle('  ', '便签')).toEqual({ action: 'write', title: '便签' });
    expect(planOcrTitle('我的便签', '便签')).toEqual({ action: 'suggest', title: '便签' });
    expect(planOcrTitle('便签', '便签')).toEqual({ action: 'none' });
    expect(planOcrTitle(undefined, null)).toEqual({ action: 'none' });
  });

  const run = async (current: unknown, rec: string | null, exists = true) => {
    const calls: string[] = [];
    const action = await applyOcrTitle({
      recognize: async () => rec,
      exists: () => exists,
      getTitle: () => current,
      write: (t) => calls.push(`write:${t}`),
      suggest: (t) => calls.push(`suggest:${t}`),
    });
    return { action, calls };
  };
  it('空 title 写入，已有 title 不覆盖只提示', async () => {
    expect(await run(undefined, '便签')).toEqual({ action: 'write', calls: ['write:便签'] });
    expect(await run('已填', '便签')).toEqual({ action: 'suggest', calls: ['suggest:便签'] });
  });
  it('识别失败 / 页面已不存在 → 什么都不做', async () => {
    expect((await run(undefined, null)).calls).toEqual([]);
    expect((await run(undefined, '便签', false)).calls).toEqual([]);
    const r = await applyOcrTitle({ recognize: async () => { throw new Error('x'); }, exists: () => true, getTitle: () => undefined, write: () => { throw new Error('不该写'); }, suggest: () => {} });
    expect(r).toBe('none');
  });
  it('写入是单独一步历史，撤销后回到没有 title', () => {
    const base = 'version: 1\nmodule: { name: 便签, repo: r, dir: d, prefix: P }\nscreens:\n  - { id: Page1, kind: form }\n';
    const spec = () => parseDocument(base).toJS() as never;
    const history = new History();
    const text = saveSpec(base, screenSet(spec(), 'Page1', ['title'], '便签'));
    history.push({ label: '识别导航标题', before: { text: base, positions: {} }, after: { text, positions: {} }, t: 1 });
    expect(text).toContain('便签');
    const e = history.takeUndo();
    expect(e?.label).toBe('识别导航标题');
    expect(e?.before.text).toBe(base);
    expect(e?.before.text).not.toContain('title');
  });
});
