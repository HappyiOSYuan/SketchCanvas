import { existsSync, mkdirSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { dirname, join, resolve, sep } from 'node:path';
import { expandHome } from '../../../spec-core/src/load';
import type { CreateArgs, CreateResult } from '../shared/api';
import { atomicWrite } from './atomic';

/** 家目录下的路径写成 ~/…，spec.yaml 里更好读，也能跨机器。 */
export function tildify(p: string): string {
  const h = homedir();
  return p === h ? '~' : p.startsWith(h + sep) ? `~/${p.slice(h.length + 1)}` : p;
}

/** 不加引号会被 YAML 读成数字 / 布尔 / null 的值（如模块名 1、true、null、0x1F、1e3） */
const yamlNonString = (s: string) => /^[-+]?(\d|\.\d)/.test(s) || /^(true|false|yes|no|on|off|null|~|y|n)$/i.test(s);
export const yamlStr = (s: string) => (/^[\w一-鿿./~-]+$/.test(s) && !yamlNonString(s) ? s : JSON.stringify(s));

/** 选的目录在 trunk 里面（上级目录才有 ModuleDocs）：返回真正的 trunk 根目录，否则 null */
export function enclosingTrunk(repo: string): string | null {
  if (existsSync(join(repo, 'ModuleDocs'))) return null;
  for (let d = dirname(repo); d !== dirname(d); d = dirname(d)) if (existsSync(join(d, 'ModuleDocs'))) return d;
  return null;
}

export function relDirOk(rel: string): boolean {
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
  if (!name || name === '.' || name === '..' || /[\\/]/.test(name)) return { ok: false, message: '模块名不能为空，也不能含 / 或 \\' };
  if (!/^[A-Za-z][A-Za-z0-9]*$/.test(args.prefix.trim())) return { ok: false, message: '类名前缀必填，只能含字母和数字、以字母开头（类名 = GF + 前缀 + 页面 id）' };
  if (!relDirOk(args.dir)) return { ok: false, message: '默认代码目录必须是 trunk 下的相对路径，不能含 ..' };
  const repo = resolve(expandHome(args.repo));
  if (!existsSync(repo)) return { ok: false, message: `trunk 根目录不存在：${repo}` };
  const up = enclosingTrunk(repo);
  if (up) return { ok: false, message: `选的是 trunk 里面的子目录；trunk 根目录应是 ${tildify(up)}（有 ModuleDocs 的那一层）` };
  const dir = join(repo, 'ModuleDocs', 'Specs', name);
  if (existsSync(dir) && readdirSync(dir).length > 0) return { ok: false, message: `${dir} 已存在且不是空目录` };
  try {
    mkdirSync(join(dir, 'drafts'), { recursive: true });
    atomicWrite(join(dir, 'spec.yaml'), buildSkeleton({ repo, name, prefix: args.prefix.trim(), dir: args.dir.trim() }));
  } catch (e) {
    return { ok: false, message: `创建失败：${(e as Error).message}` };
  }
  return { ok: true, dir };
}

/** 待导入目录：从多页 PDF 新建的包，页面图先放这里，打开包时画布逐张走拆图 */
export const INBOX = join('drafts', 'inbox');

/** 新建需求包并把页面图放进待导入目录。 */
export function createPackageWithInbox(args: CreateArgs, pngs: Uint8Array[]): CreateResult {
  const r = createPackage(args);
  if (!r.ok) return r;
  try {
    const inbox = join(r.dir, INBOX);
    mkdirSync(inbox, { recursive: true });
    pngs.forEach((png, i) => writeFileSync(join(inbox, `${String(i + 1).padStart(2, '0')}.png`), png));
  } catch (e) {
    return { ok: false, message: `页面图写不进 ${r.dir}：${(e as Error).message}` };
  }
  return r;
}

/** 取出待导入的页面图（按文件名顺序），取完删掉目录；没有返回 []。 */
export function takeInbox(dir: string): Uint8Array[] {
  const inbox = join(dir, INBOX);
  if (!existsSync(inbox)) return [];
  try {
    const files = readdirSync(inbox).filter((f) => /\.png$/i.test(f)).sort();
    const out = files.map((f) => new Uint8Array(readFileSync(join(inbox, f))));
    rmSync(inbox, { recursive: true, force: true });
    return out;
  } catch {
    return [];
  }
}
