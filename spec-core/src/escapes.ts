import { existsSync, readFileSync } from 'node:fs';
import { parse } from 'yaml';

export const ESCAPE_STAGES = ['decide', 'record', 'transmit', 'implement', 'verify'] as const;
export const ESCAPE_FIXES = ['spec', 'rule', 'code', 'none'] as const;
export type EscapeStage = (typeof ESCAPE_STAGES)[number];
export type EscapeFix = (typeof ESCAPE_FIXES)[number];

export interface EscapeEntry {
  id: string;
  date: string;
  screen?: string;
  what: string;
  stage: EscapeStage;
  /** S01…S20 规则号 | test | review | none */
  should_catch: string;
  why_missed: string;
  fix: EscapeFix;
}
export interface EscapeLoad { escapes: EscapeEntry[]; errors: string[] }
export interface EscapeSummary {
  total: number;
  byStage: Record<string, number>;
  byShouldCatch: Record<string, number>;
  byFix: Record<string, number>;
  /** should_catch 指向某条规则（S01…S20）、但当时没拦住的条目 */
  ruleMisses: EscapeEntry[];
}

const isObj = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v);
const SHOULD_CATCH = /^(S\d{2}|test|review|none)$/;

/** 读 escapes.yaml；文件缺失返回空；坏条目进 errors，不抛异常 */
export function loadEscapes(path: string): EscapeLoad {
  if (!existsSync(path)) return { escapes: [], errors: [`文件不存在：${path}`] };
  let raw: unknown;
  try { raw = parse(readFileSync(path, 'utf8')); } catch (e) { return { escapes: [], errors: [`解析失败：${(e as Error).message}`] }; }
  if (!isObj(raw) || !Array.isArray(raw.escapes)) return { escapes: [], errors: ['缺少 escapes 列表'] };
  const escapes: EscapeEntry[] = [];
  const errors: string[] = [];
  const seen = new Set<string>();
  raw.escapes.forEach((e: unknown, i: number) => {
    if (!isObj(e)) { errors.push(`escapes[${i}] 不是对象`); return; }
    const tag = typeof e.id === 'string' && e.id ? e.id : `escapes[${i}]`;
    const bad: string[] = [];
    for (const k of ['id', 'what', 'why_missed']) if (typeof e[k] !== 'string' || !(e[k] as string).trim()) bad.push(`缺 ${k}`);
    const date = e.date instanceof Date ? e.date.toISOString().slice(0, 10) : typeof e.date === 'string' ? e.date : '';
    if (!date) bad.push('缺 date');
    if (!ESCAPE_STAGES.includes(e.stage as EscapeStage)) bad.push(`stage 非法（${String(e.stage ?? '空')}，应为 ${ESCAPE_STAGES.join('/')}）`);
    if (typeof e.should_catch !== 'string' || !SHOULD_CATCH.test(e.should_catch)) bad.push(`should_catch 非法（${String(e.should_catch ?? '空')}，应为 S01…S20 / test / review / none）`);
    if (!ESCAPE_FIXES.includes(e.fix as EscapeFix)) bad.push(`fix 非法（${String(e.fix ?? '空')}，应为 ${ESCAPE_FIXES.join('/')}）`);
    if (typeof e.id === 'string' && e.id) { if (seen.has(e.id)) bad.push('id 重复'); seen.add(e.id); }
    if (bad.length) { errors.push(`${tag}：${bad.join('；')}`); return; }
    escapes.push({
      id: e.id as string, date, ...(typeof e.screen === 'string' && e.screen ? { screen: e.screen } : {}),
      what: e.what as string, stage: e.stage as EscapeStage, should_catch: e.should_catch as string,
      why_missed: e.why_missed as string, fix: e.fix as EscapeFix,
    });
  });
  return { escapes, errors };
}

const count = (xs: string[]) => { const m: Record<string, number> = {}; for (const x of xs) m[x] = (m[x] ?? 0) + 1; return m; };

export function summarizeEscapes(list: EscapeEntry[]): EscapeSummary {
  return {
    total: list.length,
    byStage: count(list.map((e) => e.stage)),
    byShouldCatch: count(list.map((e) => e.should_catch)),
    byFix: count(list.map((e) => e.fix)),
    ruleMisses: list.filter((e) => /^S\d{2}$/.test(e.should_catch)),
  };
}
