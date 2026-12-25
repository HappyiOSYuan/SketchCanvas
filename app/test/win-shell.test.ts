/** Windows 分支：纯函数收 platform 参数，在 mac 上也能测。 */
import { existsSync, mkdtempSync, readFileSync, readdirSync, renameSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { parse } from 'yaml';
import { describe, expect, it } from 'vitest';
import { expandHome, safeRepoPath } from '../../spec-core/src/load';
import { atomicWrite } from '../src/main/atomic';
import { createPackage, relDirOk, tildify } from '../src/main/create';
import { writeDraftFile } from '../src/main/draftFiles';
import { openPackage } from '../src/main/project';
import { checkTrashable } from '../src/main/recent';
import { saveSpec } from '../src/main/saveSpec';
import { parseFileNameW, uiPlatformOf } from '../src/main/winShell';
import { inTrunkSpecs, normPath } from '../src/renderer/src/lib/kickoff';
import { wheelZoomFactor } from '../src/renderer/src/lib/platform';
import { platformText, translate } from '../src/shared/i18n';
import { badFileName, baseName, splitPath, tildePath } from '../src/shared/paths';
import { titleBarOverlayFor } from '../src/shared/platform';

const tmp = () => mkdtempSync(join(tmpdir(), 'sa-win-'));

describe('界面文字', () => {
  const win = (s: string, l: 'zh' | 'en' = 'zh') => platformText(s, l, 'win32');
  it('快捷键换成 Ctrl / Alt / Shift', () => {
    expect(win('撤销（⌘Z）')).toBe('撤销（Ctrl+Z）');
    expect(win('重做（⇧⌘Z）')).toBe('重做（Ctrl+Shift+Z）');
    expect(win('放大（⌘+）')).toBe('放大（Ctrl++）');
    expect(win('⌘.')).toBe('Ctrl+.');
    expect(win('按住 ⌥ 拖动')).toBe('按住 Alt 拖动');
    expect(win('⇧ 10px')).toBe('Shift 10px');
  });
  it('系统叫法', () => {
    expect(win('在 Finder 中显示')).toBe('在文件资源管理器中显示');
    expect(win('Show in Finder', 'en')).toBe('Show in File Explorer');
    expect(win('移到废纸篓')).toBe('移到回收站');
    expect(win('Move to Trash', 'en')).toBe('Move to Recycle Bin');
  });
  it('mac 原样；参数里的内容（用户数据）不改', () => {
    expect(platformText('在 Finder 中显示 ⌘Z', 'zh', 'darwin')).toBe('在 Finder 中显示 ⌘Z');
    expect(translate('zh', '已移到废纸篓：{name}', { name: '⌘ Finder' })).toContain('⌘ Finder');
  });
});

describe('路径', () => {
  it('分段与缩写：win32 认 \\ 和盘符，输出用 /，不分大小写', () => {
    expect(splitPath('C:\\a\\b\\', 'win32')).toEqual(['C:', 'a', 'b']);
    expect(baseName('C:\\a\\便签', 'win32')).toBe('便签');
    expect(baseName('/a/x\\y', 'darwin')).toBe('x\\y');
    expect(tildePath('C:\\Users\\me\\a\\b', 'C:\\Users\\me', 'win32')).toBe('~/a/b');
    expect(tildePath('c:\\users\\ME', 'C:\\Users\\me', 'win32')).toBe('~');
    expect(tildePath('D:\\trunk', 'C:\\Users\\me', 'win32')).toBe('D:/trunk');
    expect(tildePath('C:\\Users\\menu', 'C:\\Users\\me', 'win32')).toBe('C:/Users/menu');
    expect(tildify('C:\\Users\\me\\trunk', 'win32', 'C:\\Users\\me')).toBe('~/trunk');
  });
  it('expandHome 在 win32 也认 ~\\', () => {
    expect(expandHome('~\\a', 'win32')).not.toBe('~\\a');
    expect(expandHome('~\\a', 'darwin')).toBe('~\\a');
  });
  it('相对目录拒绝盘符和 UNC', () => {
    for (const bad of ['C:\\x', 'C:x', '\\\\srv\\share', '\\x', '/x', '..\\x', '~/x']) {
      expect(relDirOk(bad, 'win32'), bad).toBe(false);
      expect(safeRepoPath(tmp(), bad, 'win32'), bad).toBeNull();
    }
    expect(relDirOk('Modules\\便签', 'win32')).toBe(true);
  });
  it('开工指令：包在不在 trunk 下（win32）', () => {
    const home = 'C:\\Users\\me';
    expect(normPath('~\\a\\.\\b\\..\\c', home, 'win32')).toBe('C:/Users/me/a/c');
    expect(normPath('\\\\srv\\share\\x', home, 'win32')).toBe('//srv/share/x');
    expect(inTrunkSpecs('C:\\Users\\me\\Trunk\\ModuleDocs\\Specs\\便签', '~/trunk', home, 'win32')).toBe(true);
    expect(inTrunkSpecs('D:\\trunk\\ModuleDocs\\Specs\\a', 'C:/trunk', home, 'win32')).toBe(false);
  });
  it('不能删盘符根目录和家目录（不分大小写）', () => {
    const list = [{ path: 'C:\\', name: '', pages: 0, designErrors: 0, designWarns: 0, openedAt: 0 }];
    const msg = (d: string) => { const r = checkTrashable(d, list, 'C:\\Users\\me', 'win32'); return r.ok ? '' : r.message; };
    for (const d of ['C:\\', 'd:/', '\\\\srv\\share\\', 'c:\\users\\ME']) expect(msg(d), d).toBe('不能删除家目录或根目录');
    expect(msg('C:\\other')).toBe('这个文件夹不在最近列表里，不能删除');
  });
});

describe('文件名', () => {
  it('Windows 建不出来的名字', () => {
    for (const bad of ['a:b', 'a?', 'a|b', '<x>', 'CON', 'nul.png', 'com1', 'LPT9.txt', 'x.', 'x ']) expect(badFileName(bad), bad).toBe(true);
    for (const ok of ['便签', 'Page1.png', 'console', 'com10', '.hidden', 'a.b']) expect(badFileName(ok), ok).toBe(false);
  });
  it('新建时拒绝，已有的照常写', () => {
    const repo = tmp();
    for (const name of ['CON', 'a?b', 'x.']) expect(createPackage({ repo, name, prefix: 'X', dir: 'Modules/x' }).ok, name).toBe(false);
    const pkg = tmp();
    expect(writeDraftFile(pkg, 'drafts/CON.png', new Uint8Array([1]))).toBe(false);
    if (process.platform !== 'win32') {
      writeDraftFile(pkg, 'drafts/ok.png', new Uint8Array([1]));
      renameSync(join(pkg, 'drafts', 'ok.png'), join(pkg, 'drafts', 'a?.png'));
      expect(writeDraftFile(pkg, 'drafts/a?.png', new Uint8Array([2]))).toBe(true);
    }
  });
});

describe('atomicWrite', () => {
  const busy = () => Object.assign(new Error('busy'), { code: 'EPERM' });
  it('win32 被占用时重试后写成', () => {
    const d = tmp();
    let n = 0;
    atomicWrite(join(d, 'a'), 'x', { platform: 'win32', sleep: () => {}, rename: (a, b) => { if (++n < 3) throw busy(); renameSync(a, b); } });
    expect(n).toBe(3);
    expect(readFileSync(join(d, 'a'), 'utf8')).toBe('x');
  });
  it('一直占着：报原错误、清掉临时文件；其他平台不重试', () => {
    for (const [platform, tries] of [['win32', 6], ['darwin', 1]] as const) {
      const d = tmp();
      let n = 0;
      expect(() => atomicWrite(join(d, 'a'), 'x', { platform, sleep: () => {}, rename: () => { n++; throw busy(); } })).toThrow('busy');
      expect(n).toBe(tries);
      expect(readdirSync(d)).toEqual([]);
    }
  });
});

describe('其他', () => {
  it('剪贴板 FileNameW', () => {
    expect(parseFileNameW(Buffer.from('C:\\图 片\\a.pdf\0\0', 'utf16le'))).toEqual(['C:\\图 片\\a.pdf']);
    expect(parseFileNameW(new Uint8Array())).toEqual([]);
    expect(parseFileNameW(Buffer.from('\0', 'utf16le'))).toEqual([]);
  });
  it('--platform 只在截图模式生效', () => {
    expect(uiPlatformOf(['--shot', '--platform=win32'], true, 'darwin')).toBe('win32');
    expect(uiPlatformOf(['--platform=win32'], false, 'darwin')).toBe('darwin');
  });
  it('系统按钮区和缩放倍数', () => {
    expect(titleBarOverlayFor('canvas').height).toBe(50);
    expect(titleBarOverlayFor('default', 'dark')).toEqual({ color: '#1B1D21', symbolColor: '#FFFFFF', height: 47 });
    expect(wheelZoomFactor(100, 0)).toBeCloseTo(2 ** -0.2);
    expect(wheelZoomFactor(-5, 0)).toBeCloseTo(2 ** 0.1);
  });
  it('CRLF 的 spec.yaml：打开、修改、保存后仍是 CRLF 且内容正确', () => {
    const repo = tmp();
    const r = createPackage({ repo, name: '便签', prefix: 'Memo', dir: 'Modules\\便签' });
    if (!r.ok) throw new Error(r.message);
    const spec = join(r.dir, 'spec.yaml');
    const crlf = readFileSync(spec, 'utf8').replace(/\r?\n/g, '\r\n').replace('screens: []', 'screens:\r\n  - id: A # 注释\r\n    kind: swiftui');
    writeFileSync(spec, crlf);
    const open = openPackage(r.dir, true);
    expect(open.ok).toBe(true);
    if (!open.ok) return;
    atomicWrite(spec, saveSpec(open.data.specText, [{ path: ['screens', 0, 'note'], value: '两行\n说明' }, { path: ['screens', 1], value: { id: 'B', kind: 'swiftui' } }]));
    const out = readFileSync(spec, 'utf8');
    expect(out).not.toMatch(/(?<!\r)\n/);
    expect(out).toContain('# 注释');
    const y = parse(out) as { screens: { id: string; note?: string }[] };
    expect(y.screens.map((s) => s.id)).toEqual(['A', 'B']);
    expect(y.screens[0].note).toBe('两行\n说明');
    expect(existsSync(spec)).toBe(true);
  });
});
