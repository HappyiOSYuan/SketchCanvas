import { existsSync, readFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { parseDocument } from 'yaml';
import { buildCheckContext, checkSpec, checkSpecFileGates, GATES } from '../../../spec-core/src/index';
import { expandHome, resolveSource } from '../../../spec-core/src/load';
import { parseApiDoc } from '../../../spec-core/src/apidoc';
import { filterSections, parseTests } from '../../../spec-core/src/tests';
import type { ApiDocResult, GateChecks, OpenResult, PackageData, ParseErrorInfo, Spec, TestsResult, TextCheck } from '../shared/api';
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
