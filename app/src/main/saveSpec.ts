import { Document, Scalar, isMap, isNode, isScalar, isSeq, parse as parseYaml, parseDocument, visit } from 'yaml';
import type { Pair, YAMLMap, YAMLSeq } from 'yaml';
// 这个文件主要在渲染端执行（store 引用），语言跟着所在进程走
import { tShared as t } from '../shared/i18n';

/**
 * spec.yaml 往返写回。
 *
 * yaml 库的 toString() 会重排注释对齐、给流式集合加空格，无法做到「没改动的地方一个字符不变」；
 * 所以这里用 parseDocument 拿到每个节点在原文里的位置，只替换被改动的那一段原文。
 * 注释、键顺序、引号风格、空行、缩进因此原样保留。
 *
 * 最后一道保证：写出的文本会重新解析，结果必须深等于「在 JS 对象上做同样修改」，
 * 否则抛 SpecSaveError（遇到锚点、`? ` 复杂键等处理不了的写法时，宁可不写也不写坏）。
 */
export type YamlPath = (string | number)[];
export type SpecPatch =
  | { op?: 'set'; path: YamlPath; value: unknown }
  | { op: 'delete'; path: YamlPath };

export class SpecSaveError extends Error {}

/** 原文里 [start, end) 换成 text */
interface Edit { start: number; end: number; text: string }
/** yaml 的 CST 条目 / 记号（keepSourceTokens），这里只用到这几个字段 */
interface Tok { type: string; offset: number; source?: string }
interface CstItem { start: Tok[]; key?: Tok | null; sep?: Tok[]; value?: Tok }
type Coll = YAMLMap | YAMLSeq;

// ---------- 解析与 JS 对象 ----------

/** 上一次解析结果：这次写出的文本通常就是下一次的输入，免得重复解析 */
let cache: { text: string; doc: Document.Parsed } | null = null;

function load(text: string): Document.Parsed {
  if (cache?.text === text) return cache.doc;
  const doc = parseDocument(text, { keepSourceTokens: true, logLevel: 'error' });
  if (doc.errors.length) throw new SpecSaveError(t('spec.yaml 无法解析，不能写回：{reason}', { reason: doc.errors[0].message.split('\n')[0] }));
  cache = { text, doc };
  return doc;
}

const isPlain = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && [Object.prototype, null].includes(Object.getPrototypeOf(v));
const put = (o: object, k: string | number, v: unknown) => Object.defineProperty(o, k, { value: v, enumerable: true, writable: true, configurable: true });

/** 深拷贝：别名指向的同一对象拆成两份（这样改一处不会连带改另一处）；顺便按写进 YAML 的样子处理 undefined。 */
function clone(v: unknown, seen: Set<unknown> = new Set()): unknown {
  if (v === undefined) return null;
  if (!Array.isArray(v) && !isPlain(v)) return v;
  if (seen.has(v)) throw new SpecSaveError(t('spec.yaml 里有自引用的锚点，不能写回'));
  seen.add(v);
  let out: unknown;
  if (Array.isArray(v)) out = v.map((x) => clone(x, seen));
  else {
    out = {};
    for (const [k, x] of Object.entries(v)) if (x !== undefined) put(out as object, k, clone(x, seen));
  }
  seen.delete(v);
  return out;
}

function same(a: unknown, b: unknown): boolean {
  if (Object.is(a, b) || a === b) return true;
  if (typeof a !== 'object' || typeof b !== 'object' || a === null || b === null || Array.isArray(a) !== Array.isArray(b)) return false;
  const ka = Object.keys(a);
  if (ka.length !== Object.keys(b).length) return false;
  return ka.every((k) => Object.hasOwn(b, k) && same((a as Record<string, unknown>)[k], (b as Record<string, unknown>)[k]));
}

/** 同一个补丁在 JS 对象上的效果（校验用的标准答案） */
function applyData(data: unknown, p: SpecPatch): void {
  let cur = data as Record<string | number, unknown> | undefined;
  for (const k of p.path.slice(0, -1)) cur = cur && typeof cur === 'object' && Object.hasOwn(cur, k) ? (cur[k] as typeof cur) : undefined;
  if (!cur || typeof cur !== 'object') return;
  const last = p.path[p.path.length - 1];
  if (p.op !== 'delete') put(cur, last, clone(p.value));
  else if (Object.hasOwn(cur, last)) {
    if (Array.isArray(cur)) cur.splice(Number(last), 1);
    else delete cur[last];
  }
}

// ---------- 写成文本 ----------

const STRINGIFY = { lineWidth: 0, doubleQuotedMinMultiLineLength: Number.MAX_SAFE_INTEGER };

/** 标量写成单行 YAML；inFlow = 写在 [] / {} 里面（逗号、括号要加引号）。读回来对不上就退回 JSON 引号写法。 */
function scalarText(value: unknown, inFlow: boolean, oldType?: string | null): string {
  const s = new Scalar(value ?? null);
  if (typeof value === 'string') {
    if (value.includes('\n') || oldType?.startsWith('BLOCK')) s.type = 'QUOTE_DOUBLE';
    else if (oldType === 'QUOTE_DOUBLE' || oldType === 'QUOTE_SINGLE' || oldType === 'PLAIN') s.type = oldType;
  }
  const d = new Document(inFlow ? [s] : s);
  if (inFlow) (d.contents as unknown as YAMLSeq).flow = true;
  let out = d.toString(STRINGIFY).replace(/\n$/, '');
  if (inFlow) out = out.slice(1, -1).trim();
  try {
    const back = parseYaml(inFlow ? `[ ${out} ]` : `k: ${out}`, { logLevel: 'error' }) as Record<string | number, unknown>;
    if (!out.includes('\n') && same(back[inFlow ? 0 : 'k'], value ?? null)) return out;
  } catch { /* 走下面的引号写法 */ }
  return JSON.stringify(value ?? null);
}

/** 任意值转成一段可以嵌在任何位置的单行 YAML：标量按需引号，集合用流式写法。 */
function valueText(value: unknown, inFlow: boolean, oldType?: string | null): string {
  if (value === null || typeof value !== 'object') return scalarText(value, inFlow, oldType);
  const data = clone(value);
  const d = new Document(data, { aliasDuplicateObjects: false });
  visit(d, {
    Map(_k, n) { n.flow = true; },
    Seq(_k, n) { n.flow = true; },
    Scalar(_k, n) { if (typeof n.value === 'string' && n.value.includes('\n')) n.type = 'QUOTE_DOUBLE'; },
  });
  const out = d.toString(STRINGIFY).replace(/\n$/, '');
  try {
    if (!out.includes('\n') && same(parseYaml(out, { logLevel: 'error' }), data)) return out;
  } catch { /* 走下面的 JSON 写法 */ }
  return JSON.stringify(data);
}

// ---------- 节点在原文里的位置 ----------

const lineStart = (t: string, i: number) => (i <= 0 ? 0 : t.lastIndexOf('\n', i - 1) + 1);
const column = (t: string, i: number) => i - lineStart(t, i);
/** i 之后下一行的行首；i 已经紧跟在换行后面（块标量带走了换行）时就是 i */
function nextLine(t: string, i: number): number {
  if (i > 0 && t[i - 1] === '\n') return i;
  const n = t.indexOf('\n', i);
  return n < 0 ? t.length : n + 1;
}
const eolOf = (t: string) => (t.includes('\r\n') ? '\r\n' : '\n');
const blankLine = (t: string, from: number, to: number) => /^[ \t\r]*$/.test(t.slice(from, to));

const unsupported = () => new SpecSaveError(t('这处写法太特殊（锚点、复杂键等），没法安全改写，请直接编辑 spec.yaml'));

function rangeOf(n: unknown): [number, number, number] {
  if (isNode(n) && n.range) return n.range as [number, number, number];
  throw unsupported();
}
const isEmptyNode = (n: unknown) => !isNode(n) || (rangeOf(n)[0] === rangeOf(n)[1]);
const isBlockColl = (n: unknown): n is Coll => (isMap(n) || isSeq(n)) && !n.flow && n.items.length > 0 && !!n.srcToken;
const isBlockScalar = (n: unknown): n is Scalar => isScalar(n) && !!n.type?.startsWith('BLOCK');

const keyName = (p: Pair): string => (isScalar(p.key) ? String(p.key.value) : String(p.key));
const findPair = (map: unknown, key: string | number) => (isMap(map) ? (map as YAMLMap).items.find((p) => keyName(p) === String(key)) : undefined);

const TRIVIA = new Set(['space', 'newline', 'comment', 'comma']);
const firstTok = (toks: Tok[] | undefined) => toks?.find((t) => !TRIVIA.has(t.type))?.offset;
/** 指示符（: 或 -）及其后的锚点 / 标签结束的位置 */
function afterTok(toks: Tok[] | undefined, type: string): number | undefined {
  const i = toks?.findIndex((t) => t.type === type) ?? -1;
  if (i < 0) return undefined;
  let end = toks![i].offset + 1;
  for (const t of toks!.slice(i + 1)) if (t.type === 'anchor' || t.type === 'tag') end = t.offset + t.source!.length;
  return end;
}

function pairCst(p: Pair): CstItem {
  const c = p.srcToken as unknown as CstItem | undefined;
  if (!c || c.start.some((t) => t.type === 'explicit-key-ind')) throw unsupported();
  return c;
}
/** 列表每一项对应的 CST 条目（去掉只有注释 / 尾逗号的） */
function seqCst(seq: YAMLSeq): CstItem[] {
  const all = (seq.srcToken as unknown as { items?: CstItem[] } | undefined)?.items ?? [];
  const items = all.filter((c) => (seq.flow ? c.value || c.key || c.sep?.length : c.start.some((t) => t.type === 'seq-item-ind')));
  if (items.length !== seq.items.length) throw unsupported();
  return items;
}

/** 第 i 项从哪开始：映射是键，列表是「-」（流式列表是值本身） */
function itemStart(c: Coll, i: number): number {
  if (isMap(c)) {
    const p = c.items[i] as Pair;
    return firstTok(pairCst(p).start) ?? rangeOf(p.key)[0];
  }
  const cst = seqCst(c)[i];
  const at = firstTok(cst.start) ?? cst.key?.offset ?? firstTok(cst.sep) ?? cst.value?.offset;
  if (at === undefined) throw unsupported();
  return at;
}

/** 节点最后一个有内容的字符之后：不含行尾注释和后面的空行 */
function contentEnd(text: string, n: unknown): number {
  if (isBlockColl(n)) return itemEnd(text, n, n.items.length - 1);
  const [start, end] = rangeOf(n);
  if (!isBlockScalar(n) || /^[|>][0-9-]*\+/.test(text.slice(start, start + 4))) return end; // |+ 的空行是值的一部分
  let e = end;
  while (e > start + 1 && /\s/.test(text[e - 1])) e--;
  return e;
}

/** 第 i 项到哪结束 */
function itemEnd(text: string, c: Coll, i: number): number {
  if (isMap(c)) {
    const p = c.items[i] as Pair;
    if (!isEmptyNode(p.value)) return contentEnd(text, p.value);
    return afterTok(pairCst(p).sep, 'map-value-ind') ?? rangeOf(p.key)[1];
  }
  const n = (c as YAMLSeq).items[i];
  if (!isEmptyNode(n)) return contentEnd(text, n);
  const at = afterTok(seqCst(c as YAMLSeq)[i].start, 'seq-item-ind');
  if (at === undefined) throw unsupported();
  return at;
}

// ---------- 单个补丁 → 原文编辑 ----------

interface Spot {
  parent: unknown;
  /** parent 是哪个键的值（parent 是列表项或根时没有） */
  owner?: Pair;
  /** 路径上有流式集合：新写的标量要按流式规则加引号 */
  inFlow: boolean;
}

function locate(doc: Document.Parsed, path: YamlPath): Spot {
  let parent: unknown = doc.contents;
  let owner: Pair | undefined;
  let inFlow = false;
  for (const k of path.slice(0, -1)) {
    if (isMap(parent)) {
      inFlow ||= !!parent.flow;
      owner = findPair(parent, k);
      parent = owner?.value;
    } else if (isSeq(parent)) {
      inFlow ||= !!parent.flow;
      owner = undefined;
      parent = parent.items[Number(k)];
    } else parent = undefined;
  }
  if ((isMap(parent) || isSeq(parent)) && parent.flow) inFlow = true;
  return { parent, owner, inFlow };
}

/**
 * 把一个已有节点换成 next。pair = 它是哪个键的值；dash = 它是列表项时「-」所在的 CST 条目。
 * 块集合换成别的值时写到冒号后面（key: []），免得缩进残留、下一个键被接到同一行。
 */
function replaceNode(text: string, node: unknown, next: string, pair?: Pair, dash?: CstItem): Edit[] {
  const one = (start: number, end: number, t: string): Edit[] => [{ start, end, text: t }];
  if (isBlockColl(node)) {
    const start = itemStart(node, 0);
    const end = contentEnd(text, node);
    const keep = text[end - 1] === '\n' ? eolOf(text) : '';
    const colon = pair ? afterTok(pairCst(pair).sep, 'map-value-ind') : undefined;
    if (colon === undefined) return one(start, end, next + keep);
    if (/^\s*$/.test(text.slice(colon, start))) return one(colon, end, ` ${next}${keep}`);
    // 冒号和第一项之间有注释：值写在冒号后，原来那几行整行删掉，注释一行不动
    if (!blankLine(text, lineStart(text, start), start)) return one(start, end, next + keep);
    return [...one(colon, colon, ` ${next}`), ...one(lineStart(text, start), nextLine(text, end), '')];
  }
  if (isEmptyNode(node)) {
    const colon = pair ? afterTok(pairCst(pair).sep, 'map-value-ind') : afterTok(dash?.start, 'seq-item-ind');
    if (colon !== undefined) return one(colon, colon, ` ${next}`);
    if (!pair) throw unsupported();
    const end = rangeOf(pair.key)[1];
    return one(end, end, `: ${next}`);
  }
  const [start] = rangeOf(node);
  const end = contentEnd(text, node);
  if (!isBlockScalar(node)) return one(start, end, next);
  const comment = /^[|>][0-9+-]*([ \t]+#[^\r\n]*)?/.exec(text.slice(start))?.[1] ?? '';
  return one(start, end, next + comment + (text[end - 1] === '\n' ? eolOf(text) : ''));
}

/** 这个节点的最后一个叶子 */
function lastLeaf(n: unknown): unknown {
  while (isBlockColl(n)) n = isMap(n) ? (n.items[n.items.length - 1] as Pair).value : n.items[n.items.length - 1];
  return n;
}

/** 末尾没有换行时在后面加行：结尾若是块标量，原值不带换行，要改成 |- 才不会凭空多一个 */
function chompFix(text: string, coll: Coll): Edit[] {
  const n = lastLeaf(coll);
  if (!isBlockScalar(n) || String(n.value).endsWith('\n')) return [];
  const start = rangeOf(n)[0];
  const header = /^[|>][0-9+-]*/.exec(text.slice(start))![0];
  return [{ start, end: start + header.length, text: `${header.replace(/[+-]/g, '')}-` }];
}

/** 在块集合最后一项的下面加一行 */
function appendLine(text: string, coll: Coll, line: string): Edit[] {
  const at = nextLine(text, itemEnd(text, coll, coll.items.length - 1));
  const eol = eolOf(text);
  if (at === text.length && !text.endsWith('\n')) return [{ start: at, end: at, text: eol + line }, ...chompFix(text, coll)];
  return [{ start: at, end: at, text: line + eol }];
}

/** 在流式集合末尾加一项 */
function appendFlow(text: string, coll: Coll, body: string): Edit {
  if (coll.items.length) {
    const end = itemEnd(text, coll, coll.items.length - 1);
    return { start: end, end, text: `, ${body}` };
  }
  const [start, end] = rangeOf(coll);
  if (/^.\s*.$/.test(text.slice(start, end))) return { start, end, text: `${text[start]} ${body} ${text[end - 1]}` };
  return { start: end - 1, end: end - 1, text: `${body} ` };
}

function setEdits(text: string, doc: Document.Parsed, path: YamlPath, value: unknown): Edit[] {
  if (path.length === 0) throw new SpecSaveError(t('不能整体替换文档根'));
  const { parent, owner, inFlow } = locate(doc, path);
  const last = path[path.length - 1];
  const typeOf = (n: unknown) => (isScalar(n) ? n.type : null);
  if (isMap(parent)) {
    const map = parent as YAMLMap;
    const pair = findPair(map, last);
    if (pair) return replaceNode(text, pair.value, valueText(value, inFlow, typeOf(pair.value)), pair);
    const body = `${scalarText(String(last), inFlow)}: ${valueText(value, inFlow)}`;
    if (map.flow) return [appendFlow(text, map, body)];
    if (!map.items.length) throw new SpecSaveError(t('空的块映射无法追加'));
    return appendLine(text, map, ' '.repeat(column(text, itemStart(map, 0))) + body);
  }
  if (isSeq(parent) && typeof last === 'number') {
    const seq = parent as YAMLSeq;
    if (last >= 0 && last < seq.items.length) {
      const item = seq.items[last];
      return replaceNode(text, item, valueText(value, inFlow, typeOf(item)), undefined, seqCst(seq)[last]);
    }
    if (last !== seq.items.length) throw new SpecSaveError(t('列表只能在末尾追加（要写入下标 {index}，现有 {n} 项）', { index: last, n: seq.items.length }));
    // 空的 `key: []` 追加第一项时改成块列表，之后每项各占一行（否则整份列表挤成一行）
    if (seq.flow && !seq.items.length && owner) {
      const above = locate(doc, path.slice(0, -1)).parent;
      const colon = afterTok(pairCst(owner).sep, 'map-value-ind');
      const [start, end] = rangeOf(seq);
      if (isMap(above) && !above.flow && colon !== undefined && /^\s*\[\s*\]$/.test(text.slice(colon, end)) && start >= colon) {
        const indent = ' '.repeat(column(text, itemStart(above, above.items.indexOf(owner as never))) + 2);
        return [{ start: colon, end, text: `${eolOf(text)}${indent}- ${valueText(value, false)}` }];
      }
    }
    if (seq.flow) return [appendFlow(text, seq, valueText(value, true))];
    if (!seq.items.length) throw new SpecSaveError(t('空的块列表无法追加'));
    return appendLine(text, seq, `${' '.repeat(column(text, itemStart(seq, 0)))}- ${valueText(value, inFlow)}`);
  }
  throw new SpecSaveError(t('路径 {path} 的上级不是映射或列表，无法写入', { path: path.join('.') }));
}

/** 删掉流式集合里的第 i 项：连同一个逗号，其余原样 */
function flowDelete(text: string, coll: Coll, i: number): Edit[] {
  const [open, close] = rangeOf(coll);
  if (coll.items.length === 1 && !/[\n#]/.test(text.slice(open, close))) return [{ start: open, end: close, text: isMap(coll) ? '{}' : '[]' }];
  const start = itemStart(coll, i);
  const end = itemEnd(text, coll, i);
  const cst = (coll.srcToken as unknown as { items: CstItem[] }).items;
  const own = isMap(coll) ? pairCst((coll as YAMLMap).items[i] as Pair) : seqCst(coll as YAMLSeq)[i];
  const comma = (c: CstItem | undefined) => c?.start.find((t) => t.type === 'comma')?.offset;
  const after = comma(cst[cst.indexOf(own) + 1]);
  const before = comma(own);
  const cut = (from: number, to: number): Edit => {
    const s = lineStart(text, from);
    const e = nextLine(text, to);
    // 整行只剩空白就连行删掉
    if (blankLine(text, s, from) && /^[ \t]*\r?\n?$/.test(text.slice(to, e))) return { start: s, end: e, text: '' };
    return { start: from, end: to, text: '' };
  };
  const gap = (from: number, to: number) => /^\s*$/.test(text.slice(from, to));
  if (after !== undefined) {
    let tail = after + 1;
    while (text[tail] === ' ' || text[tail] === '\t') tail++;
    if (gap(end, after)) return [cut(start, tail)];
    return [cut(start, end), cut(after, after + 1)];
  }
  // 最后一项：前面的逗号一起删；中间隔着注释就把它留作尾逗号（合法写法），不动上一行
  if (before !== undefined && /^[ \t]*$/.test(text.slice(before + 1, start))) return [cut(before, end)];
  return [cut(start, end)];
}

function deleteEdits(text: string, doc: Document.Parsed, path: YamlPath): Edit[] {
  if (path.length === 0) throw new SpecSaveError(t('不能删除文档根'));
  const { parent, owner } = locate(doc, path);
  const last = path[path.length - 1];
  let i: number;
  if (isMap(parent)) i = (parent as YAMLMap).items.findIndex((p) => keyName(p as Pair) === String(last));
  else if (isSeq(parent) && typeof last === 'number') i = last >= 0 && last < parent.items.length ? last : -1;
  else return [];
  if (i < 0) return [];
  const coll = parent as Coll;
  if (coll.flow) return flowDelete(text, coll, i);
  if (!isBlockColl(coll)) throw unsupported();
  if (coll.items.length === 1) {
    // 唯一一项：整个集合写成空的，不能留下没有值的键
    let dash: CstItem | undefined;
    if (!owner && path.length > 1) {
      const above = locate(doc, path.slice(0, -1)).parent;
      if (isSeq(above)) dash = seqCst(above)[Number(path[path.length - 2])];
    }
    return replaceNode(text, coll, isMap(coll) ? '{}' : '[]', owner, dash);
  }
  const start = itemStart(coll, i);
  const from = lineStart(text, start);
  let to = nextLine(text, itemEnd(text, coll, i));
  // 上一项以块标量结尾时，被删项下面缩进更深的注释会被并进那段文字，跟着被删项一起删
  const prev = i > 0 ? (isMap(coll) ? (coll.items[i - 1] as Pair).value : coll.items[i - 1]) : null;
  if (isBlockScalar(lastLeaf(prev))) {
    for (let at = to; at < text.length; at = nextLine(text, at + 1)) {
      const line = /^([ \t]*)(#|\r?\n)/.exec(text.slice(at));
      if (!line) break;
      if (line[2] !== '#') continue;
      if (line[1].length <= column(text, start)) break;
      to = nextLine(text, at + 1);
    }
  }
  if (blankLine(text, from, start)) return [{ start: from, end: to, text: '' }];
  // 这一项写在「- 」后面（列表项的首键 / 嵌套列表首项）：把「- 」挪给下一项
  if (i !== 0) throw unsupported();
  const next = itemStart(coll, 1);
  if (column(text, next) !== column(text, start) || !blankLine(text, lineStart(text, next), next)) throw unsupported();
  // 中间隔着注释行：「-」留在原处单独一行，注释不挪动（挪了可能被并进上一项的块标量）
  if (lineStart(text, next) > to) {
    const eol = text[to - 1] === '\n' ? eolOf(text).length : 0;
    return [{ start: from + text.slice(from, start).trimEnd().length, end: to - eol, text: '' }];
  }
  return [{ start: from, end: to, text: '' }, { start: lineStart(text, next), end: next, text: text.slice(from, start) }];
}

/** 从后往前替换；有重叠返回 null */
function applyEdits(text: string, edits: Edit[]): string | null {
  const sorted = [...edits].sort((a, b) => b.start - a.start || b.end - a.end);
  let out = text;
  let limit = text.length + 1;
  for (const e of sorted) {
    if (e.end > limit || (e.end === limit && e.start === e.end)) return null;
    out = out.slice(0, e.start) + e.text + out.slice(e.end);
    limit = e.start;
  }
  return out;
}

/** 这个删除能和别的补丁一起做：只去掉整行（不删空、不挪「- 」），且后面的补丁不受下标移位影响 */
function loneDelete(text: string, doc: Document.Parsed, patch: SpecPatch[], n: number): boolean {
  const { path } = patch[n];
  const { parent } = locate(doc, path);
  const depth = path.length - 1;
  const last = path[depth];
  if (!isBlockColl(parent)) return false;
  const i = isMap(parent) ? (parent as YAMLMap).items.findIndex((p) => keyName(p as Pair) === String(last)) : Number(last);
  if (!(i >= 0 && i < parent.items.length)) return false;
  const under = (p: SpecPatch) => p.path.length > depth && path.slice(0, depth).every((k, d) => String(k) === String(p.path[d]));
  if (patch.slice(n + 1).some((p) => under(p) && (isSeq(parent) ? Number(p.path[depth]) >= i : String(p.path[depth]) === String(last)))) return false;
  const siblings = patch.filter((p) => p.op === 'delete' && p.path.length === path.length && under(p)).length;
  if (siblings >= parent.items.length) return false;
  // 块标量后面的注释归属取决于前一项当时长什么样：同一集合里还有别的改动时逐个做
  if (patch.some((p, m) => m !== n && under(p)) && parent.items.some((_, k) => isBlockScalar(lastLeaf(isMap(parent) ? (parent.items[k] as Pair).value : parent.items[k])))) return false;
  const start = itemStart(parent, i);
  return blankLine(text, lineStart(text, start), start);
}

/** 互不影响的补丁（改已有值、整行删除）：解析一次，从后往前一起替换。拿不准返回 null，由调用方逐个应用。 */
function batch(source: string, doc: Document.Parsed, patch: SpecPatch[]): string | null {
  if (patch.length < 2) return null;
  const edits: Edit[] = [];
  const paths = new Set<string>();
  for (const [n, p] of patch.entries()) {
    if (p.op === 'delete') {
      if (!loneDelete(source, doc, patch, n)) return null;
      edits.push(...deleteEdits(source, doc, p.path));
    } else {
      const { parent } = locate(doc, p.path);
      const last = p.path[p.path.length - 1];
      if (!(isMap(parent) ? findPair(parent, last) : isSeq(parent) && typeof last === 'number' && last >= 0 && last < parent.items.length)) return null;
      edits.push(...setEdits(source, doc, p.path, p.value));
    }
    paths.add(JSON.stringify(p.path.map(String)));
  }
  if (paths.size !== patch.length) return null;
  if (patch.some((p) => p.path.some((_, n) => n > 0 && paths.has(JSON.stringify(p.path.slice(0, n).map(String)))))) return null;
  return applyEdits(source, edits);
}

function rewrite(source: string, patch: SpecPatch[]): { text: string; data: unknown } {
  const doc = load(source);
  const expected = clone(doc.toJS());
  let text = batch(source, doc, patch);
  if (text === null) {
    text = source;
    for (const p of patch) {
      const d = load(text);
      const edits = p.op === 'delete' ? deleteEdits(text, d, p.path) : setEdits(text, d, p.path, p.value);
      const next = applyEdits(text, edits);
      if (next === null) throw unsupported();
      text = next;
    }
  }
  for (const p of patch) applyData(expected, p);
  const data = load(text).toJS() as unknown;
  if (!same(data, expected)) throw unsupported();
  return { text, data };
}

/** 依次应用补丁，返回新文本和它解析出的对象。补丁为空时原样返回（与输入逐字符一致），不解析。 */
export function saveSpecWithData(source: string, patch: SpecPatch[]): { text: string; data?: unknown } {
  if (!patch.length) return { text: source };
  try {
    return rewrite(source, patch);
  } catch (e) {
    if (e instanceof SpecSaveError) throw e;
    throw new SpecSaveError(t('没法安全写回：{reason}', { reason: (e as Error).message.split('\n')[0] }));
  }
}

export function saveSpec(source: string, patch: SpecPatch[]): string {
  return saveSpecWithData(source, patch).text;
}
