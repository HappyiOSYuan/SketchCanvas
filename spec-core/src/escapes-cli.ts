#!/usr/bin/env -S npx tsx
import { existsSync, statSync } from 'node:fs';
import { basename, join, resolve } from 'node:path';
import { loadEscapes, summarizeEscapes } from './escapes.js';
import type { EscapeEntry } from './escapes.js';

const paths = process.argv.slice(2).filter((a) => !a.startsWith('--'));
if (!paths.length) {
  process.stderr.write('用法：escapes <包目录或 escapes.yaml>...\n');
  process.exit(2);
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
