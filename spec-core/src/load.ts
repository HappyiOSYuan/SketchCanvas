import { existsSync, lstatSync, readFileSync, readdirSync, realpathSync } from 'node:fs';
import { homedir } from 'node:os';
import { dirname, isAbsolute, join, resolve, sep } from 'node:path';
import { parse } from 'yaml';
import { sha256 } from './apidiff.js';
import { parseApiDoc } from './apidoc.js';
import type { ApiDoc } from './apidoc.js';

export class SpecLoadError extends Error {}

export function expandHome(p: string, platform: string = process.platform): string {
  if (p === '~') return homedir();
  if (p.startsWith('~/') || (platform === 'win32' && p.startsWith('~\\'))) return join(homedir(), p.slice(2));
  return p;
}

/** 绝对路径 / ~ 直接用；相对路径依次尝试 repo、spec 所在目录，取第一个存在的，都不存在返回 repo 下的路径。 */
export function resolveSource(p: string, specDir: string, repo?: string): string {
  const e = expandHome(p);
  if (isAbsolute(e)) return e;
  const cands = [repo ? resolve(expandHome(repo), e) : '', resolve(specDir, e)].filter(Boolean);
  return cands.find((c) => existsSync(c)) ?? cands[0];
}

export interface ApiDocFile { readonly text: string; readonly sha: string; readonly doc: ApiDoc }
const docCache = new Map<string, ApiDocFile>();
const DOC_CACHE_MAX = 16;

function deepFreeze<T>(v: T): T {
  if (typeof v === 'object' && v !== null) { for (const x of Object.values(v)) deepFreeze(x); Object.freeze(v); }
  return v;
}

/**
 * 读接口文档并解析。按「路径 + 原文内容」缓存（每次都读原文比对，不看 mtime）；
 * 结果是冻结的，调用方改不坏缓存。读不到时抛异常。
 */
export function readApiDocCached(path: string): ApiDocFile {
  const text = readFileSync(path, 'utf8');
  let hit = docCache.get(path);
  if (!hit || hit.text !== text) hit = deepFreeze({ text, sha: sha256(text), doc: parseApiDoc(text) });
  docCache.delete(path);
  docCache.set(path, hit);
  if (docCache.size > DOC_CACHE_MAX) docCache.delete(docCache.keys().next().value!);
  return hit;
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

function present(p: string): boolean {
  try { lstatSync(p); return true; } catch { return false; }
}

/**
 * repo 下相对路径的安全解析：拒绝空路径、绝对路径、~、含 ..、以及符号链接逃出 repo 的路径。
 * 返回绝对路径；不合法返回 null。路径不存在时按最近的已存在上级检查（悬空的符号链接不放行）。
 */
export function safeRepoPath(repo: string, rel: string, platform: string = process.platform): string | null {
  if (typeof rel !== 'string' || rel.trim() === '' || isAbsolute(rel) || rel.startsWith('~') || rel.includes('\0')) return null;
  // Windows：盘符路径（含 C:x 这种盘符相对写法）、UNC、根开头的都不收
  if (platform === 'win32' && /^([A-Za-z]:|[\\/])/.test(rel)) return null;
  const parts = rel.split(/[\\/]/);
  if (parts.includes('..')) return null;
  const base = resolve(expandHome(repo));
  const abs = resolve(base, rel);
  // base 是盘符根（C:\）时自己就带分隔符
  if (abs !== base && !abs.startsWith(base.endsWith(sep) ? base : base + sep)) return null;
  if (!existsSync(base)) return abs;
  let at = abs;
  while (at !== base && !present(at)) at = dirname(at);
  try {
    const realBase = realpathSync(base);
    const real = realpathSync(at);
    if (real !== realBase && !real.startsWith(realBase.endsWith(sep) ? realBase : realBase + sep)) return null;
  } catch { return null; }
  return abs;
}

const NOT_TYPE_NAME = new Set(['func', 'var', 'let', 'init', 'subscript', 'deinit', 'override', 'final', 'static']);

/** 去掉注释、把字符串换成空串（字符串里的 `/*`、`//` 不当注释，多行字符串里的内容不当代码）。 */
function stripNonCode(text: string): string {
  return text.replace(/("""[\s\S]*?""")|("(?:\\.|[^"\\\n])*")|\/\/.*$|\/\*[\s\S]*?\*\//gm, (m) => (m.startsWith('"') ? '""' : ' '));
}

/** 从 Swift 源码里取出 class / struct 名字（含 final class、带访问控制符；跳过 `class func` 这类成员），去重保序。 */
export function extractSwiftTypes(text: string): string[] {
  const re = /^[ \t]*(?:@\w+(?:\([^)]*\))?\s+)*(?:(?:public|open|internal|fileprivate|private|final)\s+)*(?:class|struct)\s+([A-Za-z_]\w*)/gm;
  const out: string[] = [];
  for (const m of stripNonCode(text).matchAll(re)) {
    if (NOT_TYPE_NAME.has(m[1]) || out.includes(m[1])) continue;
    out.push(m[1]);
  }
  return out;
}

/** 从 Objective-C 的 .h / .m 里取出 `@interface <Name> : <Super>` 的类名；跳过分类 `@interface X (Cat)` 和类扩展 `@interface X ()`。 */
export function extractObjcTypes(text: string): string[] {
  const out: string[] = [];
  for (const m of stripNonCode(text).matchAll(/^[ \t]*@interface\s+([A-Za-z_]\w*)\s*(?::|\{|<|$)/gm)) if (!out.includes(m[1])) out.push(m[1]);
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
