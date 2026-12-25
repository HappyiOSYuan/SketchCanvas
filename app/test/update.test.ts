import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { accessSync, chmodSync, constants, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { delimiter, dirname, join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { CloseIntent, installAtQuit } from '../src/main/closeIntent';
import {
  appBundleFromExe, buildInstallScript, checkReplaceLocation, compareSemver, isNewer, parseUpdateYml, pickMacZip,
  plistString, resolveRelease, sanitizePrefs, sha512File, shQuote, trashName,
} from '../src/main/updateLogic';
import type { ReleaseInfo } from '../src/main/updateLogic';
import { DEFAULT_UPDATE_PREFS } from '../src/shared/updateTypes';
import { inline, parseMd } from '../src/renderer/src/lib/mdLite';

const YML = `version: 1.7.0
files:
  - url: Sketch-Canvas-1.7.0-universal.zip
    sha512: AAAA==
    size: 100
    blockMapSize: 9
  - url: Sketch-Canvas-1.7.0-universal.dmg
    sha512: BBBB==
    size: 120
path: Sketch-Canvas-1.7.0-universal.zip
sha512: AAAA==
releaseDate: '2026-12-22T09:00:00.000Z'
`;

describe('版本与 yml', () => {
  it('比版本', () => {
    expect(compareSemver('1.6.10', '1.6.9')).toBe(1);
    expect(compareSemver('v1.7.0', '1.6.99')).toBe(1);
    expect(compareSemver('1.7.0-beta.2', '1.7.0-beta.10')).toBe(-1);
    expect(compareSemver('1.7.0-beta.1', '1.7.0')).toBe(-1);
    expect(compareSemver('nope', '1.7.0')).toBeNull();
    expect(isNewer('1.6.0', '1.6.0')).toBe(false);
  });
  it('解析 yml，选通用包的 zip', () => {
    const y = parseUpdateYml(YML);
    expect(y.version).toBe('1.7.0');
    expect(pickMacZip(y)).toEqual({ url: 'Sketch-Canvas-1.7.0-universal.zip', sha512: 'AAAA==', size: 100 });
    expect(pickMacZip(parseUpdateYml(YML.replaceAll('universal', 'arm64')))).toBeNull();
    expect(() => parseUpdateYml('files:\n')).toThrow();
  });
});

describe('发布信息', () => {
  const asset = (name: string) => ({ name, browser_download_url: `https://github.com/x/${name}` });
  const full: ReleaseInfo = { tag_name: 'v1.7.0', body: '说明', published_at: '2026-12-22T09:00:00Z', assets: ['latest-mac.yml', 'Sketch-Canvas-1.7.0-universal.zip', 'Sketch-Canvas-1.7.0-universal.dmg'].map(asset) };
  const run = (rel: ReleaseInfo, current: string, yml = YML) => resolveRelease(rel, current, (a) => a.browser_download_url ?? '', async () => yml, 'darwin');

  it('旧发布没有 latest-mac.yml：不比当前新就是「已是最新」，不取任何文件', async () => {
    const never = async () => { throw new Error('不该下载'); };
    const old: ReleaseInfo = { tag_name: 'v1.6.0', assets: [asset('Sketch-Canvas-1.6.0-universal.dmg')] };
    expect(await resolveRelease(old, '1.6.0', () => '', never)).toEqual({ kind: 'latest' });
    expect(await resolveRelease(old, '1.7.0', () => '', never)).toEqual({ kind: 'latest' });
  });
  it('有新版：给出 zip 的地址', async () => {
    const r = await run(full, '1.6.0');
    expect(r).toMatchObject({ kind: 'update', version: '1.7.0', notes: '说明', zipUrl: 'https://github.com/x/Sketch-Canvas-1.7.0-universal.zip' });
  });
  it('有新版但缺 yml / zip / yml 对不上：nopackage', async () => {
    for (const rel of [
      { ...full, assets: full.assets!.filter((a) => a.name !== 'latest-mac.yml') },
      { ...full, assets: full.assets!.filter((a) => !a.name.endsWith('.zip')) },
    ]) expect(await run(rel, '1.6.0')).toMatchObject({ kind: 'nopackage', version: '1.7.0' });
    expect(await run(full, '1.6.0', YML.replace('version: 1.7.0', 'version: 1.6.9'))).toMatchObject({ kind: 'nopackage' });
    expect(await run(full, '1.6.0', '<html>')).toMatchObject({ kind: 'nopackage' });
  });
  it('tag 不是版本号时报错', async () => {
    await expect(run({ tag_name: 'nightly' }, '1.6.0')).rejects.toMatchObject({ errorKind: 'other' });
  });
});

it('更新设置：缺省全开，坏值沿用原值', () => {
  expect(sanitizePrefs(undefined)).toEqual(DEFAULT_UPDATE_PREFS);
  expect(sanitizePrefs({ autoCheck: false, installOnQuit: 'x', skippedVersion: 3 })).toEqual({ ...DEFAULT_UPDATE_PREFS, autoCheck: false });
});

it('sha512 与 electron-builder 的 base64 一致；plist 与废纸篓里的名字', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'sc-sha-'));
  writeFileSync(join(dir, 'x.zip'), 'hello 你好');
  expect(await sha512File(join(dir, 'x.zip'))).toBe(createHash('sha512').update('hello 你好').digest('base64'));
  rmSync(dir, { recursive: true, force: true });
  const xml = '<key>CFBundleIdentifier</key>\n\t<string>local.sketchcanvas.app</string>';
  expect(plistString(xml, 'CFBundleIdentifier')).toBe('local.sketchcanvas.app');
  expect(plistString(xml, 'Nope')).toBeNull();
  expect(trashName('1.6.0', () => false)).toBe('Sketch Canvas 1.6.0.app');
  expect(trashName('1.6.0', (n) => n === 'Sketch Canvas 1.6.0.app', new Date(2026, 11, 22, 9, 5, 7))).toBe('Sketch Canvas 1.6.0 20261222-090507.app');
});

it.skipIf(process.platform === 'win32')('能不能原地替换', () => {
  const yes = () => true;
  expect(appBundleFromExe('/Applications/Sketch Canvas.app/Contents/MacOS/Sketch Canvas')).toBe('/Applications/Sketch Canvas.app');
  expect(appBundleFromExe('/usr/bin/node')).toBeNull();
  expect(checkReplaceLocation('/Applications/Sketch Canvas.app', yes).ok).toBe(true);
  expect(checkReplaceLocation('/Volumes/Sketch Canvas 1.7.0/Sketch Canvas.app', yes)).toMatchObject({ ok: false, code: 'dmg' });
  expect(checkReplaceLocation('/private/var/folders/x/AppTranslocation/A/d/Sketch Canvas.app', yes)).toMatchObject({ ok: false, code: 'dmg' });
  expect(checkReplaceLocation(null, yes).ok).toBe(false);
  const dir = mkdtempSync(join(tmpdir(), 'sc-loc-'));
  const can = (d: string) => { try { accessSync(d, constants.W_OK); return true; } catch { return false; } };
  mkdirSync(join(dir, 'ro'));
  chmodSync(join(dir, 'ro'), 0o555);
  expect(checkReplaceLocation(join(dir, 'ro', 'Sketch Canvas.app'), can).ok).toBe(process.getuid?.() === 0);
  expect(checkReplaceLocation(join(dir, 'Sketch Canvas.app'), can).ok).toBe(true);
  chmodSync(join(dir, 'ro'), 0o755);
  rmSync(dir, { recursive: true, force: true });
});

describe('退出意图', () => {
  const ready = { requested: false, started: false, ready: true, onQuit: true };
  it('点红灯关窗：只关窗', () => {
    expect(new CloseIntent().answer(true)).toBe('close');
  });
  it('退出（或重启并更新）时有未保存改动：保存 / 不保存后接着退出', () => {
    const c = new CloseIntent();
    c.quitRequested();
    expect(c.answer(true)).toBe('quit');
  });
  it('取消或保存失败：退出作废，之后关窗只是关窗', () => {
    const c = new CloseIntent();
    c.quitRequested();
    expect(c.answer(false)).toBeNull();
    expect(c.answer(true)).toBe('close');
  });
  it('什么时候装', () => {
    expect(installAtQuit(ready)).toBe('quiet');
    expect(installAtQuit({ ...ready, onQuit: false })).toBeNull();
    expect(installAtQuit({ ...ready, requested: true })).toBe('relaunch');
    expect(installAtQuit({ ...ready, requested: true, onQuit: false })).toBe('relaunch');
    expect(installAtQuit({ ...ready, requested: true, started: true })).toBeNull();
    expect(installAtQuit({ ...ready, requested: true, ready: false })).toBeNull();
  });
});

describe.skipIf(process.platform === 'win32')('安装脚本（假 .app，路径带空格、中文和单引号）', () => {
  let root: string;
  let oldApp: string;
  let newApp: string;
  let trashApp: string;
  const ver = (app: string) => readFileSync(join(app, 'Contents', 'v'), 'utf8');
  const fake = (app: string, v: string) => { mkdirSync(join(app, 'Contents'), { recursive: true }); writeFileSync(join(app, 'Contents', 'v'), v); };
  beforeEach(() => {
    root = mkdtempSync(join(tmpdir(), 'sc-script-'));
    oldApp = join(root, "应用 程序 'x'", 'Sketch Canvas.app');
    newApp = join(root, '新的 下载', 'unpacked', 'Sketch Canvas.app');
    trashApp = join(root, "废纸篓 it's", 'Sketch Canvas 1.6.0.app');
    fake(oldApp, 'old');
    fake(newApp, 'new');
    // 假的 open：只记录参数，不真的打开
    mkdirSync(join(root, 'bin'));
    writeFileSync(join(root, 'bin', 'open'), '#!/bin/sh\nprintf \'%s\\n\' "$@" >> "$OPEN_LOG"\n', { mode: 0o755 });
  });
  afterEach(() => rmSync(root, { recursive: true, force: true }));

  function run(relaunch: boolean, openArgs: string[] = []): { code: number; log: string; opened: string } {
    const script = join(root, 'install.sh');
    const logFile = join(root, 'install.log');
    writeFileSync(script, buildInstallScript({ pid: 999999, oldApp, newApp, trashApp, relaunch, openArgs, logFile }), { mode: 0o700 });
    let code = 0;
    try {
      execFileSync('/bin/sh', [script], { stdio: 'ignore', env: { ...process.env, PATH: `${join(root, 'bin')}${delimiter}${process.env['PATH']}`, OPEN_LOG: join(root, 'open.log') } });
    } catch (e) {
      code = (e as { status: number }).status;
    }
    const read = (f: string) => (existsSync(f) ? readFileSync(f, 'utf8') : '');
    return { code, log: read(logFile), opened: read(join(root, 'open.log')) };
  }
  const stage = () => `${oldApp}.sketchcanvas-new`;

  it('引号', () => expect(shQuote("it's")).toBe(`'it'\\''s'`));
  it('成功替换，旧版进废纸篓，按要求重新打开', () => {
    const r = run(true, ["--user-data-dir=/tmp/a b'c"]);
    expect(r.code).toBe(0);
    expect(ver(oldApp)).toBe('new');
    expect(ver(trashApp)).toBe('old');
    expect(existsSync(newApp)).toBe(false);
    expect(r.opened).toBe(`-n\n${oldApp}\n--args\n--user-data-dir=/tmp/a b'c\n`);
  });
  it('退出时顺带安装：不重新打开', () => {
    expect(run(false).opened).toBe('');
    expect(ver(oldApp)).toBe('new');
  });
  it('复制失败：旧版原样', () => {
    rmSync(newApp, { recursive: true });
    const r = run(true);
    expect(r.code).toBe(1);
    expect(r.log).toContain('copy to');
    expect(ver(oldApp)).toBe('old');
    expect(existsSync(stage())).toBe(false);
    expect(r.opened).toContain(oldApp);
  });
  it('旧版移不进废纸篓：旧版原样', () => {
    writeFileSync(dirname(trashApp), '这里是个文件，不是目录');
    const r = run(false);
    expect(r.code).toBe(1);
    expect(r.log).toContain('moving old app to the trash failed');
    expect(ver(oldApp)).toBe('old');
    expect(existsSync(stage())).toBe(false);
  });
  it('新版移不到原位：从废纸篓移回旧版', () => {
    // 第二次 mv（暂存 → 原位）失败
    writeFileSync(join(root, 'bin', 'mv'), `#!/bin/sh\ncase "$1" in *.sketchcanvas-new) exit 1;; esac\nexec /bin/mv "$@"\n`, { mode: 0o755 });
    const r = run(false);
    expect(r.code).toBe(1);
    expect(r.log).toContain('restoring');
    expect(ver(oldApp)).toBe('old');
    expect(existsSync(trashApp)).toBe(false);
    expect(existsSync(stage())).toBe(false);
  });
});

describe('更新说明 Markdown', () => {
  it('只认 https 链接，原始 HTML 当文字', () => {
    expect(inline('[a](https://x.y) [b](http://x.y) [c](javascript:alert(1))').filter((p) => p.t === 'a')).toEqual([{ t: 'a', text: 'a', href: 'https://x.y' }]);
    expect(parseMd('<img src=x onerror=1>')).toEqual([{ t: 'p', inline: [{ t: 'text', text: '<img src=x onerror=1>' }] }]);
  });
  it('标题、列表、表格、代码块', () => {
    expect(parseMd('## A\n\n- x\n- y\n\n|a|b|\n|-|-|\n|1|2|\n\n```\nz\n```').map((b) => b.t)).toEqual(['h', 'ul', 'table', 'pre']);
  });
});
