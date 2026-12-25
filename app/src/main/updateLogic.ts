/** 更新器里不依赖 electron 的部分：版本比较、发布信息、latest(-mac).yml、校验、安装脚本 / 安装包参数。单元测试直接跑。 */
import { createHash } from 'node:crypto';
import { closeSync, createReadStream, openSync, readSync, statSync } from 'node:fs';
import { win32 } from 'node:path';
import { DEFAULT_UPDATE_PREFS } from '../shared/updateTypes';
import type { UpdateErrorKind, UpdatePrefs, UpdateState } from '../shared/updateTypes';
import { t } from './i18n';

/** 文字用函数给：界面语言中途切换时，已经出的错也跟着换 */
export class UpdateError extends Error {
  constructor(
    readonly errorKind: UpdateErrorKind,
    readonly text: () => string,
    readonly extra: { reason?: LocationCode; path?: string } = {},
  ) {
    super(text());
  }
}

// ---- 版本号 ----

interface Semver { core: number[]; pre: string[] }

export function parseSemver(input: string): Semver | null {
  const m = /^v?(\d+)\.(\d+)\.(\d+)(?:-([0-9A-Za-z.-]+))?(?:\+[0-9A-Za-z.-]+)?$/.exec(input.trim());
  if (!m) return null;
  return { core: [Number(m[1]), Number(m[2]), Number(m[3])], pre: m[4] ? m[4].split('.') : [] };
}

/** -1、0、1；有一边不是版本号时 null。预发布版排在正式版之前。 */
export function compareSemver(a: string, b: string): -1 | 0 | 1 | null {
  const x = parseSemver(a);
  const y = parseSemver(b);
  if (!x || !y) return null;
  for (let i = 0; i < 3; i++) if (x.core[i] !== y.core[i]) return x.core[i] < y.core[i] ? -1 : 1;
  if (x.pre.length === 0 && y.pre.length === 0) return 0;
  if (x.pre.length === 0) return 1;
  if (y.pre.length === 0) return -1;
  for (let i = 0; i < Math.max(x.pre.length, y.pre.length); i++) {
    const p = x.pre[i];
    const q = y.pre[i];
    if (p === undefined) return -1;
    if (q === undefined) return 1;
    if (p === q) continue;
    const pn = /^\d+$/.test(p);
    const qn = /^\d+$/.test(q);
    if (pn && qn) return Number(p) < Number(q) ? -1 : 1;
    if (pn) return -1;
    if (qn) return 1;
    return p < q ? -1 : 1;
  }
  return 0;
}

export const isNewer = (candidate: string, current: string): boolean => compareSemver(candidate, current) === 1;

// ---- latest-mac.yml / latest.yml（electron-builder 写的） ----

export interface UpdateFile { url: string; sha512: string; size: number }
export interface UpdateYml { version: string; files: UpdateFile[]; releaseDate: string }

const unquote = (v: string): string => {
  const s = v.trim();
  return s.length >= 2 && ((s.startsWith("'") && s.endsWith("'")) || (s.startsWith('"') && s.endsWith('"'))) ? s.slice(1, -1) : s;
};

/** electron-builder 写出的那一小部分 YAML：顶层标量和 `files:` 下的一组扁平映射。 */
export function parseUpdateYml(text: string): UpdateYml {
  const top: Record<string, string> = {};
  const files: Record<string, string>[] = [];
  let inFiles = false;
  let cur: Record<string, string> | null = null;
  for (const raw of text.split(/\r?\n/)) {
    if (!raw.trim() || raw.trim().startsWith('#')) continue;
    if (!/^\s/.test(raw)) {
      inFiles = false;
      cur = null;
      const m = /^([A-Za-z0-9_]+):\s*(.*)$/.exec(raw);
      if (!m) continue;
      if (m[1] === 'files') inFiles = true;
      else top[m[1]] = unquote(m[2]);
      continue;
    }
    if (!inFiles) continue;
    const item = /^\s*-\s+([A-Za-z0-9_]+):\s*(.*)$/.exec(raw);
    if (item) {
      cur = { [item[1]]: unquote(item[2]) };
      files.push(cur);
      continue;
    }
    const field = /^\s+([A-Za-z0-9_]+):\s*(.*)$/.exec(raw);
    if (field && cur) cur[field[1]] = unquote(field[2]);
  }
  if (!top.version) throw new Error('update yml has no version');
  const list = files.filter((f) => f.url && f.sha512).map((f) => ({ url: f.url, sha512: f.sha512, size: Number(f.size) || 0 }));
  if (list.length === 0 && top.path && top.sha512) list.push({ url: top.path, sha512: top.sha512, size: 0 });
  return { version: top.version, files: list, releaseDate: top.releaseDate ?? '' };
}

/** 通用包的 zip（`Sketch-Canvas-<版本>-universal.zip`） */
export function pickMacZip(y: UpdateYml): UpdateFile | null {
  return y.files.find((f) => f.url.endsWith('-universal.zip')) ?? null;
}

/** Windows 安装包的文件名 */
export const winSetupName = (version: string): string => `Sketch-Canvas-${version}-win-x64-setup.exe`;

/** 这个平台读哪个 yml */
export const updateYmlName = (platform: NodeJS.Platform): string => (platform === 'win32' ? 'latest.yml' : 'latest-mac.yml');

/** 这个平台自动更新下载哪个文件 */
export function pickPackage(y: UpdateYml, platform: NodeJS.Platform = process.platform): UpdateFile | null {
  if (platform !== 'win32') return pickMacZip(y);
  return y.files.find((f) => f.url === winSetupName(y.version)) ?? null;
}

// ---- 发布信息 ----

/** GitHub `releases/latest` 里用到的字段 */
export interface ReleaseInfo {
  tag_name?: string;
  body?: string;
  published_at?: string;
  html_url?: string;
  assets?: { name: string; browser_download_url?: string; size?: number }[];
}

interface Offer { version: string; notes: string; date: string; htmlUrl: string }
export type Lookup =
  | { kind: 'latest' }
  | (Offer & { kind: 'nopackage' })
  /** zip / zipUrl：要下载的更新包（mac 是 zip，win32 是安装包） */
  | (Offer & { kind: 'update'; zip: UpdateFile; zipUrl: string });

/**
 * 先用 tag 比版本：不比当前新就到此为止（旧版本的发布没有 yml 也不算错）；
 * 有新版但缺 yml 或更新包时是 nopackage，只能手动下载。
 */
export async function resolveRelease(
  rel: ReleaseInfo,
  current: string,
  urlOf: (asset: { name: string; browser_download_url?: string }) => string,
  fetchText: (url: string) => Promise<string>,
  platform: NodeJS.Platform = process.platform,
): Promise<Lookup> {
  const version = (rel.tag_name ?? '').trim().replace(/^v/, '');
  if (!parseSemver(version)) throw new UpdateError('other', () => t('发布信息里没有版本号'));
  if (!isNewer(version, current)) return { kind: 'latest' };
  const offer: Offer = { version, notes: rel.body ?? '', date: rel.published_at ?? '', htmlUrl: rel.html_url ?? '' };
  const assets = rel.assets ?? [];
  const ymlAsset = assets.find((a) => a.name === updateYmlName(platform));
  if (!ymlAsset) return { ...offer, kind: 'nopackage' };
  const text = await fetchText(urlOf(ymlAsset));
  let yml: UpdateYml;
  try {
    yml = parseUpdateYml(text);
  } catch {
    return { ...offer, kind: 'nopackage' };
  }
  const zip = yml.version === version ? pickPackage(yml, platform) : null;
  const zipAsset = zip && assets.find((a) => a.name === zip.url);
  if (!zip || !zipAsset) return { ...offer, kind: 'nopackage' };
  return { ...offer, kind: 'update', zip, zipUrl: urlOf(zipAsset) };
}

// ---- 设置 ----

export function sanitizePrefs(raw: unknown, base: UpdatePrefs = DEFAULT_UPDATE_PREFS): UpdatePrefs {
  const p = (raw && typeof raw === 'object' ? raw : {}) as Record<string, unknown>;
  const bool = (k: 'autoCheck' | 'autoDownload' | 'installOnQuit') => (typeof p[k] === 'boolean' ? (p[k] as boolean) : base[k]);
  return {
    autoCheck: bool('autoCheck'),
    autoDownload: bool('autoDownload'),
    installOnQuit: bool('installOnQuit'),
    skippedVersion: typeof p['skippedVersion'] === 'string' ? (p['skippedVersion'] as string) : base.skippedVersion,
  };
}

// ---- 校验 ----

/** 文件的 sha512（base64，与 yml 里的写法一致） */
export function sha512File(file: string): Promise<string> {
  return new Promise((resolve, reject) => {
    const hash = createHash('sha512');
    createReadStream(file)
      .on('data', (chunk) => hash.update(chunk))
      .on('error', reject)
      .on('end', () => resolve(hash.digest('base64')));
  });
}

/** 同步核对大小（size 为 0 时不看）和 sha512：will-quit 里启动安装包前用，不能等异步。读不到算不符。 */
export function fileMatchesSync(file: string, expected: { sha512: string; size: number }): boolean {
  let fd: number | null = null;
  try {
    if (expected.size && statSync(file).size !== expected.size) return false;
    fd = openSync(file, 'r');
    const hash = createHash('sha512');
    const buf = Buffer.alloc(1 << 20);
    for (let n = readSync(fd, buf); n > 0; n = readSync(fd, buf)) hash.update(buf.subarray(0, n));
    return hash.digest('base64') === expected.sha512;
  } catch {
    return false;
  } finally {
    if (fd !== null) closeSync(fd);
  }
}

/** XML Info.plist 里的字符串值 */
export function plistString(xml: string, key: string): string | null {
  const esc = key.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  const m = new RegExp(`<key>${esc}</key>\\s*<string>([^<]*)</string>`).exec(xml);
  return m ? m[1] : null;
}

// ---- 应用在哪 ----

/** `/X/Sketch Canvas.app/Contents/MacOS/Sketch Canvas` → `/X/Sketch Canvas.app`；不在 .app 里返回 null */
export function appBundleFromExe(exe: string): string | null {
  const i = exe.indexOf('.app/Contents/');
  return i < 0 ? null : exe.slice(0, i + 4);
}

export type LocationCode = NonNullable<Extract<UpdateState, { kind: 'error' }>['reason']>;
export type LocationCheck = { ok: true } | { ok: false; reason: () => string; code: LocationCode };

/** 运行中的 .app 能不能原地替换；canWrite(dir) 回答它的上级目录能否写 */
export function checkReplaceLocation(bundle: string | null, canWrite: (dir: string) => boolean): LocationCheck {
  if (!bundle) return { ok: false, reason: () => t('不是从应用包里运行的'), code: 'dir' };
  if (bundle.startsWith('/Volumes/')) return { ok: false, reason: () => t('应用在磁盘映像或外接磁盘上，请先拖到「应用程序」文件夹'), code: 'dmg' };
  if (bundle.includes('/AppTranslocation/')) return { ok: false, reason: () => t('应用被系统隔离运行，请先把它拖到「应用程序」文件夹再打开'), code: 'dmg' };
  const parent = bundle.slice(0, bundle.lastIndexOf('/')) || '/';
  if (!canWrite(parent)) return { ok: false, reason: () => t('无法写入应用所在位置'), code: 'dir' };
  return { ok: true };
}

// ---- Windows：位置与安装包 ----

/** NSIS 安装包在安装目录里放的卸载程序（app-builder-lib templates/nsis/common.nsh 的 UNINSTALL_FILENAME） */
export const WIN_UNINSTALLER = 'Uninstall Sketch Canvas.exe';

/**
 * 是安装包装的（旁边有卸载程序）且安装目录可写，才能自动更新。
 * canWrite 要真的试写：Windows 上 fs.access 不看 ACL。
 */
export function checkWinLocation(
  exe: string,
  probe: { exists: (file: string) => boolean; canWrite: (dir: string) => boolean },
  path: { dirname: (p: string) => string; join: (...parts: string[]) => string } = win32,
): LocationCheck {
  const dir = path.dirname(exe);
  if (!probe.exists(path.join(dir, WIN_UNINSTALLER))) return { ok: false, reason: () => t('这一份不是用安装包装的，没法自动更新'), code: 'win-setup' };
  if (!probe.canWrite(dir)) return { ok: false, reason: () => t('无法写入应用所在位置'), code: 'win-dir' };
  return { ok: true };
}

/**
 * NSIS 安装包的参数，约定同 electron-updater 的 NsisUpdater.doInstall：
 * --updated（升级安装，保留快捷方式）、/S（静默）、--force-run（装完打开）、/D=目录。
 * /D 必须在最后且不能加引号（路径带空格也一样），所以启动时要用 windowsVerbatimArguments。
 */
export function winInstallerArgs(o: { installDir: string; relaunch: boolean }): string[] {
  return ['--updated', '/S', ...(o.relaunch ? ['--force-run'] : []), `/D=${o.installDir}`];
}

export interface SpawnedInstaller { pid?: number; on(event: 'error', cb: (e: Error) => void): unknown; unref(): void }
export type SpawnInstaller = (
  file: string,
  args: string[],
  options: { detached: true; stdio: 'ignore'; windowsVerbatimArguments: true; argv0: string; cwd: string },
) => SpawnedInstaller;

/**
 * 重新核对后脱离本进程启动安装包（不经 cmd）。"changed"：文件和发布的不一致，没有运行；
 * "failed"：起不来，什么都没动。
 */
export function launchWinInstaller(
  o: { installer: string; sha512: string; size: number; installDir: string; relaunch: boolean },
  spawn: SpawnInstaller,
): 'started' | 'changed' | 'failed' {
  if (!fileMatchesSync(o.installer, o)) return 'changed';
  try {
    const child = spawn(o.installer, winInstallerArgs(o), {
      detached: true,
      stdio: 'ignore',
      windowsVerbatimArguments: true,
      // verbatim 下 argv0 也不会自动加引号
      argv0: `"${o.installer}"`,
      // 不能让安装包的工作目录落在要被换掉的安装目录里
      cwd: win32.dirname(o.installer),
    });
    child.on('error', () => { /* 下面按 pid 判断 */ });
    child.unref();
    return child.pid === undefined ? 'failed' : 'started';
  } catch {
    return 'failed';
  }
}

// ---- 安装脚本（mac） ----

/** /bin/sh 的单引号 */
export const shQuote = (s: string): string => `'${s.replace(/'/g, `'\\''`)}'`;

export interface InstallScriptInput {
  pid: number;
  /** 运行中的应用，原地替换 */
  oldApp: string;
  /** 校验过的新应用（解压在临时目录） */
  newApp: string;
  /** 旧版去处（废纸篓里的一个名字） */
  trashApp: string;
  /** 装完重新打开（退出时顺带安装则不开） */
  relaunch: boolean;
  /** 重新打开时带的参数（转发 --user-data-dir） */
  openArgs: string[];
  logFile: string;
}

/** 本进程退出后换应用的脚本。任何一步失败，旧版都留在原处。 */
export function buildInstallScript(i: InstallScriptInput): string {
  const q = shQuote;
  const reopen = i.relaunch ? `open -n ${q(i.oldApp)}${i.openArgs.length ? ` --args ${i.openArgs.map(q).join(' ')}` : ''}` : ':';
  return `#!/bin/sh
# Written by Sketch Canvas: swaps the app after it quit. Failure leaves the old app where it was.
PID=${Math.trunc(i.pid)}
OLD=${q(i.oldApp)}
NEW=${q(i.newApp)}
TRASH=${q(i.trashApp)}
STAGE="$OLD.sketchcanvas-new"
LOG=${q(i.logFile)}
log() { echo "$(date '+%H:%M:%S') $*" >> "$LOG"; }
n=0
while kill -0 "$PID" 2>/dev/null; do
  n=$((n+1))
  if [ "$n" -gt 60 ]; then log "old process still running, giving up"; exit 1; fi
  sleep 0.5
done
rm -rf "$STAGE"
if ! ditto "$NEW" "$STAGE"; then
  log "copy to $STAGE failed"; rm -rf "$STAGE"; ${reopen}; exit 1
fi
mkdir -p "$(dirname "$TRASH")"
if ! mv "$OLD" "$TRASH"; then
  log "moving old app to the trash failed"; rm -rf "$STAGE"; ${reopen}; exit 1
fi
if ! mv "$STAGE" "$OLD"; then
  log "moving new app into place failed, restoring"; mv "$TRASH" "$OLD"; rm -rf "$STAGE"; ${reopen}; exit 1
fi
xattr -dr com.apple.quarantine "$OLD" 2>/dev/null
rm -rf "$NEW"
log "updated"
${reopen}
exit 0
`;
}

/** `Sketch Canvas 1.6.0.app`；重名时加时间戳 */
export function trashName(version: string, taken: (name: string) => boolean, now: Date = new Date()): string {
  const base = `Sketch Canvas ${version}`;
  if (!taken(`${base}.app`)) return `${base}.app`;
  const p = (n: number) => String(n).padStart(2, '0');
  const stamp = `${now.getFullYear()}${p(now.getMonth() + 1)}${p(now.getDate())}-${p(now.getHours())}${p(now.getMinutes())}${p(now.getSeconds())}`;
  return `${base} ${stamp}.app`;
}
