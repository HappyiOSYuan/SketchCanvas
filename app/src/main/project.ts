import { existsSync, readFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { parseDocument } from 'yaml';
import { buildCheckContext, checkSpec, checkSpecFileGates, diffApiDocs, GATES, readApiDocLock, writeApiDocLock } from '../../../spec-core/src/index';
import { expandHome, resolveSource } from '../../../spec-core/src/load';
import { parseApiDoc } from '../../../spec-core/src/apidoc';
import type { ApiDoc } from '../../../spec-core/src/apidoc';
import { filterSections, parseTests } from '../../../spec-core/src/tests';
import type { ApiDocDiff, ApiDocResult, GateChecks, OpenResult, PackageData, ParseErrorInfo, Spec, TestsResult, TextCheck } from '../shared/api';
import { readCanvas } from './canvas';

const REASONS: Record<string, string> = {
  BAD_INDENT: '缩进不合法',
  TAB_AS_INDENT: '不能用 Tab 缩进，请改用空格',
  DUPLICATE_KEY: '同一层出现了重复的键',
  MULTILINE_IMPLICIT_KEY: '键不能跨行（冒号后缺空格，或引号没闭合）',
  BLOCK_AS_IMPLICIT_KEY: '同一行内出现了嵌套的冒号；值里含冒号时请用双引号包起来',
  MISSING_CHAR: '缺少字符（括号或引号没闭合）',
  UNEXPECTED_TOKEN: '出现了意外的字符',
  BAD_SCALAR_START: '值不能以这个字符开头，请加引号',
  BLOCK_IN_FLOW: '流式写法（{ } 或 [ ]）里不能嵌块结构',
  BAD_DIRECTIVE: '指令行不合法',
  BAD_ALIAS: '别名引用不合法',
  UNRESOLVED_ALIAS: '别名没有对应的锚点',
};

const isObj = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v);

export function describeParseError(dir: string, text: string, err: { code?: string; message: string; linePos?: { line: number; col: number }[] }): ParseErrorInfo {
  const pos = err.linePos?.[0];
  const lines = text.split('\n');
  const context: ParseErrorInfo['context'] = [];
  if (pos) {
    for (let n = Math.max(1, pos.line - 3); n <= Math.min(lines.length, pos.line + 3); n++) {
      context.push({ no: n, text: lines[n - 1].replace(/\r$/, ''), hit: n === pos.line });
    }
  }
  const raw = err.message.split('\n')[0].replace(/ at line \d+, column \d+:?$/, '');
  return {
    dir,
    specPath: join(dir, 'spec.yaml'),
    ...(pos ? { line: pos.line, col: pos.col } : {}),
    ...(err.code ? { code: err.code } : {}),
    reason: (err.code && REASONS[err.code]) || '语法错误',
    rawMessage: raw,
    context,
  };
}

export function openPackage(dirIn: string, readOnly = false): OpenResult {
  const dir = resolve(expandHome(dirIn));
  const specPath = join(dir, 'spec.yaml');
  if (!existsSync(specPath)) {
    return { ok: false, error: { dir, specPath, reason: '这个文件夹里没有 spec.yaml', rawMessage: `找不到 ${specPath}`, context: [] } };
  }
  const text = readFileSync(specPath, 'utf8');
  const doc = parseDocument(text);
  if (doc.errors.length) return { ok: false, error: describeParseError(dir, text, doc.errors[0]) };
  const js = doc.toJS() as unknown;
  const spec = (isObj(js) ? js : {}) as unknown as Spec;
  const { findings } = checkSpecFileGates(specPath);
  const { canvas, exists } = readCanvas(dir);
  const screens = Array.isArray(spec.screens) ? spec.screens : [];
  const draftMissing = draftMissingOf(dir, screens);
  const data: PackageData = { dir, specPath, specText: text, spec, canvas, hasCanvasFile: exists, checks: findings, draftMissing, readOnly };
  return { ok: true, data };
}

export function recheck(dir: string) {
  return checkSpecFileGates(join(resolve(expandHome(dir)), 'spec.yaml')).findings;
}

export function draftMissingOf(dir: string, screens: Spec['screens']): string[] {
  return (Array.isArray(screens) ? screens : [])
    .filter((s) => s && typeof s.id === 'string' && typeof s.draft === 'string' && s.draft !== 'none' && s.draft !== '' && !existsSync(resolve(dir, s.draft)))
    .map((s) => s.id);
}

const classMemo = new Map<string, Record<string, boolean | undefined>>();

/** 对内存里的 spec 文本（不是磁盘文件）跑三道门；entries 的类名查找按 repo 缓存，反复检查不会每次扫 trunk。 */
export function checkText(dirIn: string, text: string): TextCheck | null {
  const dir = resolve(expandHome(dirIn));
  const doc = parseDocument(text);
  if (doc.errors.length) return null;
  const raw = doc.toJS() as unknown;
  const ctx = buildCheckContext(raw, dir, classMemo);
  const checks = {} as GateChecks;
  for (const g of GATES) checks[g] = checkSpec(raw, ctx, { gate: g });
  const spec = (isObj(raw) ? raw : {}) as unknown as Spec;
  return { checks, draftMissing: draftMissingOf(dir, spec.screens) };
}

/** 读接口文档（module.sources.api_doc）；相对路径依次按 repo、包目录找。 */
export function loadApiDoc(dirIn: string, repo: string, apiDoc: string): ApiDocResult {
  if (!apiDoc.trim()) return { state: 'none', doc: null };
  const dir = resolve(expandHome(dirIn));
  const p = resolveSource(apiDoc, dir, repo || undefined);
  if (!existsSync(p)) return { state: 'missing', path: p, doc: null };
  try {
    return { state: 'ok', path: p, doc: parseApiDoc(readFileSync(p, 'utf8')) };
  } catch {
    return { state: 'missing', path: p, doc: null };
  }
}

/** 读测试清单（module.sources.tests），按 tests_sections 过滤，和检查器看到的条目一致。 */
export function loadTests(dirIn: string, repo: string, tests: string, sections: string[]): TestsResult {
  if (!tests.trim()) return { state: 'none', items: [] };
  const dir = resolve(expandHome(dirIn));
  const p = resolveSource(tests, dir, repo || undefined);
  if (!existsSync(p)) return { state: 'missing', path: p, items: [] };
  try {
    return { state: 'ok', path: p, items: filterSections(parseTests(readFileSync(p, 'utf8')), sections.length ? sections : undefined) };
  } catch {
    return { state: 'missing', path: p, items: [] };
  }
}

/** 读接口文档原文 + 解析；读不到 / 解析失败返回 null。 */
function readApiDocFile(dirIn: string, repo: string, source: string): { path: string; text?: string; doc?: ApiDoc } {
  const dir = resolve(expandHome(dirIn));
  const p = resolveSource(source, dir, repo || undefined);
  if (!source.trim() || !existsSync(p)) return { path: p };
  try {
    const text = readFileSync(p, 'utf8');
    return { path: p, text, doc: parseApiDoc(text) };
  } catch {
    return { path: p };
  }
}

/**
 * 换接口文档前先对比：新版和「旧版」的差别（只算本包引用的接口，受影响页面按 specText 算，含未保存修改）。
 * 旧版 = api_doc.lock.json 记的那一版；没有锁就用 spec 当前 api_doc 指向且读得到的文件；都没有 = 第一次配文档，不用对比。
 */
export function apiDocDiff(dirIn: string, repo: string, specText: string, newSource: string): ApiDocDiff {
  const dir = resolve(expandHome(dirIn));
  const now = readApiDocFile(dir, repo, newSource);
  if (!now.doc) return { state: 'missing', newPath: now.path, baseline: 'none', changes: [] };
  const parsed = parseDocument(specText);
  const js = parsed.errors.length ? {} : (parsed.toJS() as unknown);
  const raw = isObj(js) ? js : {};
  const lock = readApiDocLock(dir);
  if (lock) {
    return { state: 'ok', newPath: now.path, oldSource: lock.source, baseline: 'lock', changes: diffApiDocs({ entries: lock.entries }, now.doc, raw) };
  }
  const mod = isObj(raw.module) ? raw.module : {};
  const src = isObj(mod.sources) ? mod.sources : {};
  const cur = typeof src.api_doc === 'string' ? src.api_doc : '';
  const oldRead = cur ? readApiDocFile(dir, repo, cur) : undefined;
  if (oldRead?.doc) {
    return { state: 'ok', newPath: now.path, oldSource: cur, baseline: 'current', changes: diffApiDocs(oldRead.doc, now.doc, raw) };
  }
  return { state: 'ok', newPath: now.path, baseline: 'none', changes: [] };
}

/** 记下 source 指向的这一版为基线（api_doc.lock.json）；读不到返回 false。 */
export function apiDocAccept(dirIn: string, repo: string, source: string): boolean {
  const dir = resolve(expandHome(dirIn));
  const r = readApiDocFile(dir, repo, source);
  if (r.text === undefined) return false;
  writeApiDocLock(dir, source, r.path, r.text);
  return true;
}

/** 包里还没有锁、而文档读得到：写一次基线（只用画布的人换版时才有得比）。已有锁不动。 */
export function ensureApiDocLock(dirIn: string, repo: string, source: string): boolean {
  const dir = resolve(expandHome(dirIn));
  if (!source.trim() || readApiDocLock(dir)) return false;
  return apiDocAccept(dir, repo, source);
}
