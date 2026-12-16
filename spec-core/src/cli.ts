#!/usr/bin/env -S npx tsx
import { writeFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { existsSync, readFileSync } from 'node:fs';
import { checkSpecFile } from './check.js';
import { loadSpecFile, resolveSource } from './load.js';
import { filterSections, parseTests } from './tests.js';
import { suggestTests } from './suggest.js';
import { GATES } from './types.js';
import type { Gate, Spec } from './types.js';
import { renderReport, summarize } from './report.js';

const args = process.argv.slice(2);
const json = args.includes('--json');
const suggest = args.includes('--suggest-tests');
const oi = args.indexOf('--out');
const out = oi >= 0 ? args[oi + 1] : undefined;
const gi = args.indexOf('--gate');
const gateArg = gi >= 0 ? args[gi + 1] : 'accept';
const spec = args.find((a, i) => !a.startsWith('--') && (oi < 0 || i !== oi + 1) && (gi < 0 || i !== gi + 1));

if (!GATES.includes(gateArg as Gate)) {
  process.stderr.write(`--gate 只能是 ${GATES.join(' / ')}\n`);
  process.exit(2);
}
const gate = gateArg as Gate;

if (!spec) {
  process.stderr.write('用法：spec-check <spec.yaml> [--json] [--suggest-tests] [--gate design|code|accept] [--out report.md]\n');
  process.exit(2);
}

const { findings, specDir } = checkSpecFile(spec, { gate });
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
const md = renderReport(findings, undefined, suggestions);
writeFileSync(resolve(out ?? `${specDir}/report.md`), md);
const sum = summarize(findings);
process.stdout.write(json ? JSON.stringify({ ok: sum.error === 0, gate, summary: sum, findings }, null, 2) + '\n' : md);
process.exit(sum.error ? 1 : 0);
