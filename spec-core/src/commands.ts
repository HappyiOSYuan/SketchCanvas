/** check / plan / escapes 三个命令：命令行入口和应用自带的检查工具共用。返回退出码。 */
import { existsSync, mkdirSync, readFileSync, statSync, writeFileSync } from 'node:fs';
import { basename, join, resolve } from 'node:path';
import { readApiDocLock, sha256, writeApiDocLock } from './apidiff.js';
import { parseApiDoc } from './apidoc.js';
import { checkSpecFile, checkSpecFileGates } from './check.js';
import { loadEscapes, summarizeEscapes } from './escapes.js';
import type { EscapeEntry } from './escapes.js';
import { expandHome, findClasses, loadSpecFile, resolveSource } from './load.js';
import { buildPlan, className, planInput, slashPath } from './plan.js';
import type { PlanContext } from './plan.js';
import { renderReport, summarize } from './report.js';
import { suggestTests } from './suggest.js';
import { buildTestCases, diffCases, renderTestsMd } from './testcases.js';
import type { TestCaseSet } from './testcases.js';
import { filterSections, parseTests } from './tests.js';
import { GATES, RULE_GATE } from './types.js';
import type { Gate, Spec } from './types.js';

export function runCheck(args: string[]): number {
  const json = args.includes('--json');
  const suggest = args.includes('--suggest-tests');
  const acceptDoc = args.includes('--accept-api-doc');
  const noWrite = args.includes('--no-write');
  const oi = args.indexOf('--out');
  const out = oi >= 0 ? args[oi + 1] : undefined;
  const gi = args.indexOf('--gate');
  const gateArg = gi >= 0 ? args[gi + 1] : 'accept';
  const spec = args.find((a, i) => !a.startsWith('--') && (oi < 0 || i !== oi + 1) && (gi < 0 || i !== gi + 1));

  if (noWrite && acceptDoc) {
    process.stderr.write('--no-write 和 --accept-api-doc 不能同时用\n');
    return 2;
  }
  if (!GATES.includes(gateArg as Gate)) {
    process.stderr.write(`--gate 只能是 ${GATES.join(' / ')}\n`);
    return 2;
  }
  const gate = gateArg as Gate;

  if (!spec) {
    process.stderr.write('用法：spec-check <spec.yaml> [--json] [--suggest-tests] [--gate design|code|accept] [--accept-api-doc] [--no-write] [--out report.md]\n');
    return 2;
  }

  /** 当前接口文档（读得到才有） */
  function currentApiDoc(): { source: string; path: string; text: string; dir: string } | undefined {
    const { raw, specDir: sd } = loadSpecFile(spec!);
    const mod = (raw as Spec | undefined)?.module;
    const source = mod?.sources?.api_doc;
    if (!source) return undefined;
    const p = resolveSource(source, sd, mod.repo);
    return existsSync(p) ? { source, path: p, text: readFileSync(p, 'utf8'), dir: sd } : undefined;
  }

  if (acceptDoc) {
    const cur = currentApiDoc();
    if (!cur) {
      process.stderr.write('--accept-api-doc：接口文档没配置或读不到，无法记下\n');
      return 2;
    }
    writeApiDocLock(cur.dir, cur.source, cur.path, cur.text);
  }

  const { findings, specDir } = checkSpecFile(spec, { gate });
  const curDoc = currentApiDoc();
  const lockBefore = readApiDocLock(specDir);
  const headerLines: string[] = [];
  if (curDoc) {
    const sha = sha256(curDoc.text);
    headerLines.push(`接口文档：${curDoc.source}（sha256 ${sha.slice(0, 12)}）`);
    if (lockBefore && lockBefore.sha256 !== sha) headerLines.push(`⚠ 接口文档已换版，未确认（锁：${lockBefore.source}，${lockBefore.sha256.slice(0, 12)}）`);
    if (!lockBefore && !noWrite) writeApiDocLock(specDir, curDoc.source, curDoc.path, curDoc.text);
  }
  let suggestions;
  if (suggest) {
    const { raw } = loadSpecFile(spec);
    const mod = (raw as Spec).module;
    const src = mod?.sources;
    if (src?.tests) {
      const p = resolveSource(src.tests, specDir, mod.repo);
      if (existsSync(p)) suggestions = suggestTests(raw as Spec, filterSections(parseTests(readFileSync(p, 'utf8')), src.tests_sections));
    }
    suggestions ??= [];
  }
  const md = renderReport(findings, undefined, suggestions, headerLines);
  if (!noWrite) writeFileSync(resolve(out ?? `${specDir}/report.md`), md);
  const sum = summarize(findings);
  process.stdout.write(json ? JSON.stringify({ ok: sum.error === 0, gate, summary: sum, findings }, null, 2) + '\n' : md);
  return sum.error ? 1 : 0;
}

export interface PlanOptions {
  outDir?: string;
  portable?: boolean;
  /** 写文件（应用里换成原子写） */
  write?: (path: string, text: string) => void;
}

/** 生成 plan/：plan.md、screens/、tests.json、tests.md */
export function generatePlan(specPath: string, opts: PlanOptions = {}) {
  const { findings: gates, specDir } = checkSpecFileGates(specPath);
  const sum = summarize(gates.design);
  const { raw } = loadSpecFile(specPath);
  const spec = planInput(raw);
  const mod = spec.module;
  const ctx: PlanContext = { specDir, errors: sum.error, warns: sum.warn, portable: opts.portable };
  ctx.codeQuestions = gates.code.filter((f) => f.level === 'error' && RULE_GATE[f.id] === 'code');
  ctx.acceptS08 = gates.accept.filter((f) => f.id === 'S08' && f.level === 'error').length;
  const src = mod.sources;
  if (src?.api_doc) {
    const p = resolveSource(src.api_doc, specDir, mod.repo);
    ctx.apiDoc = existsSync(p) ? parseApiDoc(readFileSync(p, 'utf8')) : null;
  }
  if (src?.tests) {
    const p = resolveSource(src.tests, specDir, mod.repo);
    ctx.tests = existsSync(p) ? filterSections(parseTests(readFileSync(p, 'utf8')), src.tests_sections) : null;
    if (ctx.tests) ctx.suggestions = suggestTests(spec, ctx.tests);
  }
  const repoAbs = expandHome(mod.repo);
  const existingNames: string[] = [];
  const byDir = new Map<string, string[]>();
  for (const s of spec.screens) {
    if (s.existing || s.variant_of) continue;
    const d = resolve(repoAbs, s.dir ?? mod.dir);
    if (!byDir.has(d)) byDir.set(d, []);
    byDir.get(d)!.push(s.id);
  }
  for (const [dirAbs, ids] of byDir) {
    if (!existsSync(dirAbs)) continue;
    const found = findClasses(dirAbs, ids.map((id) => `${className(spec, id)}ViewController`));
    for (const id of ids) if (found[`${className(spec, id)}ViewController`] === true) existingNames.push(className(spec, id));
  }
  ctx.existing = existingNames;

  const outDir = resolve(opts.outDir ?? `${specDir}/plan`);
  const write = opts.write ?? ((path: string, text: string) => writeFileSync(path, text));
  let prevCases: TestCaseSet | undefined;
  try { prevCases = JSON.parse(readFileSync(`${outDir}/tests.json`, 'utf8')) as TestCaseSet; } catch { prevCases = undefined; }
  if (prevCases && !Array.isArray(prevCases.cases)) prevCases = undefined;
  const caseSet = buildTestCases(spec, ctx.apiDoc);
  const caseDiff = diffCases(prevCases, caseSet);
  ctx.testCount = { cases: caseSet.cases.length, manual: caseSet.manual.length };
  const { planMd, screens } = buildPlan(spec, ctx);
  mkdirSync(`${outDir}/screens`, { recursive: true });
  write(`${outDir}/plan.md`, planMd);
  for (const [id, md] of Object.entries(screens)) write(`${outDir}/screens/${id}.md`, md);
  write(`${outDir}/tests.json`, JSON.stringify(caseSet, null, 2) + '\n');
  write(`${outDir}/tests.md`, renderTestsMd(caseSet, caseDiff, { hasApiDoc: !!ctx.apiDoc, prev: prevCases }));
  return { outDir, screens, caseSet, caseDiff, prevCases, errors: sum.error };
}

export function runPlan(args: string[], opts: { portable?: boolean } = {}): number {
  const oi = args.indexOf('--out-dir');
  const outArg = oi >= 0 ? args[oi + 1] : undefined;
  const specPath = args.find((a, i) => !a.startsWith('--') && (oi < 0 || i !== oi + 1));

  if (!specPath) {
    process.stderr.write('用法：spec-plan <spec.yaml> [--out-dir <dir>]\n');
    return 2;
  }

  const r = generatePlan(specPath, { outDir: outArg, portable: opts.portable });
  process.stdout.write(`已生成 ${slashPath(r.outDir)}/plan.md 和 ${Object.keys(r.screens).length} 个页面文件\n`);
  process.stdout.write(`测试用例 ${r.caseSet.cases.length} 条（${r.prevCases ? `新增 ${r.caseDiff.added.length} · 变化 ${r.caseDiff.changed.length} · 删掉 ${r.caseDiff.removed.length}` : '首次生成'}），人工检查 ${r.caseSet.manual.length} 条\n`);
  return r.errors ? 1 : 0;
}

export function runEscapes(args: string[]): number {
  const paths = args.filter((a) => !a.startsWith('--'));
  if (!paths.length) {
    process.stderr.write('用法：escapes <包目录或 escapes.yaml>...\n');
    return 2;
  }

  const all: (EscapeEntry & { pkg: string })[] = [];
  const notes: string[] = [];
  for (const p of paths) {
    const abs = resolve(p);
    const file = existsSync(abs) && statSync(abs).isDirectory() ? join(abs, 'escapes.yaml') : abs;
    const pkg = basename(existsSync(abs) && statSync(abs).isDirectory() ? abs : resolve(abs, '..'));
    if (!existsSync(file)) { notes.push(`- ${pkg}：没有 escapes.yaml，跳过`); continue; }
    const { escapes, errors } = loadEscapes(file);
    for (const e of escapes) all.push({ ...e, pkg });
    for (const er of errors) notes.push(`- ${pkg}：${er}`);
  }

  const sum = summarizeEscapes(all);
  const o: string[] = ['# 漏网记录汇总', '', `共 ${sum.total} 条`, ''];
  const table = (title: string, m: Record<string, number>) => {
    o.push(`## ${title}`, '', '| 值 | 条数 |', '|---|---|');
    const keys = Object.keys(m).sort();
    if (!keys.length) o.push('| （无） | 0 |');
    for (const k of keys) o.push(`| ${k} | ${m[k]} |`);
    o.push('');
  };
  table('按 stage（断在哪一步）', sum.byStage);
  table('按 should_catch（本该拦住它的机制）', sum.byShouldCatch);
  table('按 fix（怎么修）', sum.byFix);
  o.push('## 规则当时没拦住的', '');
  const misses = all.filter((e) => /^S\d{2}$/.test(e.should_catch));
  if (!misses.length) o.push('- 无');
  for (const e of misses) o.push(`- ${e.id}（${e.pkg}，${e.should_catch}）：${e.what}；没拦住的原因：${e.why_missed}`);
  o.push('');
  if (notes.length) o.push('## 提示', '', ...notes, '');
  process.stdout.write(o.join('\n'));
  return 0;
}
