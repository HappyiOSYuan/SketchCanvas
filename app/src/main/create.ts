import { existsSync, mkdirSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { basename, dirname, join, resolve } from 'node:path';
import { parse } from 'yaml';
import { expandHome } from '../../../spec-core/src/load';
import type { CreateArgs, CreateResult } from '../shared/api';
import { badFileName, isWin32Rooted, tildePath, toSlash } from '../shared/paths';
import { atomicWrite } from './atomic';
import { t } from './i18n';

/** 家目录下的路径写成 ~/…，spec.yaml 里更好读，也能跨机器；win32 下一律用 /。 */
export function tildify(p: string, platform: string = process.platform, home: string = homedir()): string {
  return tildePath(p, home, platform);
}

/** 不加引号会被 YAML 读成数字 / 布尔 / null 的值（如模块名 1、true、null、0x1F、1e3） */
const yamlNonString = (s: string) => /^[-+]?(\d|\.\d)/.test(s) || /^(true|false|yes|no|on|off|null|~|y|n)$/i.test(s);
/** 不加引号写出去，按 YAML 1.2 和 1.1 都能原样读回来（「-」、.inf 这类读不回来） */
const yamlPlain = (s: string) => {
  try { return (['1.2', '1.1'] as const).every((version) => (parse(`k: ${s}`, { version }) as { k?: unknown }).k === s); } catch { return false; }
};
export const yamlStr = (s: string) => (/^[\w一-鿿./~-]+$/.test(s) && !yamlNonString(s) && yamlPlain(s) ? s : JSON.stringify(s));

/** 检查 trunk 根目录：不存在 / 选成了 trunk 里的子目录（给出真正的根目录）/ 正常 */
export function checkRepo(repo: string): { state: 'empty' | 'missing' | 'inside' | 'ok'; root?: string } {
  if (!repo.trim()) return { state: 'empty' };
  const abs = resolve(expandHome(repo.trim()));
  if (!existsSync(abs)) return { state: 'missing' };
  const up = enclosingTrunk(abs);
  return up ? { state: 'inside', root: tildify(up) } : { state: 'ok' };
}

/** 选的目录在 trunk 里面（上级目录才有 ModuleDocs）：返回真正的 trunk 根目录，否则 null */
export function enclosingTrunk(repo: string): string | null {
  if (existsSync(join(repo, 'ModuleDocs'))) return null;
  for (let d = dirname(repo); d !== dirname(d); d = dirname(d)) if (existsSync(join(d, 'ModuleDocs'))) return d;
  return null;
}

export function relDirOk(rel: string, platform: string = process.platform): boolean {
  if (platform === 'win32' && isWin32Rooted(rel)) return false;
  return rel.trim() !== '' && !rel.startsWith('/') && !rel.startsWith('~') && !rel.split(/[\\/]/).includes('..');
}

export function buildSkeleton(args: { repo: string; name: string; prefix: string; dir: string }): string {
  return [
    'version: 1',
    '',
    'module:',
    `  name: ${yamlStr(args.name)}`,
    `  repo: ${yamlStr(tildify(args.repo))}`,
    `  dir: ${yamlStr(args.dir)}`,
    `  prefix: ${args.prefix ? yamlStr(args.prefix) : '""'}`,
    '',
    'screens: []',
    '',
  ].join('\n');
}

export function createPackage(args: CreateArgs): CreateResult {
  const name = args.name.trim();
  if (!name || name === '.' || name === '..' || /[\\/]/.test(name)) return { ok: false, message: t('模块名不能为空，也不能含 / 或 \\') };
  if (badFileName(name)) return { ok: false, message: t('模块名不能含 < > : " | ? *，不能以点结尾，也不能是 CON、NUL 这类系统保留名') };
  if (!/^[A-Za-z][A-Za-z0-9]*$/.test(args.prefix.trim())) return { ok: false, message: t('类名前缀必填，只能含字母和数字、以字母开头（类名 = GF + 前缀 + 页面 id）') };
  if (!relDirOk(args.dir)) return { ok: false, message: t('默认代码目录必须是 trunk 下的相对路径，不能含 ..') };
  const repo = resolve(expandHome(args.repo));
  if (!existsSync(repo)) return { ok: false, message: t('trunk 根目录不存在：{path}', { path: repo }) };
  const up = enclosingTrunk(repo);
  if (up) return { ok: false, message: t('选的是 trunk 里面的子目录；trunk 根目录应是 {path}（有 ModuleDocs 的那一层）', { path: tildify(up) }) };
  const dir = join(repo, 'ModuleDocs', 'Specs', name);
  if (existsSync(dir) && readdirSync(dir).length > 0) return { ok: false, message: t('{path} 已存在且不是空目录', { path: dir }) };
  try {
    mkdirSync(join(dir, 'drafts'), { recursive: true });
    atomicWrite(join(dir, 'spec.yaml'), buildSkeleton({ repo, name, prefix: args.prefix.trim(), dir: toSlash(args.dir.trim()) }));
  } catch (e) {
    return { ok: false, message: t('创建失败：{reason}', { reason: (e as Error).message }) };
  }
  return { ok: true, dir };
}

/** 待导入目录：从多页 PDF 新建的包，页面图先放这里，打开包时画布逐张走拆图 */
export const INBOX = join('drafts', 'inbox');

/** 建包时另存的拼图缩略图（开始页「本次 PDF 导入」用） */
export const SOURCE_THUMB = join('drafts', 'source-thumb.png');

/** 新建需求包并把页面图放进待导入目录；thumb 把原图缩成缩略图（主进程用 nativeImage 传进来），缩不出来就不写。 */
export function createPackageWithInbox(args: CreateArgs, pngs: Uint8Array[], thumb?: (png: Uint8Array) => Uint8Array | null): CreateResult {
  const r = createPackage(args);
  if (!r.ok) return r;
  try {
    const inbox = join(r.dir, INBOX);
    mkdirSync(inbox, { recursive: true });
    pngs.forEach((png, i) => writeFileSync(join(inbox, `${String(i + 1).padStart(2, '0')}.png`), png));
  } catch (e) {
    return { ok: false, message: t('页面图写不进 {path}：{reason}', { path: r.dir, reason: (e as Error).message }) };
  }
  try {
    const t = pngs.length && thumb ? thumb(pngs[0]) : null;
    if (t) writeFileSync(join(r.dir, SOURCE_THUMB), t);
  } catch { /* 缩略图只是辅助，写不出来不影响建包 */ }
  return r;
}

/** 读缩略图；没有返回 null。 */
export function readThumb(dir: string): Uint8Array | null {
  try { return new Uint8Array(readFileSync(join(dir, SOURCE_THUMB))); } catch { return null; }
}

/** 待导入目录里的 png 文件名（按文件名排序）。 */
export function inboxFiles(dir: string): string[] {
  try { return readdirSync(join(dir, INBOX)).filter((f) => /\.png$/i.test(f)).sort(); } catch { return []; }
}

/** 读出待导入的页面图（按文件名顺序），不删；没有返回 []。 */
export function peekInbox(dir: string): { file: string; png: Uint8Array }[] {
  const out: { file: string; png: Uint8Array }[] = [];
  for (const file of inboxFiles(dir)) {
    try { out.push({ file, png: new Uint8Array(readFileSync(join(dir, INBOX, file))) }); } catch { /* 读不了的跳过 */ }
  }
  return out;
}

/** 这一张处理完了：删掉它；目录里没有 png 了就把目录一起删。 */
export function clearInboxItem(dir: string, file: string): void {
  const inbox = join(dir, INBOX);
  if (basename(file) !== file || !/\.png$/i.test(file)) return;
  try {
    rmSync(join(inbox, file), { force: true });
    if (!readdirSync(inbox).length) rmSync(inbox, { recursive: true, force: true });
  } catch { /* 目录已经不在 */ }
}
