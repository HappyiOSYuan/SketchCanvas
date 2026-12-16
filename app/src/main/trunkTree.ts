import { existsSync, readdirSync } from 'node:fs';
import { resolve } from 'node:path';
import { expandHome } from '../../../spec-core/src/load';

/** 列 <repo>/<rel> 下的子目录名；rel 必须是 Modules 或 Modules/…，不含 ..。 */
export function listTrunkDirs(repo: string, rel: string): string[] {
  const parts = rel.split('/').filter(Boolean);
  if (parts[0] !== 'Modules' || parts.includes('..') || parts.includes('.')) return [];
  const base = resolve(expandHome(repo));
  const abs = resolve(base, parts.join('/'));
  if (!existsSync(abs)) return [];
  try {
    return readdirSync(abs, { withFileTypes: true })
      .filter((e) => e.isDirectory() && !e.name.startsWith('.') && e.name !== 'node_modules')
      .map((e) => e.name)
      .sort((a, b) => a.localeCompare(b, 'zh'));
  } catch {
    return [];
  }
}
