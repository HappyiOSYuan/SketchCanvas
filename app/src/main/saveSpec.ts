import { Document, Scalar, isMap, isNode, isScalar, isSeq, parseDocument, visit } from 'yaml';
import type { Pair, YAMLMap, YAMLSeq } from 'yaml';

/**
 * spec.yaml 往返写回。
 *
 * yaml 库的 toString() 会重排注释对齐、给流式集合加空格，无法做到「没改动的地方一个字符不变」；
 * 所以这里用 parseDocument 拿到每个节点在原文里的位置（range），只替换被改动的那一段原文。
 * 注释、键顺序、引号风格、空行、缩进因此原样保留。
 */
export type YamlPath = (string | number)[];
export type SpecPatch =
  | { op?: 'set'; path: YamlPath; value: unknown }
  | { op: 'delete'; path: YamlPath };

export class SpecSaveError extends Error {}

function parse(text: string) {
  const doc = parseDocument(text);
  if (doc.errors.length) throw new SpecSaveError(`spec.yaml 无法解析，不能写回：${doc.errors[0].message.split('\n')[0]}`);
  return doc;
}

const lineStart = (t: string, i: number) => t.lastIndexOf('\n', i - 1) + 1;
const lineEnd = (t: string, i: number) => { const n = t.indexOf('\n', i); return n < 0 ? t.length : n; };
/** 末项范围可能含末尾换行（块映射以块列表结尾时）：追加位置要落在这一项自己的最后一行，不能跑到下一行去 */
const appendAt = (t: string, end: number) => lineEnd(t, t[end - 1] === '\n' ? end - 1 : end);
const indentOf = (t: string, i: number) => { const s = lineStart(t, i); return /^[ \t]*/.exec(t.slice(s))![0]; };

function isScalarValue(v: unknown): boolean {
  return v === null || ['string', 'number', 'boolean'].includes(typeof v);
}

function scalarText(value: unknown, oldType?: string | null): string {
  const s = new Scalar(value);
  if (typeof value === 'string') {
    const multi = value.includes('\n');
    if (multi || (oldType && oldType.startsWith('BLOCK'))) s.type = 'QUOTE_DOUBLE';
    else if (oldType === 'QUOTE_DOUBLE' || oldType === 'QUOTE_SINGLE' || oldType === 'PLAIN') s.type = oldType;
  }
  return new Document(s).toString({ lineWidth: 0, doubleQuotedMinMultiLineLength: Number.MAX_SAFE_INTEGER }).replace(/\n$/, '');
}

/** 任意值转成一段可以嵌在任何位置的 YAML：标量按需引号，集合用流式写法。 */
function valueText(value: unknown, oldType?: string | null): string {
  if (isScalarValue(value)) return scalarText(value, oldType);
  const d = new Document(value);
  visit(d, {
    Map(_k, n) { n.flow = true; },
    Seq(_k, n) { n.flow = true; },
    Scalar(_k, n) { if (typeof n.value === 'string' && n.value.includes('\n')) n.type = 'QUOTE_DOUBLE'; },
  });
  return d.toString({ lineWidth: 0, doubleQuotedMinMultiLineLength: Number.MAX_SAFE_INTEGER }).replace(/\n$/, '');
}

const keyText = (k: string | number) => scalarText(String(k));

function rangeOf(n: unknown): [number, number, number] | undefined {
  return isNode(n) && n.range ? (n.range as [number, number, number]) : undefined;
}

function keyName(p: Pair): string {
  return isScalar(p.key) ? String(p.key.value) : String(p.key);
}

function applySet(text: string, path: YamlPath, value: unknown): string {
  const doc = parse(text);
  if (path.length === 0) throw new SpecSaveError('不能整体替换文档根');
  const existing = doc.getIn(path, true);
  const er = rangeOf(existing);
  if (er) {
    // 整个块列表 / 块映射被换成别的值（常见：删光变 []）：从冒号后重写，免得缩进残留、下一个键被接到同一行
    if ((isSeq(existing) || isMap(existing)) && !existing.flow && path.length >= 1) {
      const owner = path.length === 1 ? doc.contents : doc.getIn(path.slice(0, -1), true);
      const pair = isMap(owner) ? (owner as YAMLMap).items.find((p) => keyName(p) === String(path[path.length - 1])) : undefined;
      if (pair && !(owner as YAMLMap).flow) {
        const colon = text.indexOf(':', rangeOf(pair.key)![1]);
        const nl = text[er[1] - 1] === '\n' ? '\n' : '';
        return text.slice(0, colon + 1) + ' ' + valueText(value) + nl + text.slice(er[1]);
      }
    }
    const oldType = isScalar(existing) ? existing.type : null;
    // 块标量、以块列表 / 块映射结尾的块映射，范围都可能含末尾换行，替换后要补回，免得下一行被接到同一行
    const blockEnd = (oldType && oldType.startsWith('BLOCK')) || ((isMap(existing) || isSeq(existing)) && !existing.flow);
    const keepNl = blockEnd && text[er[1] - 1] === '\n' ? '\n' : '';
    return text.slice(0, er[0]) + valueText(value, oldType) + keepNl + text.slice(er[1]);
  }

  const parent = path.length === 1 ? doc.contents : doc.getIn(path.slice(0, -1), true);
  const last = path[path.length - 1];
  if (isMap(parent)) {
    const pair = (parent as YAMLMap).items.find((p) => keyName(p) === String(last));
    if (pair) {
      // 键在、值为空（key:）：写在冒号后面
      const kr = rangeOf(pair.key)!;
      const colon = text.indexOf(':', kr[1]);
      return text.slice(0, colon + 1) + ' ' + valueText(value) + text.slice(colon + 1);
    }
    return insertIntoMap(text, parent as YAMLMap, String(last), value);
  }
  if (isSeq(parent) && typeof last === 'number') {
    const seq = parent as YAMLSeq;
    // 空的 `key: []` 追加第一项时改成块列表，之后每项各占一行（否则整份列表挤成一行）
    if (seq.flow && seq.items.length === 0 && last === 0 && path.length >= 2) {
      const owner = path.length === 2 ? doc.contents : doc.getIn(path.slice(0, -2), true);
      const pair = isMap(owner) ? (owner as YAMLMap).items.find((p) => keyName(p) === String(path[path.length - 2])) : undefined;
      const sr = rangeOf(seq);
      if (pair && sr && !(owner as YAMLMap).flow) {
        const kr = rangeOf(pair.key)!;
        const colon = text.indexOf(':', kr[1]);
        const indent = indentOf(text, kr[0]) + '  ';
        return text.slice(0, colon + 1) + `\n${indent}- ${valueText(value)}` + text.slice(sr[1]);
      }
    }
    return insertIntoSeq(text, seq, last, value);
  }
  throw new SpecSaveError(`路径 ${path.join('.')} 的上级不是映射或列表，无法写入`);
}

function insertIntoMap(text: string, map: YAMLMap, key: string, value: unknown): string {
  const body = `${keyText(key)}: ${valueText(value)}`;
  if (map.flow) {
    const lastItem = map.items[map.items.length - 1];
    if (!lastItem) { const r = rangeOf(map)!; return text.slice(0, r[0]) + `{ ${body} }` + text.slice(r[1]); }
    const end = itemEnd(lastItem);
    return text.slice(0, end) + `, ${body}` + text.slice(end);
  }
  const lastItem = map.items[map.items.length - 1];
  if (!lastItem) throw new SpecSaveError('空的块映射无法追加');
  const indent = indentOf(text, rangeOf(lastItem.key)![0]);
  const at = appendAt(text, itemEnd(lastItem));
  return text.slice(0, at) + `\n${indent}${body}` + text.slice(at);
}

function itemEnd(it: Pair | unknown): number {
  if (it && typeof it === 'object' && 'key' in (it as Pair)) {
    const p = it as Pair;
    return rangeOf(p.value)?.[1] ?? rangeOf(p.key)![1];
  }
  return rangeOf(it)![1];
}

function insertIntoSeq(text: string, seq: YAMLSeq, index: number, value: unknown): string {
  if (index !== seq.items.length) throw new SpecSaveError(`列表只能在末尾追加（要写入下标 ${index}，现有 ${seq.items.length} 项）`);
  const lastItem = seq.items[seq.items.length - 1];
  if (seq.flow) {
    if (!lastItem) { const r = rangeOf(seq)!; return text.slice(0, r[0]) + `[ ${valueText(value)} ]` + text.slice(r[1]); }
    const end = itemEnd(lastItem);
    return text.slice(0, end) + `, ${valueText(value)}` + text.slice(end);
  }
  if (!lastItem) throw new SpecSaveError('空的块列表无法追加');
  const indent = indentOf(text, rangeOf(lastItem)![0]);
  const at = appendAt(text, itemEnd(lastItem));
  return text.slice(0, at) + `\n${indent}- ${valueText(value)}` + text.slice(at);
}

function applyDelete(text: string, path: YamlPath): string {
  const doc = parse(text);
  if (path.length === 0) throw new SpecSaveError('不能删除文档根');
  const parent = path.length === 1 ? doc.contents : doc.getIn(path.slice(0, -1), true);
  const last = path[path.length - 1];
  const wholeLines = (from: number, to: number) => {
    const s = lineStart(text, from);
    const e = lineEnd(text, to);
    return text.slice(0, s) + text.slice(Math.min(e + 1, text.length));
  };
  if (isMap(parent)) {
    const map = parent as YAMLMap;
    const pair = map.items.find((p) => keyName(p) === String(last));
    if (!pair) return text;
    if (!map.flow) return wholeLines(rangeOf(pair.key)![0], itemEnd(pair));
    const rebuilt = { ...(map.toJS(doc) as Record<string, unknown>) };
    delete rebuilt[String(last)];
    const r = rangeOf(map)!;
    return text.slice(0, r[0]) + valueText(rebuilt) + text.slice(r[1]);
  }
  if (isSeq(parent) && typeof last === 'number') {
    const seq = parent as YAMLSeq;
    const item = seq.items[last];
    if (item === undefined) return text;
    if (!seq.flow) return wholeLines(rangeOf(item)![0], itemEnd(item));
    const rebuilt = (seq.toJS(doc) as unknown[]).filter((_, i) => i !== last);
    const r = rangeOf(seq)!;
    return text.slice(0, r[0]) + valueText(rebuilt) + text.slice(r[1]);
  }
  return text;
}

/** 依次应用补丁，返回新文本。补丁为空时原样返回（与输入逐字符一致）。 */
export function saveSpec(source: string, patch: SpecPatch[]): string {
  let text = source;
  for (const p of patch) {
    text = p.op === 'delete' ? applyDelete(text, p.path) : applySet(text, p.path, (p as { value: unknown }).value);
  }
  return text;
}
