export interface ApiField { name: string; type: string; desc: string; required?: boolean }

export interface ApiEntry {
  ref: string;
  title: string;
  endpoint: string;
  endpointName: string;
  method: string;       // JSON | 表单 | multipart/form-data | 原文；文档没写 = ''
  methodKnown: boolean;
  fields: ApiField[];   // 返回参数表
  fieldsKnown: boolean; // 文档里读到了返回表
  params: ApiField[];   // 入参表（含必选 / 必填列）
  paramsKnown: boolean; // 文档里读到了入参表
}

export interface ApiDoc { entries: ApiEntry[] }

export interface BranchField { field: string; values: string[] }

const CODE = /^[A-Z]{1,3}\d{1,3}$/;

function normMethod(raw: string): string {
  const s = raw.replace(/\*/g, '').trim();
  if (/json/i.test(s)) return 'JSON';
  if (/multipart/i.test(s)) return 'multipart/form-data';
  if (/表单/.test(s)) return '表单';
  return s;
}

const PATH = '\\/[A-Za-z0-9_]+(?:\\/[A-Za-z0-9_]+)*\\.do';
const PATH_ANY = new RegExp(PATH, 'g');
/** 接口行：去掉行首的 `- `、`<p>`、`接口：` 之类的标签后，直接以路径开头（可带反引号）。 */
const IFACE_LINE = new RegExp(
  '^(?:[-*>]\\s+)?(?:<p>)?\\*{0,2}(?:(?:请求URL|接口(?:链接|地址|名)?)\\s*[:：]\\s*\\*{0,2}\\s*)?(?:(?:GET|POST)\\s+)?`?(' + PATH + ')',
  'i',
);

function cells(line: string): string[] {
  return line.trim().replace(/^\|/, '').replace(/\|$/, '').split('|').map((c) => c.trim());
}

/** 表头 / 名称单元格清理：粗体、反引号、&nbsp;、<br>、首尾空白。 */
const ent = (s: string) => s.replace(/&gt;/g, '>').replace(/&lt;/g, '<').replace(/&amp;/g, '&');
const clean = (s: string) => ent(s).replace(/\*\*/g, '').replace(/`/g, '').replace(/&nbsp;/g, ' ').replace(/<br\s*\/?>/gi, ' ').trim();
const cleanText = (s: string) => ent(s).replace(/\*\*/g, '').replace(/&nbsp;/g, ' ').trim();

interface Table { start: number; header: string[]; rows: string[][] }

/** 抽出 [from, to) 内的 markdown 表格（跳过代码围栏里的行）。 */
function tablesIn(lines: string[], fence: boolean[], from: number, to: number): Table[] {
  const out: Table[] = [];
  let cur: string[][] | null = null;
  let start = 0;
  const close = () => {
    if (cur && cur.length) {
      const [header, ...rest] = cur;
      out.push({ start, header: header.map(clean), rows: rest.filter((r) => !r.every((c) => /^:?-+:?$/.test(c.replace(/\s/g, '')) || c === '')) });
    }
    cur = null;
  };
  for (let i = from; i < to; i++) {
    const l = lines[i];
    if (!fence[i] && l.trim().startsWith('|')) {
      if (!cur) { cur = []; start = i; }
      cur.push(cells(l));
    } else close();
  }
  close();
  return out;
}

const HEAD = /^(#{1,4})\s+(.*?)\s*#*\s*$/;
const REF = /^(\d+(?:\.\d+)*)\s*(?:[.、．]\s*|\s+)(.*)$/;
const REF_END = /^(\d+(?:\.\d+)*)[.、．]?$/;
const NAME_LINE = /^\s*\*{0,2}接口名\s*\d*\s*[:：]/;

export function parseApiDoc(md: string): ApiDoc {
  const lines = md.split('\n').map((l) => l.replace(/\r$/, ''));
  const fence: boolean[] = [];
  let inFence = false;
  for (const l of lines) {
    if (/^\s*(```|~~~)/.test(l)) { fence.push(true); inFence = !inFence; } else fence.push(inFence);
  }

  // 接口位置（同一路径只取第一次）
  const hits: { line: number; path: string }[] = [];
  const seen = new Set<string>();
  lines.forEach((l, i) => {
    if (fence[i]) return;
    const m = l.trim().match(IFACE_LINE);
    if (m && !seen.has(m[1])) { seen.add(m[1]); hits.push({ line: i, path: m[1] }); }
  });
  if (hits.length === 0) {
    // 兜底：没有任何「接口行」时，文中出现的路径都算
    lines.forEach((l, i) => {
      if (fence[i]) return;
      for (const m of l.matchAll(PATH_ANY)) if (!seen.has(m[0])) { seen.add(m[0]); hits.push({ line: i, path: m[0] }); }
    });
  }

  // 分组：相邻（之间只有空行）的接口行共用一个范围，如「安卓 / ios」两个路径
  const groupStart: number[] = [];
  const groupOf: number[] = [];
  hits.forEach((h, k) => {
    const prev = hits[k - 1];
    const adjacent = prev && lines.slice(prev.line + 1, h.line).every((x) => x.trim() === '');
    if (!adjacent) groupStart.push(h.line);
    groupOf.push(groupStart.length - 1);
  });

  // before[i] = 第 i 行之前、最近一条（围栏外的）匹配行
  const lastBefore = (re: RegExp): number[] => {
    let last = -1;
    return lines.map((l, i) => { const prev = last; if (!fence[i] && re.test(l)) last = i; return prev; });
  };
  const headBefore = lastBefore(HEAD);
  const nameBefore = lastBefore(NAME_LINE);
  const summaryBefore = lastBefore(/简要描述/);

  // 同一组的接口行共用一段正文，范围内的查找每组只做一次
  const groups = groupStart.map((from, g) => {
    const to = g + 1 < groupStart.length ? groupStart[g + 1] : lines.length;
    const firstIn = (test: (l: string) => boolean): number => {
      for (let i = from; i < to; i++) if (!fence[i] && test(lines[i])) return i;
      return -1;
    };
    let method: string | undefined;
    const methodRaw = (): string => {
      if (method !== undefined) return method;
      method = '';
      for (let i = from; i < to && !method; i++) {
        if (fence[i]) continue;
        const m = lines[i].match(/请求方式\s*[:：]?\s*\*{0,2}\s*(.*)$/);
        if (!m) continue;
        let v = clean(m[1]);
        if (!v) {
          const nx = lines.slice(i + 1, i + 4).find((x) => x.trim() !== '');
          v = nx ? clean(nx.replace(/^\s*[-*]\s+/, '')) : '';
        }
        if (v) method = v;
      }
      return method;
    };
    return {
      tables: tablesIn(lines, fence, from, to),
      markerAt: firstIn((l) => l.includes('返回参数说明')),
      retLineAt: firstIn((l) => /返回/.test(l)),
      methodRaw,
    };
  });

  const entries: ApiEntry[] = [];
  hits.forEach((h, k) => {
    const { tables, markerAt, retLineAt, methodRaw: groupMethod } = groups[groupOf[k]];

    // 名称 / ref
    const hi = headBefore[h.line];
    const ni = nameBefore[h.line];
    let ref = '';
    let title = '';
    if (hi >= 0) {
      const t = clean(lines[hi].match(HEAD)![2]);
      const m = t.match(REF) ?? t.match(REF_END);
      if (m) { ref = m[1]; title = (m[2] ?? '').trim(); } else title = t;
    }
    if (ni > hi) title = clean(lines[ni].replace(NAME_LINE, ''));
    if (!title) {
      const si = summaryBefore[h.line];
      if (si >= 0) {
        const nx = lines.slice(si + 1, si + 4).find((x) => x.trim() !== '');
        if (nx) title = clean(nx.replace(/^\s*[-*]\s+/, ''));
      }
    }

    // 请求方式
    const inline = lines[h.line].slice(lines[h.line].indexOf(h.path) + h.path.length).match(/方式\s*[:：]\s*(.+?)\s*$/);
    const methodRaw = inline ? inline[1] : groupMethod();
    const method = methodRaw ? normMethod(methodRaw) : '';

    // 表格
    const col = (hdr: string[], re: RegExp) => hdr.findIndex((c) => re.test(c));
    const isParams = (t: Table) => col(t.header, /参数|字段|名称/) >= 0 && col(t.header, /必选|必填/) >= 0;
    const pt = tables.find(isParams);
    const params: ApiField[] = pt ? pt.rows.map((r) => {
      const ni2 = Math.max(col(pt.header, /参数|字段|名称/), 0);
      const ti = col(pt.header, /类型/);
      const ri = col(pt.header, /必选|必填/);
      const di = col(pt.header, /说明|描述|备注/);
      return {
        name: clean(r[ni2] ?? ''), type: cleanText(r[ti >= 0 ? ti : 1] ?? ''),
        required: /^(是|必填|必选|y|yes|true|√|✓)$/i.test(clean(r[ri] ?? '')),
        desc: cleanText(r[di >= 0 ? di : r.length - 1] ?? ''),
      };
    }) : [];

    let rt: Table | undefined;
    if (markerAt >= 0) {
      const t0 = tables.find((t) => t.start > markerAt);
      const between = t0 ? lines.slice(markerAt + 1, t0.start).some((l) => /^#{1,4}\s/.test(l)) : true;
      if (t0 && !between && !isParams(t0)) rt = t0;
    }
    if (!rt && retLineAt >= 0) {
      rt = tables.find((t) => t.start > retLineAt && !isParams(t) && col(t.header, /参数|字段/) >= 0 && col(t.header, /说明/) >= 0);
    }
    const fields: ApiField[] = rt ? rt.rows.map((r) => {
      const t = rt!;
      const ni2 = Math.max(col(t.header, /参数|字段/), 0);
      const ti = col(t.header, /类型/);
      const di = col(t.header, /说明|描述|备注/);
      return { name: clean(r[ni2] ?? ''), type: cleanText(r[ti >= 0 ? ti : 1] ?? ''), desc: cleanText(r[di >= 0 ? di : r.length - 1] ?? '') };
    }) : [];

    entries.push({
      ref, title, endpoint: h.path,
      endpointName: h.path.split('/').filter(Boolean).pop() ?? '',
      method, methodKnown: method !== '',
      fields, fieldsKnown: !!rt,
      params, paramsKnown: !!pt,
    });
  });
  return { entries };
}

/** 入参名的顶层部分：a[].b / a.b -> a */
export const topName = (n: string) => n.split(/[[.]/)[0];

/** S15 / 换版对比用的返回字段：数组响应（所有行都以 []. 开头）取 [].x 的 x；否则跳过嵌套行和 data / error.message。 */
export function responseFields(entry: ApiEntry): string[] {
  const names = entry.fields.map((f) => f.name).filter(Boolean);
  if (names.length && names.every((n) => n.startsWith('[].'))) return names.map((n) => n.slice(3)).filter((n) => !/[[.]/.test(n));
  return names.filter((n) => !/[[.]/.test(n) && n !== 'data');
}

export function endpointBase(e: string): string {
  return typeof e === 'string' ? e.split('/').filter(Boolean).pop() ?? '' : '';
}

export type Lookup = { entry?: ApiEntry; error?: string };

export function findEntry(doc: ApiDoc, ref?: string | number, endpoint?: string): Lookup {
  const base = endpoint ? endpointBase(endpoint) : '';
  if (ref !== undefined && ref !== null && String(ref) !== '') {
    const same = doc.entries.filter((e) => e.ref === String(ref));
    const entry = (base && same.find((e) => e.endpointName === base)) || same[0];
    if (!entry) return { error: `接口文档里没有第 ${ref} 条` };
    if (base && entry.endpointName !== base) {
      return { entry, error: `ref ${ref} 对应的接口是 ${entry.endpointName}，与 endpoint ${base} 不一致` };
    }
    return { entry };
  }
  if (!base) return { error: '没有写 ref 或 endpoint' };
  const hits = doc.entries.filter((e) => e.endpointName === base);
  if (hits.length === 0) return { error: `接口文档里找不到 ${base}` };
  if (hits.length > 1) return { error: `${base} 在文档里出现 ${hits.length} 处（第 ${hits.map((h) => h.ref).join('、')} 条），请用 ref 指定` };
  return { entry: hits[0] };
}

/** 说明里反引号包起来、形如 W39 的页面码；说明里出现 null 则附加 'null'。 */
export function codesIn(desc: string): string[] {
  const codes = [...desc.matchAll(/`([^`]+)`/g)].map((m) => m[1]).filter((c) => CODE.test(c));
  return [...new Set(codes)];
}

export function valuesOf(desc: string): string[] {
  const v = codesIn(desc);
  if (/null/i.test(desc) && v.length) v.push('null');
  return v;
}

/** 自动识别的分支字段：说明含「页面」或「跳转」，且页面码 ≥2 个。 */
export function autoBranchFields(entry: ApiEntry): BranchField[] {
  const out: BranchField[] = [];
  for (const f of entry.fields) {
    if (!/页面|跳转/.test(f.desc)) continue;
    if (codesIn(f.desc).length >= 2) out.push({ field: f.name, values: valuesOf(f.desc) });
  }
  return out;
}

/** when 里抓 字段=值；为空 / =null 视为 null。标量按字符串处理，其他形状当作没有条件。 */
export function parseWhen(raw: unknown): [string, string][] {
  const when = typeof raw === 'string' || typeof raw === 'number' || typeof raw === 'boolean' ? String(raw) : '';
  const out: [string, string][] = [];
  for (const m of when.matchAll(/([A-Za-z_][\w.]*)\s*(?:==?|为|是)\s*([A-Za-z0-9_]+(?:\s*[/|]\s*[A-Za-z0-9_]+)*)/g)) {
    for (const v of m[2].split(/[/|]/)) out.push([m[1], v.trim()]);
  }
  for (const m of when.matchAll(/([A-Za-z_][\w.]*)\s*为空/g)) out.push([m[1], 'null']);
  return out;
}
