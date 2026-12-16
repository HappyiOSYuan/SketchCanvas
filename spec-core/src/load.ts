import { existsSync, readFileSync, readdirSync } from 'node:fs';
import { homedir } from 'node:os';
import { dirname, isAbsolute, join, resolve } from 'node:path';
import { parse } from 'yaml';

export class SpecLoadError extends Error {}

export function expandHome(p: string): string {
  if (p === '~') return homedir();
  if (p.startsWith('~/')) return join(homedir(), p.slice(2));
  return p;
}

/** 绝对路径 / ~ 直接用；相对路径依次尝试 repo、spec 所在目录，取第一个存在的，都不存在返回 repo 下的路径。 */
export function resolveSource(p: string, specDir: string, repo?: string): string {
  const e = expandHome(p);
  if (isAbsolute(e)) return e;
  const cands = [repo ? resolve(expandHome(repo), e) : '', resolve(specDir, e)].filter(Boolean);
  return cands.find((c) => existsSync(c)) ?? cands[0];
}

export function loadSpecFile(specPath: string): { raw: unknown; specDir: string } {
  const abs = resolve(expandHome(specPath));
  if (!existsSync(abs)) throw new SpecLoadError(`源文件不存在：${abs}`);
  try {
    return { raw: parse(readFileSync(abs, 'utf8')), specDir: dirname(abs) };
  } catch (e) {
    throw new SpecLoadError(`spec.yaml 解析失败：${(e as Error).message}`);
  }
}

/** 在 repo 下递归找 <name>.swift / <name>.m；限时 timeoutMs。未找到的 false，超时未决的为 undefined。 */
export function findClasses(repo: string, names: string[], timeoutMs = 5000): Record<string, boolean | undefined> {
  const out: Record<string, boolean | undefined> = {};
  const want = new Map<string, string>();
  for (const n of names) {
    want.set(`${n}.swift`, n);
    want.set(`${n}.m`, n);
  }
  const found = new Set<string>();
  const skip = new Set(['Pods', 'DerivedData', '.svn', '.git', 'node_modules']);
  const deadline = Date.now() + timeoutMs;
  let timedOut = false;
  const stack = [expandHome(repo)];
  while (stack.length && found.size < names.length) {
    if (Date.now() > deadline) { timedOut = true; break; }
    const dir = stack.pop()!;
    let ents;
    try { ents = readdirSync(dir, { withFileTypes: true }); } catch { continue; }
    for (const e of ents) {
      if (e.isDirectory()) { if (!skip.has(e.name)) stack.push(join(dir, e.name)); }
      else if (want.has(e.name)) found.add(want.get(e.name)!);
    }
  }
  for (const n of names) out[n] = found.has(n) ? true : timedOut ? undefined : false;
  return out;
}
