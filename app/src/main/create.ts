import { existsSync, mkdirSync, readdirSync } from 'node:fs';
import { homedir } from 'node:os';
import { join, resolve, sep } from 'node:path';
import { expandHome } from '../../../spec-core/src/load';
import type { CreateArgs, CreateResult } from '../shared/api';
import { atomicWrite } from './atomic';

/** 家目录下的路径写成 ~/…，spec.yaml 里更好读，也能跨机器。 */
export function tildify(p: string): string {
  const h = homedir();
  return p === h ? '~' : p.startsWith(h + sep) ? `~/${p.slice(h.length + 1)}` : p;
}

const yamlStr = (s: string) => (/^[\w一-鿿./~-]+$/.test(s) ? s : JSON.stringify(s));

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
