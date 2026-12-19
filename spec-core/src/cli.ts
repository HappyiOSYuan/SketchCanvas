#!/usr/bin/env -S npx tsx
import { writeFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { existsSync, readFileSync } from 'node:fs';
import { checkSpecFile } from './check.js';
import { loadSpecFile, resolveSource } from './load.js';
import { readApiDocLock, sha256, writeApiDocLock } from './apidiff.js';
import { filterSections, parseTests } from './tests.js';
import { suggestTests } from './suggest.js';
import { GATES } from './types.js';
import type { Gate, Spec } from './types.js';
import { renderReport, summarize } from './report.js';

const args = process.argv.slice(2);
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
  process.exit(2);
}
if (!GATES.includes(gateArg as Gate)) {
  process.stderr.write(`--gate 只能是 ${GATES.join(' / ')}\n`);
  process.exit(2);
}
const gate = gateArg as Gate;

if (!spec) {
  process.stderr.write('用法：spec-check <spec.yaml> [--json] [--suggest-tests] [--gate design|code|accept] [--accept-api-doc] [--no-write] [--out report.md]\n');
  process.exit(2);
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
    process.exit(2);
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
process.exit(sum.error ? 1 : 0);
