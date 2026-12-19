#!/usr/bin/env -S npx tsx
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { parseApiDoc } from './apidoc.js';
import { checkSpecFile } from './check.js';
import { expandHome, findClasses, loadSpecFile, resolveSource } from './load.js';
import { buildPlan, className } from './plan.js';
import { buildTestCases, diffCases, renderTestsMd } from './testcases.js';
import type { TestCaseSet } from './testcases.js';
import type { PlanContext } from './plan.js';
import { filterSections, parseTests } from './tests.js';
import { summarize } from './report.js';
import { RULE_GATE } from './types.js';
import { suggestTests } from './suggest.js';
import type { Spec } from './types.js';

const args = process.argv.slice(2);
const oi = args.indexOf('--out-dir');
const outArg = oi >= 0 ? args[oi + 1] : undefined;
const specPath = args.find((a, i) => !a.startsWith('--') && (oi < 0 || i !== oi + 1));

if (!specPath) {
  process.stderr.write('用法：spec-plan <spec.yaml> [--out-dir <dir>]\n');
  process.exit(2);
}

const { findings, specDir } = checkSpecFile(specPath, { gate: 'design' });
const sum = summarize(findings);
const { raw } = loadSpecFile(specPath);
const spec = raw as Spec;
const mod = spec.module;
const ctx: PlanContext = { specDir, errors: sum.error, warns: sum.warn };
const codeRun = checkSpecFile(specPath, { gate: 'code' }).findings;
ctx.codeQuestions = codeRun.filter((f) => f.level === 'error' && RULE_GATE[f.id] === 'code');
ctx.acceptS08 = checkSpecFile(specPath, { gate: 'accept' }).findings.filter((f) => f.id === 'S08' && f.level === 'error').length;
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

const outDir = resolve(outArg ?? `${specDir}/plan`);
let prevCases: TestCaseSet | undefined;
try { prevCases = JSON.parse(readFileSync(`${outDir}/tests.json`, 'utf8')) as TestCaseSet; } catch { prevCases = undefined; }
if (prevCases && !Array.isArray(prevCases.cases)) prevCases = undefined;
const caseSet = buildTestCases(spec, ctx.apiDoc);
const caseDiff = diffCases(prevCases, caseSet);
ctx.testCount = { cases: caseSet.cases.length, manual: caseSet.manual.length };
const { planMd, screens } = buildPlan(spec, ctx);
mkdirSync(`${outDir}/screens`, { recursive: true });
writeFileSync(`${outDir}/plan.md`, planMd);
for (const [id, md] of Object.entries(screens)) writeFileSync(`${outDir}/screens/${id}.md`, md);
writeFileSync(`${outDir}/tests.json`, JSON.stringify(caseSet, null, 2) + '\n');
writeFileSync(`${outDir}/tests.md`, renderTestsMd(caseSet, caseDiff, { hasApiDoc: !!ctx.apiDoc, prev: prevCases }));
process.stdout.write(`已生成 ${outDir}/plan.md 和 ${Object.keys(screens).length} 个页面文件\n`);
process.stdout.write(`测试用例 ${caseSet.cases.length} 条（${prevCases ? `新增 ${caseDiff.added.length} · 变化 ${caseDiff.changed.length} · 删掉 ${caseDiff.removed.length}` : '首次生成'}），人工检查 ${caseSet.manual.length} 条\n`);
process.exit(sum.error ? 1 : 0);
