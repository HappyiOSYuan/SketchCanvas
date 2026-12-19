import type { SpecPatch } from '../../../main/saveSpec';
import { analyzeNotes, markIds } from '../../../../../spec-core/src/notes';
import type { NoteInfo } from '../../../../../spec-core/src/notes';
import type { Note } from '../../../../../spec-core/src/types';
import type { Screen, Spec } from '../../../shared/api';
import { splitNoteText } from './noteSplit';
import type { OcrLine } from './noteSplit';

export type { Note };

const isObj = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v);
const arr = <T>(v: unknown): T[] => (Array.isArray(v) ? (v as T[]) : []);

export const notesOf = (spec: Spec): Note[] => arr<Note>(spec?.module?.notes).filter(isObj) as Note[];

/**
 * 一张说明图 → 条目：lines 为 null（识别不可用）或没识别出字时，建一条空文字的条目让用户补；
 * 否则按编号切开。条目都带 ocr: true，来源图写进 image。
 */
export function entriesFromImage(image: string, lines: OcrLine[] | null, screens: string[], taken: string[]): Note[] {
  const parts = lines && lines.length ? splitNoteText(lines, { taken, fallbackPrefix: 'N' }) : [];
  if (!parts.length) {
    let k = 1;
    while (taken.includes(`N${k}`)) k++;
    parts.push({ id: `N${k}`, text: '' });
  }
  return parts.map((p) => ({ id: p.id, text: p.text, image, ocr: true, ...(screens.length ? { screens: [...screens] } : {}) }));
}

/** 往 module.notes 末尾追加条目（module.notes 缺失时整段新建）。 */
export function addNotesPatches(spec: Spec, items: Note[]): SpecPatch[] {
  if (!items.length) return [];
  const cur = spec?.module?.notes;
  if (Array.isArray(cur)) return items.map((n, k) => ({ path: ['module', 'notes', cur.length + k], value: n }));
  return [{ path: ['module', 'notes'], value: items }];
}

/** 页面附图里还没有被任何条目引用（image）的图：rel + 挂着它的页面。总览图不算。 */
export function unrecognizedAttachments(spec: Spec): { rel: string; screens: string[] }[] {
  const done = new Set(notesOf(spec).map((n) => n.image).filter((x): x is string => typeof x === 'string'));
  const out = new Map<string, string[]>();
  for (const s of arr<Screen>(spec?.screens)) {
    if (!isObj(s) || typeof s.id !== 'string') continue;
    for (const a of arr<unknown>(s.attachments)) {
      if (typeof a !== 'string' || done.has(a)) continue;
      out.set(a, [...(out.get(a) ?? []), s.id]);
    }
  }
  return [...out].map(([rel, screens]) => ({ rel, screens }));
}

export interface NoteStats { total: number; unattached: number; unconfirmed: number; unmatched: number }
export function noteStats(infos: NoteInfo[]): NoteStats {
  const live = infos.filter((n) => !n.skipped);
  return {
    total: infos.length,
    unattached: live.filter((n) => !n.attached).length,
    unconfirmed: live.filter((n) => n.note.ocr === true).length,
    unmatched: live.filter((n) => n.unmatched.length > 0).length,
  };
}

export const analyze = (spec: Spec) => analyzeNotes(spec);

/** 条目的文字前两行（页面详情里的摘要） */
export function firstLines(text: string, n = 2): string {
  return String(text ?? '').split('\n').filter((l) => l.trim() !== '').slice(0, n).join('\n');
}

/** 挂到某页的条目（显式 screens / 编号自动关联 / scope: module；skip 的不算） */
export function notesForScreen(spec: Spec, screenId: string): NoteInfo[] {
  return analyzeNotes(spec).notes.filter((n) => !n.skipped && (n.explicit.includes(screenId) || n.auto.some((a) => a.screen === screenId) || n.moduleScope));
}

/** 页面 / 连线 / 流程上标记了条目 oldId 的 note，改成 newId（条目改 id 时同步，免得标记悬空）。 */
export function renameNoteMarkPatches(spec: Spec, oldId: string, newId: string): SpecPatch[] {
  const out: SpecPatch[] = [];
  const fix = (item: unknown, path: (string | number)[]) => {
    if (!isObj(item) || item.note === undefined) return;
    const ids = markIds(item.note);
    if (!ids.includes(oldId)) return;
    const next = ids.map((x) => (x === oldId ? newId : x));
    out.push({ path: [...path, 'note'], value: typeof item.note === 'string' ? next[0] : next });
  };
  arr(spec.links).forEach((l, i) => fix(l, ['links', i]));
  arr<Screen>(spec.screens).forEach((s, si) => {
    if (!isObj(s)) return;
    for (const k of ['messages', 'inputs', 'display', 'calc']) arr((s as Record<string, unknown>)[k]).forEach((x, i) => fix(x, ['screens', si, k, i]));
  });
  arr<Record<string, unknown>>(spec.flows).forEach((f, fi) => {
    if (!isObj(f)) return;
    for (const k of ['state', 'interrupts']) arr(f[k]).forEach((x, i) => fix(x, ['flows', fi, k, i]));
  });
  return out;
}

/** 条目上标记它的字段列表，如「Detail › display」「links[12]」；lands / manual 也列出 */
export function landedWhere(n: NoteInfo): string[] {
  const out = n.marks.map((m) => {
    const f = /^screens\[\d+\]\.(\w+)/.exec(m.where);
    return f && m.screen ? `${m.screen} › ${f[1]}` : m.where;
  });
  for (const l of n.lands) out.push(`${l.screen} › ${l.field}`);
  if (n.manual) out.push('人工检查');
  return [...new Set(out)];
}
