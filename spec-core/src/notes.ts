import type { Note, Spec } from './types.js';

type Obj = Record<string, any>;
const isObj = (v: unknown): v is Obj => typeof v === 'object' && v !== null && !Array.isArray(v);
const arr = <T = any>(v: unknown): T[] => (Array.isArray(v) ? (v as T[]) : []);
const str = (v: unknown): v is string => typeof v === 'string' && v.trim() !== '';

/** 文档页面编号：1-3 个大写字母 + 1-3 位数字（A12、B12、C34）；T26 这类测试编号不算 */
export function extractPageCodes(text: string): string[] {
  const out: string[] = [];
  for (const m of String(text ?? '').matchAll(/\b[A-Z]{1,3}\d{1,3}\b/g)) {
    if (/^T\d+$/.test(m[0]) || out.includes(m[0])) continue;
    out.push(m[0]);
  }
  return out;
}

export interface NoteMarkRef {
  /** 标记所在位置，如 screens[0].messages[1] / links[2] */
  where: string;
  /** 所在页面（links 取 from；flows 取 show_on / 第一个页面） */
  screen?: string;
}

export interface NoteInfo {
  note: Note;
  index: number;
  skipped: boolean;
  /** 显式写的 screens（存在的页面） */
  explicit: string[];
  /** 编号自动关联：{ code, screen } */
  auto: { code: string; screen: string }[];
  /** 对不上任何页面 code 的编号 */
  unmatched: string[];
  moduleScope: boolean;
  /** 归属了（显式 / 自动 / module） */
  attached: boolean;
  marks: NoteMarkRef[];
  /** 有效的 lands（screen 存在、field 合法） */
  lands: { screen: string; field: string }[];
  manual: boolean;
  /** 落了字段（标记 / lands / manual 任一） */
  landed: boolean;
}

export interface NotesAnalysis {
  notes: NoteInfo[];
  /** 标记指向不存在的条目 id */
  danglingMarks: { id: string; where: string }[];
  /** 有效的 note 条目 id → 信息 */
  byId: Map<string, NoteInfo>;
}

export const markIds = (m: unknown): string[] => (typeof m === 'string' ? [m] : Array.isArray(m) ? m.filter((x) => typeof x === 'string') : []).map((x) => x.trim()).filter(Boolean);

/** 收集所有带 note 标记的位置 */
function collectMarks(spec: Spec): { id: string; ref: NoteMarkRef }[] {
  const out: { id: string; ref: NoteMarkRef }[] = [];
  const add = (mark: unknown, where: string, screen?: string) => {
    for (const id of markIds(mark)) out.push({ id, ref: { where, ...(screen ? { screen } : {}) } });
  };
  arr<Obj>(spec.links).forEach((l, i) => { if (isObj(l)) add(l.note, `links[${i}]`, typeof l.from === 'string' ? l.from : undefined); });
  arr<Obj>(spec.screens).forEach((s, si) => {
    if (!isObj(s)) return;
    const sid = typeof s.id === 'string' ? s.id : undefined;
    const base = `screens[${si}]`;
    for (const k of ['messages', 'inputs', 'display', 'calc']) {
      arr<Obj>(s[k]).forEach((x, i) => { if (isObj(x)) add(x.note, `${base}.${k}[${i}]`, sid); });
    }
  });
  arr<Obj>(spec.flows).forEach((f, fi) => {
    if (!isObj(f)) return;
    const first = arr<string>(f.screens)[0];
    for (const k of ['state', 'interrupts']) {
      arr<Obj>(f[k]).forEach((x, i) => {
        if (isObj(x)) add(x.note, `flows[${fi}].${k}[${i}]`, typeof x.show_on === 'string' ? x.show_on : first);
      });
    }
  });
  return out;
}

export function analyzeNotes(spec: Spec): NotesAnalysis {
  const rawNotes = arr<Note>(spec?.module?.notes).filter(isObj) as Note[];
  const screens = arr<Obj>(spec?.screens).filter(isObj);
  const screenIds = new Set(screens.map((s) => s.id).filter(str));
  const byCode = new Map<string, string>();
  for (const s of screens) if (str(s.code) && str(s.id) && !byCode.has(s.code.trim())) byCode.set(s.code.trim(), s.id);
  const marks = collectMarks(spec);

  const notes: NoteInfo[] = rawNotes.map((note, index) => {
    const id = typeof note.id === 'string' ? note.id.trim() : '';
    const skipped = isObj(note.skip);
    const explicit = [...new Set(arr<string>(note.screens).filter((x) => typeof x === 'string' && screenIds.has(x)))];
    const auto: { code: string; screen: string }[] = [];
    const unmatched: string[] = [];
    if (!skipped) {
      for (const code of extractPageCodes(String(note.text ?? ''))) {
        const sc = byCode.get(code);
        if (sc) auto.push({ code, screen: sc }); else unmatched.push(code);
      }
    }
    const moduleScope = note.scope === 'module';
    const myMarks = id ? marks.filter((m) => m.id === id).map((m) => m.ref) : [];
    const lands = arr<Obj>(note.lands)
      .filter((l) => isObj(l) && str(l.screen) && screenIds.has(l.screen) && ['states', 'on'].includes(l.field))
      .map((l) => ({ screen: String(l.screen), field: String(l.field) }));
    const manual = str(note.manual);
    return {
      note, index, skipped, explicit, auto, unmatched, moduleScope,
      attached: explicit.length > 0 || moduleScope || auto.length > 0,
      marks: myMarks, lands, manual,
      landed: myMarks.length > 0 || lands.length > 0 || manual,
    };
  });
  const byId = new Map<string, NoteInfo>();
  for (const n of notes) {
    const id = typeof n.note.id === 'string' ? n.note.id.trim() : '';
    if (id && !byId.has(id)) byId.set(id, n);
  }
  const danglingMarks = marks.filter((m) => !byId.has(m.id)).map((m) => ({ id: m.id, where: m.ref.where }));
  return { notes, danglingMarks, byId };
}

/** 条目挂到哪些页面（显式 + 自动，去重保序）；module 范围不列 */
export function noteScreens(n: NoteInfo): string[] {
  return [...new Set([...n.explicit, ...n.auto.map((a) => a.screen)])];
}
