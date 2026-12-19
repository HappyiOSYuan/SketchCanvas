export interface OcrLine { text: string; x: number; top: number; h: number }
export interface SplitOpts {
  /** 已被占用的条目 id（包里已有 + 本批已生成） */
  taken: string[];
  /** 没有编号时的 id 前缀（N → N1、N2…） */
  fallbackPrefix: string;
}

const MULTI = /^(\d+(?:\.\d+)+)/;
const SINGLE = /^(\d+)[、.．]/;
/** 单级章节行：数字后紧跟空白 / 中文 / 大写字母 / 引号（不是 ) ） .数字 、） */
const CHAPTER = /^(\d{1,3})(?=[\s\u4e00-\u9fffA-Z"'\u201c\u2018])/;

/** 识别出的文字行按 top、再按 x 排序，同一视觉行里的多段按 x 用空格连成一行。 */
export function joinLines(lines: OcrLine[]): string[] {
  const sorted = [...lines].filter((l) => l.text.trim() !== '').sort((a, b) => a.top - b.top || a.x - b.x);
  const rows: OcrLine[][] = [];
  for (const l of sorted) {
    const row = rows[rows.length - 1];
    if (row && Math.abs(l.top - row[0].top) <= Math.max(row[0].h, l.h) * 0.5) row.push(l);
    else rows.push([l]);
  }
  return rows.map((r) => r.sort((a, b) => a.x - b.x).map((l) => l.text.trim()).join(' '));
}

/**
 * 说明图识别出的文字行切成条目：多级编号（29.6、30.1）开头的行开一个新条目，id = 编号；
 * 整张图没有多级编号时退而用单级（1、 2.）；1) ——  开头的子项和续行并进当前条目。
 * 第一个编号之前的文字、或整张图都没编号的文字成一个 N<k> 条目；id 与 taken 重复就加 -2、-3。
 */
export function splitNoteText(lines: OcrLine[], opts: SplitOpts): { id: string; text: string }[] {
  const rows = joinLines(lines);
  if (!rows.length) return [];
  const taken = new Set(opts.taken);
  const unique = (base: string) => {
    let id = base;
    for (let n = 2; taken.has(id); n++) id = `${base}-${n}`;
    taken.add(id);
    return id;
  };
  const fallback = () => {
    for (let k = 1; ; k++) {
      const id = `${opts.fallbackPrefix}${k}`;
      if (!taken.has(id)) { taken.add(id); return id; }
    }
  };
  const re = rows.some((r) => MULTI.test(r)) ? MULTI : SINGLE;
  // 有多级编号时，单级章节行（30 F90、31 C34）也开新条目：数字是本图某个多级编号的首段，或 = 上一条 id 首段 + 1
  const firsts = new Set(rows.flatMap((r) => { const m = MULTI.exec(r); return m ? [m[1].split('.')[0]] : []; }));
  const out: { id: string; text: string[] }[] = [];
  const head: string[] = [];
  for (const r of rows) {
    let m = re.exec(r);
    if (!m && re === MULTI) {
      const c = CHAPTER.exec(r);
      const prev = out.length ? /^\d+/.exec(out[out.length - 1].id) : null;
      if (c && (firsts.has(c[1]) || (prev && Number(prev[0]) + 1 === Number(c[1])))) m = c;
    }
    if (m) out.push({ id: unique(m[1]), text: [r] });
    else if (out.length) out[out.length - 1].text.push(r);
    else head.push(r);
  }
  const res = out.map((o) => ({ id: o.id, text: o.text.join('\n') }));
  if (head.length) res.unshift({ id: fallback(), text: head.join('\n') });
  return res;
}
