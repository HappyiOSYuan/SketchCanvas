import { existsSync, readFileSync, readdirSync, realpathSync } from 'node:fs';
import { homedir } from 'node:os';
import { dirname, isAbsolute, join, resolve, sep } from 'node:path';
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

/**
 * repo 下相对路径的安全解析：拒绝空路径、绝对路径、~、含 ..、以及符号链接逃出 repo 的路径。
 * 返回绝对路径；不合法返回 null。路径不存在时只做字面检查（返回字面路径）。
 */
export function safeRepoPath(repo: string, rel: string): string | null {
  if (typeof rel !== 'string' || rel.trim() === '' || isAbsolute(rel) || rel.startsWith('~') || rel.includes('\0')) return null;
  const parts = rel.split(/[\\/]/);
  if (parts.includes('..')) return null;
  const base = resolve(expandHome(repo));
  const abs = resolve(base, rel);
  if (abs !== base && !abs.startsWith(base + sep)) return null;
  try {
    const realBase = realpathSync(base);
    const real = realpathSync(abs);
    if (real !== realBase && !real.startsWith(realBase + sep)) return null;
  } catch { /* 不存在：字面检查已过 */ }
  return abs;
}

const NOT_TYPE_NAME = new Set(['func', 'var', 'let', 'init', 'subscript', 'deinit', 'override', 'final', 'static']);

/** 从 Swift 源码里取出 class / struct 名字（含 final class、带访问控制符；跳过 `class func` 这类成员），去重保序。 */
export function extractSwiftTypes(text: string): string[] {
  const re = /^[ \t]*(?:@\w+(?:\([^)]*\))?\s+)*(?:(?:public|open|internal|fileprivate|private|final)\s+)*(?:class|struct)\s+([A-Za-z_]\w*)/gm;
  const out: string[] = [];
  for (const m of text.matchAll(re)) {
    if (NOT_TYPE_NAME.has(m[1]) || out.includes(m[1])) continue;
    out.push(m[1]);
  }
  return out;
}

/** 从 Objective-C 的 .h / .m 里取出 `@interface <Name> : <Super>` 的类名；跳过分类 `@interface X (Cat)` 和类扩展 `@interface X ()`。 */
export function extractObjcTypes(text: string): string[] {
  const noComments = text.replace(/\/\*[\s\S]*?\*\//g, '').replace(/\/\/.*$/gm, '');
  const out: string[] = [];
  for (const m of noComments.matchAll(/^[ \t]*@interface\s+([A-Za-z_]\w*)\s*(?::|\{|<|$)/gm)) if (!out.includes(m[1])) out.push(m[1]);
  return out;
}

/** 按文件扩展名取类名：.swift 用 Swift 规则，.h / .m 用 @interface；其他扩展名返回 null。 */
export function extractTypeNames(file: string, text: string): string[] | null {
  if (file.endsWith('.swift')) return extractSwiftTypes(text);
  if (file.endsWith('.h') || file.endsWith('.m')) return extractObjcTypes(text);
  return null;
}
/** 已有页面支持的源文件扩展名 */
export const PAGE_SOURCE_EXT = /\.(swift|h|m)$/;
