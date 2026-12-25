import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { foreignImage } from '../src/main/winShell';
import { fileImageToPng } from '../src/renderer/src/lib/clipboardImage';
import { winImageFileKind } from '../src/shared/paths';
// @ts-ignore 打包脚本是纯 js
import { CRT_DLLS, findCrtDir } from '../scripts/prepare-win-runtime.mjs';

describe('Windows 上拷贝的图片文件', () => {
  it('按扩展名分类', () => {
    expect(['a.PNG', 'a.jpeg', 'a.webp', 'a.Gif', 'a.bmp', 'a.heic', 'a.tif', 'a.pdf'].map(winImageFileKind))
      .toEqual(['native', 'native', 'decode', 'decode', 'decode', 'unsupported', 'unsupported', null]);
  });
  it('webp / gif / bmp 交给界面解码；HEIC、读不出的、坏 png 不读成别的图', () => {
    const bytes = new Uint8Array([1, 2]);
    expect(foreignImage('C:\\a.WEBP', () => bytes)).toEqual({ kind: 'encoded', bytes, mime: 'image/webp' });
    expect(foreignImage('C:\\a.heic', () => bytes)).toEqual({ kind: 'unsupported' });
    expect(foreignImage('C:\\a.png', () => bytes)).toEqual({ kind: 'unreadable' });
    expect(foreignImage('C:\\a.gif', () => { throw new Error('x'); })).toEqual({ kind: 'unreadable' });
  });
  it('界面侧：转成 PNG，失败和不支持给提示', async () => {
    const png = new Uint8Array([3]);
    const f = { kind: 'encoded', bytes: new Uint8Array([1]), mime: 'image/gif' } as const;
    expect(await fileImageToPng(f, async () => png)).toEqual({ png });
    expect(await fileImageToPng(f, async () => { throw new Error('x'); })).toEqual({ error: '这张图读不出来' });
    expect(await fileImageToPng({ kind: 'unsupported' })).toHaveProperty('error', expect.stringContaining('PNG 或 JPG'));
  });
});

describe('打包用的 VC++ 运行库目录', () => {
  let root = '';
  afterEach(() => rmSync(root, { recursive: true, force: true }));
  const put = (version: string, folder: string, files: string[]) => {
    const dir = join(root, version, 'x64', folder);
    mkdirSync(dir, { recursive: true });
    for (const f of files) writeFileSync(join(dir, f), '');
    return dir;
  };
  it('取版本最新且五个齐全的；缺任何一个返回 null', () => {
    root = mkdtempSync(join(tmpdir(), 'sa-crt-'));
    put('14.50.1', 'Microsoft.VC145.CRT', CRT_DLLS.slice(1));
    expect(findCrtDir(root)).toBeNull();
    put('14.9.0', 'Microsoft.VC143.CRT', CRT_DLLS);
    const want = put('14.44.35112', 'Microsoft.VC143.CRT', CRT_DLLS);
    expect(findCrtDir(root)).toBe(want);
  });
});
