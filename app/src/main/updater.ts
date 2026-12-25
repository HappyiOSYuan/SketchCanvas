/**
 * 检查更新与自动更新（主进程）。应用只有临时签名（mac）/ 没有签名（Windows），自己做：
 * macOS：下载发布页的通用包 zip，校验 sha512、解压、核对 bundle id 和版本，退出后由一段 sh 脚本换掉应用。
 * Windows：下载 NSIS 安装包，校验大小和 sha512，退出时再校验一次后静默运行它。
 * 只访问 api.github.com / github.com / *.githubusercontent.com（测试时用 SKETCHCANVAS_UPDATE_FEED），请求不带任何用户信息。
 */
import { BrowserWindow, app, ipcMain, shell } from 'electron';
import { execFile, spawn } from 'node:child_process';
import { accessSync, chmodSync, constants, createReadStream, createWriteStream, existsSync, mkdirSync, readFileSync, readdirSync, renameSync, rmSync, statSync, writeFileSync } from 'node:fs';
import type { WriteStream } from 'node:fs';
import { homedir } from 'node:os';
import { basename, dirname, join, win32 } from 'node:path';
import { fileURLToPath } from 'node:url';
import { promisify } from 'node:util';
import { DEFAULT_UPDATE_PREFS } from '../shared/updateTypes';
import type { UpdateInstallResult, UpdatePrefs, UpdateSnapshot, UpdateState } from '../shared/updateTypes';
import { installAtQuit } from './closeIntent';
import { t } from './i18n';
import { readSettings, writeSettings } from './settings';
import { UpdateError, appBundleFromExe, buildInstallScript, checkReplaceLocation, checkWinLocation, fileMatchesSync, isNewer, launchWinInstaller, plistString, resolveRelease, sanitizePrefs, sha512File, trashName } from './updateLogic';
import type { Lookup, ReleaseInfo } from './updateLogic';

const execFileP = promisify(execFile);

const REPO = 'HappyiOSYuan/SketchCanvas';
const RELEASES_PAGE = `https://github.com/${REPO}/releases/latest`;
const BUNDLE_ID = 'local.sketchcanvas.app';
const APP_NAME = 'Sketch Canvas.app';
const USER_AGENT = 'SketchCanvas-Updater';
const FIRST_CHECK_MS = 30_000;
const CHECK_EVERY_MS = 6 * 60 * 60 * 1000;
const ALLOWED_HOSTS = [/^api\.github\.com$/, /^github\.com$/, /(^|\.)githubusercontent\.com$/];

const feedEnv = process.env['SKETCHCANVAS_UPDATE_FEED']?.trim() || '';

// ---- 传输 ----

function assertAllowed(url: string): void {
  if (feedEnv) return;
  const u = new URL(url);
  if (u.protocol !== 'https:' || !ALLOWED_HOSTS.some((re) => re.test(u.hostname))) throw new UpdateError('other', () => t('不允许访问 {host}', { host: u.hostname }));
}

async function request(url: string, accept: string, signal?: AbortSignal): Promise<Response> {
  let res: Response;
  try {
    res = await fetch(url, { headers: { 'User-Agent': USER_AGENT, Accept: accept }, signal });
  } catch (e) {
    if ((e as Error)?.name === 'AbortError') throw e;
    throw new UpdateError('network', () => t('无法连接更新服务器，请检查网络'));
  }
  const status = res.status;
  if (status === 403 || status === 429) throw new UpdateError('network', () => t('更新服务器暂时拒绝了请求，请稍后再试'));
  if (!res.ok) throw new UpdateError('network', () => t('更新服务器返回 {status}', { status }));
  return res;
}

async function fetchText(url: string): Promise<string> {
  assertAllowed(url);
  if (url.startsWith('file:')) {
    try {
      return readFileSync(fileURLToPath(url), 'utf8');
    } catch {
      throw new UpdateError('network', () => t('读取更新源失败'));
    }
  }
  return (await request(url, 'application/vnd.github+json, */*')).text();
}

/** 等写缓冲排空（写出错也放行），监听用完就摘 */
function drained(out: WriteStream): Promise<void> {
  return new Promise((resolve) => {
    const done = () => { out.off('drain', done); out.off('error', done); resolve(); };
    out.on('drain', done);
    out.on('error', done);
  });
}

/** 把地址（https 或 file）流式写进 dest，边写边报字节数 */
async function download(url: string, dest: string, signal: AbortSignal, onBytes: (bytes: number, total: number) => void): Promise<void> {
  assertAllowed(url);
  let total = 0;
  let source: AsyncIterable<Uint8Array>;
  if (url.startsWith('file:')) {
    const file = fileURLToPath(url);
    total = statSync(file).size;
    source = createReadStream(file);
  } else {
    const res = await request(url, '*/*', signal);
    total = Number(res.headers.get('content-length')) || 0;
    source = res.body as unknown as AsyncIterable<Uint8Array>;
  }
  const out = createWriteStream(dest);
  let writeError: Error | null = null;
  out.on('error', (e) => { writeError = e; });
  try {
    let bytes = 0;
    try {
      for await (const chunk of source) {
        if (signal.aborted) throw new DOMException('aborted', 'AbortError');
        if (writeError) throw writeError;
        if (!out.write(chunk)) await drained(out);
        bytes += chunk.length;
        onBytes(bytes, total);
      }
    } catch (e) {
      if ((e as Error)?.name === 'AbortError' || e === writeError) throw e;
      throw new UpdateError('network', () => t('下载中断，网络可能断开了'));
    }
    await new Promise<void>((resolve, reject) => out.end((e?: Error | null) => (e ? reject(e) : resolve())));
    if (writeError) throw writeError;
  } catch (e) {
    out.destroy();
    throw e;
  }
}

// ---- 更新器 ----

class Updater {
  private state: UpdateState = { kind: 'idle' };
  private errorText: (() => string) | null = null;
  private prefs: UpdatePrefs = { ...DEFAULT_UPDATE_PREFS };
  private found: Exclude<Lookup, { kind: 'latest' }> | null = null;
  private abort: AbortController | null = null;
  private installStarted = false;
  /** 点了「重启并更新」；应用真的退出时才开始安装 */
  private installRequested = false;
  private lastCheckedAt = 0;
  private lastPush = 0;
  private dlBytes = 0;
  /** 校验过的更新：mac 是解压出来的新应用，win32 是安装包 */
  private readyApp: string | null = null;
  /** win32：安装包应有的内容（来自发布信息），运行前再核对 */
  private readySum: { sha512: string; size: number } | null = null;

  readonly enabled: boolean;

  constructor(private readonly settingsFile: string, isShot: boolean, private readonly platform: NodeJS.Platform) {
    this.enabled = !isShot && app.isPackaged;
    this.prefs = sanitizePrefs(readSettings(settingsFile)['update']);
  }

  snapshot(): UpdateSnapshot {
    const f = this.found;
    return {
      state: this.state.kind === 'error' && this.errorText ? { ...this.state, message: this.errorText() } : this.state,
      prefs: this.prefs,
      current: app.getVersion(),
      enabled: this.enabled,
      release: f ? { version: f.version, notes: f.notes, date: f.date, size: f.kind === 'update' ? f.zip.size : 0 } : null,
      lastCheckedAt: this.lastCheckedAt,
    };
  }

  push(force = true): void {
    const now = Date.now();
    if (!force && now - this.lastPush < 100) return;
    this.lastPush = now;
    const snap = this.snapshot();
    for (const win of BrowserWindow.getAllWindows()) if (!win.isDestroyed()) win.webContents.send('update:state', snap);
  }

  private set(state: UpdateState): void {
    this.state = state;
    this.push();
  }

  private fail(e: unknown, phase: 'check' | 'download', version?: string): void {
    const err = e instanceof UpdateError ? e : new UpdateError('other', () => (e instanceof Error ? e.message : String(e)));
    this.errorText = err.text;
    this.set({ kind: 'error', errorKind: err.errorKind, message: err.text(), version, phase, bytes: this.dlBytes || undefined, ...err.extra });
  }

  private upToDate(): void {
    this.set({ kind: 'up-to-date', checkedAt: Date.now() });
  }

  setPrefs(patch: unknown): UpdatePrefs {
    this.prefs = sanitizePrefs(patch, this.prefs);
    try {
      writeSettings(this.settingsFile, { update: this.prefs });
    } catch {
      /* 写不进：只在本次运行里生效 */
    }
    this.push();
    return this.prefs;
  }

  // -- 定时 --

  start(): void {
    if (!this.enabled) return;
    this.cleanOldDownloads();
    const scheduled = () => { if (this.prefs.autoCheck) void this.check(true); };
    setTimeout(scheduled, FIRST_CHECK_MS).unref();
    setInterval(scheduled, CHECK_EVERY_MS).unref();
  }

  // -- 检查 --

  async check(auto = false): Promise<void> {
    if (!this.enabled) return;
    if (this.state.kind === 'checking' || this.state.kind === 'downloading' || this.installStarted || this.installRequested) return;
    if (this.state.kind === 'ready' && auto) return;
    const before = this.state;
    this.dlBytes = 0;
    this.set({ kind: 'checking' });
    try {
      const found = await this.lookUp();
      this.lastCheckedAt = Date.now();
      if (before.kind === 'ready' && found.kind === 'update' && before.version === found.version) {
        this.found = found;
        this.set(before);
        return;
      }
      this.readyApp = null;
      this.found = found.kind === 'latest' ? null : found;
      if (found.kind === 'latest' || (auto && this.prefs.skippedVersion === found.version)) {
        this.upToDate();
        return;
      }
      if (found.kind === 'nopackage') {
        this.fail(new UpdateError('nopackage', () => t('这个版本没有自动更新包')), 'check', found.version);
        return;
      }
      const blocked = this.locationError();
      if (blocked) {
        this.fail(blocked, 'check', found.version);
        return;
      }
      this.set({ kind: 'available', version: found.version });
      if (this.prefs.autoDownload && this.prefs.skippedVersion !== found.version) void this.startDownload();
    } catch (e) {
      // 自动检查失败不打扰；已经下载好的版本也不因为一次检查失败而丢掉
      if (auto || before.kind === 'ready') this.set(before);
      else this.fail(e, 'check');
    }
  }

  private async lookUp(): Promise<Lookup> {
    const base = feedEnv && (feedEnv.endsWith('/') ? feedEnv : `${feedEnv}/`);
    const url = base ? `${base}release.json` : `https://api.github.com/repos/${REPO}/releases/latest`;
    const text = await fetchText(url);
    let rel: ReleaseInfo;
    try {
      rel = JSON.parse(text) as ReleaseInfo;
    } catch {
      throw new UpdateError('other', () => t('发布信息无法解析'));
    }
    return resolveRelease(rel, app.getVersion(), (a) => (base ? new URL(encodeURIComponent(a.name), base).href : (a.browser_download_url ?? '')), fetchText, this.platform);
  }

  // -- 下载 --

  async startDownload(): Promise<void> {
    const found = this.found;
    if (!found || found.kind !== 'update' || this.installStarted || this.installRequested) return;
    if (!(this.state.kind === 'available' || this.state.kind === 'error')) return;
    this.abort = new AbortController();
    this.dlBytes = 0;
    try {
      await this.fetchAndUnpack(found, this.abort.signal);
    } catch (e) {
      if ((e as Error)?.name !== 'AbortError') this.fail(e, 'download', found.version);
      else if (this.prefs.skippedVersion === found.version) this.upToDate();
      else this.set({ kind: 'available', version: found.version });
    } finally {
      this.abort = null;
    }
  }

  private updateDir(version: string): string {
    return join(app.getPath('temp'), 'sketchcanvas-update', version);
  }

  private location() {
    if (this.platform === 'win32') {
      return checkWinLocation(app.getPath('exe'), {
        exists: existsSync,
        // Windows 上 accessSync 不看 ACL，要真的写一个文件试试
        canWrite: (dir) => {
          const probe = join(dir, `.sketchcanvas-write-${process.pid}`);
          try {
            writeFileSync(probe, '');
            rmSync(probe, { force: true });
            return true;
          } catch {
            return false;
          }
        },
      }, { dirname: win32.dirname, join });
    }
    return checkReplaceLocation(appBundleFromExe(app.getPath('exe')), (dir) => {
      try {
        accessSync(dir, constants.W_OK);
        return true;
      } catch {
        return false;
      }
    });
  }

  private locationError(): UpdateError | null {
    const loc = this.location();
    if (loc.ok) return null;
    const exe = app.getPath('exe');
    const path = this.platform === 'win32' ? win32.dirname(exe) : appBundleFromExe(exe) ?? exe;
    return new UpdateError('location', loc.reason, { reason: loc.code, path });
  }

  private async fetchAndUnpack(found: Extract<Lookup, { kind: 'update' }>, signal: AbortSignal): Promise<void> {
    const { version, zip, zipUrl } = found;
    const blocked = this.locationError();
    if (blocked) throw blocked;
    const dir = this.updateDir(version);
    const unpacked = join(dir, 'unpacked');
    const marker = join(dir, '.verified');
    const newApp = join(unpacked, APP_NAME);
    const isWin = this.platform === 'win32';
    const installer = join(dir, basename(zip.url));
    if (isWin) {
      // 标记只说明下载完过；内容每次都对着发布信息重新算
      if (existsSync(marker) && fileMatchesSync(installer, zip)) {
        this.ready(installer, version, zip);
        return;
      }
    } else if (existsSync(marker) && (await this.checkBundle(newApp, version).then(() => true, () => false))) {
      this.ready(newApp, version);
      return;
    }
    rmSync(dir, { recursive: true, force: true });
    mkdirSync(dir, { recursive: true });
    const zipPath = join(dir, basename(zip.url));
    const part = `${zipPath}.part`;
    this.set({ kind: 'downloading', version, percent: 0, bytes: 0, total: zip.size });
    try {
      await download(zipUrl, part, signal, (bytes, total) => {
        const all = total || zip.size;
        this.dlBytes = bytes;
        this.state = { kind: 'downloading', version, percent: all > 0 ? Math.min(100, (bytes / all) * 100) : 0, bytes, total: all };
        this.push(false);
      });
    } catch (e) {
      rmSync(part, { force: true });
      throw e;
    }
    renameSync(part, zipPath);
    if ((isWin && zip.size > 0 && statSync(zipPath).size !== zip.size) || (await sha512File(zipPath)) !== zip.sha512) {
      rmSync(dir, { recursive: true, force: true });
      throw new UpdateError('verify', () => t('校验失败：下载的文件与发布的不一致，已删除，请重试'));
    }
    if (isWin) {
      writeFileSync(marker, version);
      this.ready(zipPath, version, zip);
      return;
    }
    try {
      await execFileP('ditto', ['-x', '-k', zipPath, unpacked]);
      await this.checkBundle(newApp, version);
    } catch (e) {
      rmSync(dir, { recursive: true, force: true });
      throw e instanceof UpdateError ? e : new UpdateError('verify', () => t('校验失败：更新包无法解压'));
    }
    rmSync(zipPath, { force: true });
    writeFileSync(marker, version);
    this.ready(newApp, version);
  }

  private ready(newApp: string, version: string, sum: { sha512: string; size: number } | null = null): void {
    // 解压期间点了「跳过这个版本」
    if (this.prefs.skippedVersion === version) {
      this.upToDate();
      return;
    }
    this.readyApp = newApp;
    this.readySum = sum;
    this.set({ kind: 'ready', version });
  }

  /** 解压出来的必须是 Sketch Canvas（bundle id 相同）且是目标版本 */
  private async checkBundle(appDir: string, version: string): Promise<void> {
    let xml: string;
    try {
      xml = (await execFileP('plutil', ['-convert', 'xml1', '-o', '-', join(appDir, 'Contents', 'Info.plist')])).stdout;
    } catch {
      throw new UpdateError('verify', () => t('校验失败：更新包里没有应用'));
    }
    if (plistString(xml, 'CFBundleIdentifier') !== BUNDLE_ID) throw new UpdateError('verify', () => t('校验失败：更新包不是 Sketch Canvas'));
    if (plistString(xml, 'CFBundleShortVersionString') !== version) throw new UpdateError('verify', () => t('校验失败：更新包的版本不对'));
  }

  // -- 安装 --

  private installBlocked(): string | null {
    if (!this.readyApp || !existsSync(this.readyApp)) return t('更新包已不在，请重新下载');
    const loc = this.location();
    return loc.ok ? null : loc.reason();
  }

  install(): UpdateInstallResult {
    if (this.state.kind !== 'ready') return { ok: false, message: t('没有已下载的更新') };
    if (this.installStarted) return { ok: true };
    const err = this.installBlocked();
    // 点按钮时就核对一次，换过的文件在界面上说出来（退出时启动前还会再核对）
    if (!err && this.platform === 'win32' && !fileMatchesSync(this.readyApp as string, this.readySum as { sha512: string; size: number })) {
      const changed = new UpdateError('verify', () => t('校验失败：下载的文件与发布的不一致，已删除，请重试'));
      const version = this.found?.version;
      this.discardInstaller();
      this.fail(changed, 'download', version);
      return { ok: false, message: changed.text() };
    }
    if (err) {
      // 临时目录里的更新包被清掉了：回到可下载
      if (this.found && !(this.readyApp && existsSync(this.readyApp))) this.set({ kind: 'available', version: this.found.version });
      return { ok: false, message: err };
    }
    // 此刻什么都没动：窗口还可能拒绝关闭（有未保存改动）
    this.installRequested = true;
    app.quit();
    return { ok: true };
  }

  /** 用户选了留下：以后普通退出不能再自动重开 */
  cancelInstall(): void {
    this.installRequested = false;
  }

  /** 和发布的对不上的安装包不留 */
  private discardInstaller(): void {
    try {
      if (this.readyApp) rmSync(dirname(this.readyApp), { recursive: true, force: true });
    } catch {
      /* 删不掉也不会运行它 */
    }
    this.readyApp = null;
    this.readySum = null;
  }

  private installOnWindows(relaunch: boolean): void {
    const sum = this.readySum as { sha512: string; size: number };
    const result = launchWinInstaller(
      { installer: this.readyApp as string, ...sum, installDir: win32.dirname(app.getPath('exe')), relaunch },
      spawn,
    );
    if (result === 'started') {
      this.installStarted = true;
      return;
    }
    if (result === 'changed') this.discardInstaller();
    // 点的是「重启并更新」：装不了也要把旧版开回来
    if (relaunch) app.relaunch();
  }

  /** `will-quit` 时调。mac：启动换应用的脚本（它等本进程退出后才动手）；win32：启动安装包 */
  onQuit(): void {
    const how = installAtQuit({ requested: this.installRequested, started: this.installStarted, ready: this.state.kind === 'ready', onQuit: this.prefs.installOnQuit });
    if (!how || this.installBlocked()) return;
    if (this.platform === 'win32') {
      this.installOnWindows(how === 'relaunch');
      return;
    }
    const bundle = appBundleFromExe(app.getPath('exe')) as string;
    const newApp = this.readyApp as string;
    const trashDir = process.env['SKETCHCANVAS_UPDATE_TRASH'] || join(homedir(), '.Trash');
    const trashApp = join(trashDir, trashName(app.getVersion(), (n) => existsSync(join(trashDir, n))));
    const dir = dirname(newApp);
    const script = join(dir, 'install.sh');
    const openArgs = app.commandLine.hasSwitch('user-data-dir') ? [`--user-data-dir=${app.getPath('userData')}`] : [];
    try {
      writeFileSync(script, buildInstallScript({ pid: process.pid, oldApp: bundle, newApp, trashApp, relaunch: how === 'relaunch', openArgs, logFile: join(dir, 'install.log') }));
      chmodSync(script, 0o700);
      spawn('/bin/sh', [script], { detached: true, stdio: 'ignore' }).unref();
      this.installStarted = true;
    } catch {
      /* 脚本起不来：旧版原样留着 */
    }
  }

  // -- 其他 --

  skip(version: string): void {
    this.setPrefs({ skippedVersion: version });
    if (this.state.kind === 'downloading') this.abort?.abort();
    else if (this.state.kind === 'available' || this.state.kind === 'ready' || this.state.kind === 'error') {
      this.readyApp = null;
      this.upToDate();
    }
  }

  openRelease(): void {
    const url = this.found?.htmlUrl ?? '';
    void shell.openExternal(url.startsWith('https://github.com/') ? url : RELEASES_PAGE);
  }

  /** 临时目录里不比当前新的旧下载没用了 */
  private cleanOldDownloads(): void {
    const root = join(app.getPath('temp'), 'sketchcanvas-update');
    try {
      for (const name of readdirSync(root)) {
        if (isNewer(name, app.getVersion())) continue;
        try {
          rmSync(join(root, name), { recursive: true, force: true });
        } catch {
          /* Windows：刚装完时安装包可能还在运行，下次再删 */
        }
      }
    } catch {
      /* 还没有这个目录 */
    }
  }
}

let updater: Updater | null = null;

export function initUpdater(opts: { settingsFile: string; isShot: boolean; platform?: NodeJS.Platform }): void {
  const u = new Updater(opts.settingsFile, opts.isShot, opts.platform ?? process.platform);
  updater = u;
  ipcMain.handle('update:get-state', () => u.snapshot());
  ipcMain.handle('update:check', () => u.check(false));
  // 下载进度走 update:state，不让界面等下载完
  ipcMain.handle('update:download', () => { void u.startDownload(); });
  ipcMain.handle('update:install', () => u.install());
  ipcMain.handle('update:skip', (_e, version: unknown) => { if (typeof version === 'string') u.skip(version); });
  ipcMain.handle('update:open-release', () => u.openRelease());
  ipcMain.handle('update:set-prefs', (_e, patch: unknown) => u.setPrefs(patch));
  u.start();
}

export const updaterWillQuit = (): void => updater?.onQuit();
export const updaterCancelInstall = (): void => updater?.cancelInstall();
/** 界面语言变了：把当前状态（含错误文字）重发一次 */
export const updaterRefresh = (): void => updater?.push();
