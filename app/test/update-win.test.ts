import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  checkWinLocation, fileMatchesSync, launchWinInstaller, parseUpdateYml, pickPackage, resolveRelease, winInstallerArgs,
} from '../src/main/updateLogic';
import type { ReleaseInfo, SpawnInstaller } from '../src/main/updateLogic';
import type { UpdateSnapshot } from '../src/shared/updateTypes';

const fake = vi.hoisted(() => ({
  paths: { temp: '', exe: '' },
  handlers: new Map<string, (...args: unknown[]) => unknown>(),
  quit: vi.fn(),
  relaunch: vi.fn(),
  spawn: vi.fn(),
}));
vi.mock('electron', () => ({
  app: { isPackaged: true, getVersion: () => '1.7.0', getPath: (k: 'temp' | 'exe') => fake.paths[k], quit: fake.quit, relaunch: fake.relaunch },
  BrowserWindow: { getAllWindows: () => [] },
  ipcMain: { handle: (name: string, fn: (...args: unknown[]) => unknown) => fake.handlers.set(name, fn) },
  shell: { openExternal: vi.fn() },
}));
vi.mock('node:child_process', async (original) => ({ ...(await original<typeof import('node:child_process')>()), spawn: fake.spawn }));

const sha = (s: string) => createHash('sha512').update(s).digest('base64');
const SETUP = 'Sketch-Canvas-1.8.0-win-x64-setup.exe';
const BODY = '假的安装包';
const yml = (name = SETUP, body = BODY) => `version: 1.8.0
files:
  - url: ${name}
    sha512: ${sha(body)}
    size: ${Buffer.byteLength(body)}
path: ${name}
sha512: ${sha(body)}
releaseDate: '2026-12-24T09:00:00.000Z'
`;

describe('latest.yml 与发布信息', () => {
  const asset = (name: string) => ({ name, browser_download_url: `https://github.com/x/${name}` });
  const full: ReleaseInfo = { tag_name: 'v1.8.0', assets: ['latest.yml', 'latest-mac.yml', SETUP].map(asset) };
  const run = (rel: ReleaseInfo, text = yml()) => resolveRelease(rel, '1.7.0', (a) => a.browser_download_url ?? '', async (url) => {
    expect(url.endsWith('/latest.yml')).toBe(true);
    return text;
  }, 'win32');

  it('选 x64 安装包', async () => {
    expect(pickPackage(parseUpdateYml(yml()), 'win32')).toEqual({ url: SETUP, sha512: sha(BODY), size: Buffer.byteLength(BODY) });
    expect(pickPackage(parseUpdateYml(yml()), 'darwin')).toBeNull();
    expect(pickPackage(parseUpdateYml(yml('Sketch-Canvas-1.8.0-win-arm64-setup.exe')), 'win32')).toBeNull();
    expect(await run(full)).toMatchObject({ kind: 'update', version: '1.8.0', zipUrl: `https://github.com/x/${SETUP}` });
  });
  it('缺 yml 或安装包时 nopackage', async () => {
    for (const missing of ['latest.yml', SETUP]) {
      expect(await run({ ...full, assets: full.assets!.filter((a) => a.name !== missing) })).toMatchObject({ kind: 'nopackage' });
    }
    expect(await run(full, yml('other.exe'))).toMatchObject({ kind: 'nopackage' });
  });
});

it('参数：/D 在最后、不加引号；只有重启并更新才 --force-run', () => {
  const installDir = 'C:\\Users\\张 三\\AppData\\Local\\Programs\\Sketch Canvas';
  expect(winInstallerArgs({ installDir, relaunch: true })).toEqual(['--updated', '/S', '--force-run', `/D=${installDir}`]);
  expect(winInstallerArgs({ installDir, relaunch: false })).toEqual(['--updated', '/S', `/D=${installDir}`]);
});

it('位置检查：要有卸载程序且目录可写', () => {
  const exe = 'D:\\工具 箱\\Sketch Canvas\\Sketch Canvas.exe';
  const installed = (f: string) => f === 'D:\\工具 箱\\Sketch Canvas\\Uninstall Sketch Canvas.exe';
  expect(checkWinLocation(exe, { exists: installed, canWrite: (d) => d === 'D:\\工具 箱\\Sketch Canvas' })).toEqual({ ok: true });
  expect(checkWinLocation(exe, { exists: () => false, canWrite: () => true })).toMatchObject({ ok: false, code: 'win-setup' });
  expect(checkWinLocation(exe, { exists: installed, canWrite: () => false })).toMatchObject({ ok: false, code: 'win-dir' });
});

describe('启动安装包', () => {
  let dir: string;
  beforeEach(() => { dir = mkdtempSync(join(tmpdir(), 'sc-nsis-')); writeFileSync(join(dir, 'setup.exe'), BODY); });
  afterEach(() => rmSync(dir, { recursive: true, force: true }));
  const input = () => ({ installer: join(dir, 'setup.exe'), sha512: sha(BODY), size: Buffer.byteLength(BODY), installDir: 'C:\\a b', relaunch: true });
  const child = (pid?: number) => ({ pid, on: vi.fn(), unref: vi.fn() });

  it('不经 cmd，verbatim 传参，argv0 自带引号', () => {
    const spawn = vi.fn<SpawnInstaller>(() => child(42));
    expect(launchWinInstaller(input(), spawn)).toBe('started');
    expect(spawn).toHaveBeenCalledWith(input().installer, ['--updated', '/S', '--force-run', '/D=C:\\a b'],
      expect.objectContaining({ detached: true, windowsVerbatimArguments: true, argv0: `"${input().installer}"` }));
  });
  it('文件被换过或没了：不运行', () => {
    const spawn = vi.fn<SpawnInstaller>(() => child(42));
    writeFileSync(join(dir, 'setup.exe'), BODY.replace('假', '真')); // 大小相同，内容不同
    expect(launchWinInstaller(input(), spawn)).toBe('changed');
    rmSync(join(dir, 'setup.exe'));
    expect(fileMatchesSync(input().installer, input())).toBe(false);
    expect(launchWinInstaller(input(), spawn)).toBe('changed');
    expect(spawn).not.toHaveBeenCalled();
  });
  it('起不来', () => {
    expect(launchWinInstaller(input(), () => child())).toBe('failed');
    expect(launchWinInstaller(input(), () => { throw new Error('EACCES'); })).toBe('failed');
  });
});

describe('更新器整条链路（platform: win32，假 electron 和本地更新源）', () => {
  let root: string;
  let installDir: string;
  let updateDir: string;

  beforeEach(() => {
    root = mkdtempSync(join(tmpdir(), 'sc-winup-'));
    installDir = join(root, '安装 目录', 'Sketch Canvas');
    mkdirSync(installDir, { recursive: true });
    writeFileSync(join(installDir, 'Uninstall Sketch Canvas.exe'), '');
    const feed = join(root, 'feed');
    mkdirSync(feed);
    writeFileSync(join(feed, 'release.json'), JSON.stringify({ tag_name: 'v1.8.0', assets: [{ name: 'latest.yml' }, { name: SETUP }] }));
    writeFileSync(join(feed, 'latest.yml'), yml());
    writeFileSync(join(feed, SETUP), BODY);
    fake.paths.temp = join(root, 'temp');
    fake.paths.exe = join(installDir, 'Sketch Canvas.exe');
    updateDir = join(root, 'temp', 'sketchcanvas-update', '1.8.0');
    fake.spawn.mockReset().mockReturnValue({ pid: 42, on: vi.fn(), unref: vi.fn() });
    fake.quit.mockReset();
    fake.relaunch.mockReset();
    vi.stubEnv('SKETCHCANVAS_UPDATE_FEED', pathToFileURL(feed).href);
  });
  afterEach(() => {
    vi.unstubAllEnvs();
    rmSync(root, { recursive: true, force: true });
  });

  /** 相当于重开一次应用 */
  async function launch(autoDownload = true) {
    vi.resetModules();
    const m = await import('../src/main/updater');
    const settingsFile = join(root, 'settings.json');
    writeFileSync(settingsFile, JSON.stringify({ update: { autoDownload } }));
    m.initUpdater({ settingsFile, isShot: false, platform: 'win32' });
    const call = (name: string, ...args: unknown[]) => fake.handlers.get(`update:${name}`)!({}, ...args);
    const state = () => (call('get-state') as UpdateSnapshot).state;
    const until = (kind: string) => vi.waitFor(() => expect(state().kind).toBe(kind));
    return { m, call, state, until, check: async () => { await call('check'); } };
  }
  const feedFile = () => join(root, 'feed', SETUP);
  const installer = () => join(updateDir, SETUP);

  it('下载、重启并更新', async () => {
    const u = await launch();
    await u.check();
    await u.until('ready');
    expect(readFileSync(installer(), 'utf8')).toBe(BODY);
    expect(u.call('install')).toEqual({ ok: true });
    expect(fake.spawn).not.toHaveBeenCalled(); // 真的退出时才装
    u.m.updaterWillQuit();
    expect(fake.spawn).toHaveBeenCalledTimes(1);
    expect(fake.spawn.mock.calls[0][1]).toEqual(['--updated', '/S', '--force-run', `/D=${installDir}`]);
    expect(fake.relaunch).not.toHaveBeenCalled();
  });

  it('退出时安装不打开；标记在下次启动复用', async () => {
    const first = await launch();
    await first.check();
    await first.until('ready');
    rmSync(feedFile()); // 再下载就会失败
    const second = await launch();
    await second.check();
    await second.until('ready');
    second.m.updaterWillQuit();
    expect(fake.spawn.mock.calls[0][1]).toEqual(['--updated', '/S', `/D=${installDir}`]);
  });

  it('标记还在但文件被换：重新下载', async () => {
    const first = await launch();
    await first.check();
    await first.until('ready');
    writeFileSync(installer(), '别的东西');
    const second = await launch();
    await second.check();
    await second.until('ready');
    expect(readFileSync(installer(), 'utf8')).toBe(BODY);
  });

  it('下载好后文件被换：点按钮时拒绝，能重试', async () => {
    const u = await launch();
    await u.check();
    await u.until('ready');
    writeFileSync(installer(), '别的东西');
    expect(u.call('install')).toMatchObject({ ok: false });
    expect(u.state()).toMatchObject({ kind: 'error', errorKind: 'verify' });
    expect(existsSync(installer())).toBe(false);
    expect(fake.quit).not.toHaveBeenCalled();
    u.call('download');
    await u.until('ready');
  });

  it('下载好后文件被换：退出时不运行', async () => {
    const u = await launch();
    await u.check();
    await u.until('ready');
    writeFileSync(installer(), '别的东西');
    u.m.updaterWillQuit();
    expect(fake.spawn).not.toHaveBeenCalled();
    expect(existsSync(installer())).toBe(false);
  });

  it('安装包起不来：重启并更新时开回旧版，下载留着', async () => {
    fake.spawn.mockReturnValue({ pid: undefined, on: vi.fn(), unref: vi.fn() });
    const u = await launch();
    await u.check();
    await u.until('ready');
    u.call('install');
    u.m.updaterWillQuit();
    expect(fake.relaunch).toHaveBeenCalledTimes(1);
    expect(existsSync(installer())).toBe(true);
  });

  it('下载内容和发布的不一致', async () => {
    writeFileSync(feedFile(), '坏的');
    const u = await launch();
    await u.check();
    await u.until('error');
    expect(u.state()).toMatchObject({ errorKind: 'verify' });
    expect(existsSync(installer())).toBe(false);
  });

  it('不是安装包装的：不下载，给出原因', async () => {
    rmSync(join(installDir, 'Uninstall Sketch Canvas.exe'));
    const u = await launch();
    await u.check();
    expect(u.state()).toMatchObject({ kind: 'error', errorKind: 'location', reason: 'win-setup', version: '1.8.0' });
    expect(existsSync(updateDir)).toBe(false);
  });
});
