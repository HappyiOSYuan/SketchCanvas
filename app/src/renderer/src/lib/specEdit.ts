import type { SpecPatch, YamlPath } from '../../../main/saveSpec';
import type { ApiRef, Link, Screen, Spec } from '../../../shared/api';

const isObj = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v);
const arr = <T>(v: unknown): T[] => (Array.isArray(v) ? (v as T[]) : []);

/** 不论改哪一层，都先保证上级存在：缺的层级合并成一次写入，免得 saveSpec 因「上级不是映射」报错。 */
export function setPath(spec: unknown, path: YamlPath, value: unknown): SpecPatch[] {
  let cur: unknown = spec;
  let i = 0;
  for (; i < path.length - 1; i++) {
    const next = (cur as Record<string | number, unknown> | undefined)?.[path[i]];
    if (next !== null && typeof next === 'object') cur = next;
    else break;
  }
  if (i === path.length - 1) return [{ path, value }];
  let wrapped = value;
  for (let j = path.length - 1; j > i; j--) wrapped = { [String(path[j])]: wrapped };
  return [{ path: path.slice(0, i + 1), value: wrapped }];
}

export function hasPath(spec: unknown, path: YamlPath): boolean {
  let cur: unknown = spec;
  for (const k of path) {
    if (cur === null || typeof cur !== 'object' || !(k in (cur as object))) return false;
    cur = (cur as Record<string | number, unknown>)[k];
  }
  return true;
}

export function delPath(spec: unknown, path: YamlPath): SpecPatch[] {
  return hasPath(spec, path) ? [{ op: 'delete', path }] : [];
}

/** 列表末尾追加一项。顶层列表（screens / links）缺失时先建空列表，之后每项各占一行；嵌套列表缺失时整段新建。 */
export function appendTo(spec: unknown, listPath: YamlPath, item: unknown): SpecPatch[] {
  let cur: unknown = spec;
  for (const k of listPath) cur = cur !== null && typeof cur === 'object' ? (cur as Record<string | number, unknown>)[k] : undefined;
  if (Array.isArray(cur)) return [{ path: [...listPath, cur.length], value: item }];
  if (listPath.length === 1) return [{ path: listPath, value: [] }, { path: [...listPath, 0], value: item }];
  return setPath(spec, listPath, [item]);
}

/** 按下标删除若干项；全删光时写回 []，免得留下没有值的键。 */
export function removeIndices(spec: unknown, listPath: YamlPath, indices: number[]): SpecPatch[] {
  let cur: unknown = spec;
  for (const k of listPath) cur = cur !== null && typeof cur === 'object' ? (cur as Record<string | number, unknown>)[k] : undefined;
  if (!Array.isArray(cur)) return [];
  const del = [...new Set(indices)].filter((i) => i >= 0 && i < cur.length).sort((a, b) => b - a);
  if (!del.length) return [];
  if (del.length >= cur.length) return [{ path: listPath, value: [] }];
  return del.map((i) => ({ op: 'delete' as const, path: [...listPath, i] }));
}

export const screenIndex = (spec: Spec, id: string) => arr<Screen>(spec.screens).findIndex((s) => isObj(s) && s.id === id);

export function uniqueId(existing: Iterable<string>, base = 'Page'): string {
  const used = new Set(existing);
  for (let n = 1; ; n++) if (!used.has(`${base}${n}`)) return `${base}${n}`;
}

export const ID_RE = /^[A-Za-z][A-Za-z0-9_]*$/;

export function addScreenPatches(spec: Spec, screen: Screen): SpecPatch[] {
  return appendTo(spec, ['screens'], screen);
}

/** 页面改 id：同步 links 的 from / to、entries.to、flows.screens、interrupts 的 then.to、open.blocks。 */
export function renameScreenPatches(spec: Spec, oldId: string, newId: string, draft?: { from: string; to: string }): SpecPatch[] {
  const out: SpecPatch[] = [];
  const si = screenIndex(spec, oldId);
  if (si < 0) return out;
  out.push({ path: ['screens', si, 'id'], value: newId });
  if (draft && spec.screens[si].draft === draft.from) out.push({ path: ['screens', si, 'draft'], value: draft.to });
  arr<Link>(spec.links).forEach((l, i) => {
    if (!isObj(l)) return;
    if (l.from === oldId) out.push({ path: ['links', i, 'from'], value: newId });
    if (l.to === oldId) out.push({ path: ['links', i, 'to'], value: newId });
  });
  arr<{ to?: string }>(spec.module?.entries).forEach((e, i) => {
    if (isObj(e) && e.to === oldId) out.push({ path: ['module', 'entries', i, 'to'], value: newId });
  });
  arr<{ screens?: string[]; interrupts?: { then?: { to?: string } }[] }>(spec.flows).forEach((f, fi) => {
    if (!isObj(f)) return;
    if (Array.isArray(f.screens) && f.screens.includes(oldId)) out.push({ path: ['flows', fi, 'screens'], value: f.screens.map((x) => (x === oldId ? newId : x)) });
    arr<{ then?: { to?: string } }>(f.interrupts).forEach((it, ii) => {
      if (isObj(it) && isObj(it.then) && it.then.to === oldId) out.push({ path: ['flows', fi, 'interrupts', ii, 'then', 'to'], value: newId });
    });
  });
  arr<Screen>(spec.screens).forEach((s, i) => {
    arr<{ blocks?: string[] | string }>(s?.open).forEach((o, oi) => {
      if (!isObj(o)) return;
      if (o.blocks === oldId) out.push({ path: ['screens', i, 'open', oi, 'blocks'], value: newId });
      else if (Array.isArray(o.blocks) && o.blocks.includes(oldId)) out.push({ path: ['screens', i, 'open', oi, 'blocks'], value: o.blocks.map((x) => (x === oldId ? newId : x)) });
    });
  });
  return out;
}

export interface RemoveInfo { links: number; entries: number }

export function removeScreenInfo(spec: Spec, id: string): RemoveInfo {
  return {
    links: arr<Link>(spec.links).filter((l) => isObj(l) && (l.from === id || l.to === id)).length,
    entries: arr<{ to?: string }>(spec.module?.entries).filter((e) => isObj(e) && e.to === id).length,
  };
}

/** 删页面：连同它出入的连线、指向它的入口、flows 里的成员关系一起删。草稿图文件不动。 */
export function removeScreenPatches(spec: Spec, id: string): SpecPatch[] {
  const si = screenIndex(spec, id);
  if (si < 0) return [];
  const out: SpecPatch[] = [];
  const linkIdx = arr<Link>(spec.links).flatMap((l, i) => (isObj(l) && (l.from === id || l.to === id) ? [i] : []));
  out.push(...removeIndices(spec, ['links'], linkIdx));
  const entryIdx = arr<{ to?: string }>(spec.module?.entries).flatMap((e, i) => (isObj(e) && e.to === id ? [i] : []));
  out.push(...removeIndices(spec, ['module', 'entries'], entryIdx));
  arr<{ screens?: string[] }>(spec.flows).forEach((f, fi) => {
    if (isObj(f) && Array.isArray(f.screens) && f.screens.includes(id)) out.push({ path: ['flows', fi, 'screens'], value: f.screens.filter((x) => x !== id) });
  });
  out.push(...removeIndices(spec, ['screens'], [si]));
  return out;
}

const LINK_KEYS = ['from', 'trigger', 'when', 'action', 'present_style', 'to', 'pass', 'returns', 'message', 'deviation'] as const;
const NO_TARGET = new Set(['stay', 'pop', 'dismiss']);

/** 连线写回 YAML 前的整理：按格式文档的键顺序，去掉空值；无目标动作不写 to，非 present 不写 present_style。 */
export function cleanLink(l: Link): Link {
  const out: Record<string, unknown> = {};
  for (const k of LINK_KEYS) {
    let v = (l as unknown as Record<string, unknown>)[k];
    // 不 trim：逐字输入时写回的文本要和输入框里的一致，否则输入不了末尾的空格
    if (v === undefined || v === null || (typeof v === 'string' && v.trim() === '')) continue;
    if (isObj(v)) {
      const entries = Object.entries(v).filter(([kk, vv]) => kk.trim() !== '' && vv !== undefined && vv !== null && String(vv).trim() !== '');
      if (!entries.length) continue;
      v = Object.fromEntries(entries);
    }
    out[k] = v;
  }
  if (NO_TARGET.has(String(out.action))) delete out.to;
  if (out.action !== 'present') delete out.present_style;
  if (out.action === 'present' && !out.present_style) out.present_style = 'full_screen';
  return out as unknown as Link;
}

export function addLinkPatches(spec: Spec, link: Link): SpecPatch[] {
  return appendTo(spec, ['links'], cleanLink(link));
}
export function replaceLinkPatches(index: number, link: Link): SpecPatch[] {
  return [{ path: ['links', index], value: cleanLink(link) }];
}
export function removeLinkPatches(spec: Spec, index: number): SpecPatch[] {
  return removeIndices(spec, ['links'], [index]);
}

/** 改某页的字段（子路径相对该页）。 */
export function screenSet(spec: Spec, id: string, sub: YamlPath, value: unknown): SpecPatch[] {
  const i = screenIndex(spec, id);
  return i < 0 ? [] : setPath(spec, ['screens', i, ...sub], value);
}
export function screenDel(spec: Spec, id: string, sub: YamlPath): SpecPatch[] {
  const i = screenIndex(spec, id);
  return i < 0 ? [] : delPath(spec, ['screens', i, ...sub]);
}

/** 给某页追加附图（包内相对路径，drafts/ 下）。 */
export function addAttachmentPatches(spec: Spec, id: string, rel: string): SpecPatch[] {
  const i = screenIndex(spec, id);
  return i < 0 ? [] : appendTo(spec, ['screens', i, 'attachments'], rel);
}
/** 去掉某页的第 ai 张附图（只改 spec，不删文件）；删光时连 attachments 键一起删。 */
export function removeAttachmentPatches(spec: Spec, id: string, ai: number): SpecPatch[] {
  const i = screenIndex(spec, id);
  if (i < 0) return [];
  const cur = spec.screens[i].attachments;
  if (!Array.isArray(cur) || ai < 0 || ai >= cur.length) return [];
  return cur.length <= 1 ? [{ op: 'delete', path: ['screens', i, 'attachments'] }] : removeIndices(spec, ['screens', i, 'attachments'], [ai]);
}
/** 追加总览图（module.overviews）。 */
export function addOverviewPatches(spec: Spec, rel: string): SpecPatch[] {
  return appendTo(spec, ['module', 'overviews'], rel);
}

/** 加接口：apis 缺失或写成 none 时重建成列表；ref 文档没编号就不写。 */
export function addApiPatches(spec: Spec, id: string, api: { ref?: string; endpoint: string }): SpecPatch[] {
  const i = screenIndex(spec, id);
  if (i < 0) return [];
  const item: Record<string, unknown> = {};
  if (api.ref) item.ref = api.ref;
  item.endpoint = api.endpoint;
  const cur = spec.screens[i].apis;
  if (Array.isArray(cur) && cur.length) return [{ path: ['screens', i, 'apis', cur.length], value: item }];
  return setPath(spec, ['screens', i, 'apis'], [item]);
}

/** 去掉第 ai 个接口；删光时连 apis 键一起删，让 S02 继续提醒。 */
export function removeApiPatches(spec: Spec, id: string, ai: number): SpecPatch[] {
  const i = screenIndex(spec, id);
  if (i < 0) return [];
  const cur = spec.screens[i].apis;
  if (!Array.isArray(cur)) return [];
  return cur.length <= 1 ? [{ op: 'delete', path: ['screens', i, 'apis'] }] : removeIndices(spec, ['screens', i, 'apis'], [ai]);
}

export function apiSet(spec: Spec, id: string, ai: number, key: string, value: unknown): SpecPatch[] {
  return screenSet(spec, id, ['apis', ai, key], value);
}

export type ApiItem = ApiRef;

/** 声明 / 取消分支字段。values 为空数组 = 取文档里列出的（写成字符串）。 */
export function branchesValue(list: (string | { field: string; values: string[] })[]): unknown {
  return list.length ? list : undefined;
}

/** 「确认默认」：去掉「默认：」前缀，其余原样保留。 */
export function confirmDefaultText(v: string): string {
  return v.replace(/^默认[:：]\s*/, '');
}
export const isDefaultText = (v: unknown): boolean => typeof v === 'string' && /^默认[:：]/.test(v);

/** 一个页面里所有还带「默认：」前缀的状态项（states.loading / empty / error）。 */
export function unconfirmedStates(s: Screen | undefined): ('loading' | 'empty' | 'error')[] {
  const st = s?.states ?? {};
  return (['loading', 'empty', 'error'] as const).filter((k) => isDefaultText(st[k]));
}

export function confirmAllPatches(spec: Spec, id: string): SpecPatch[] {
  const i = screenIndex(spec, id);
  if (i < 0) return [];
  return unconfirmedStates(spec.screens[i]).map((k) => ({ path: ['screens', i, 'states', k], value: confirmDefaultText(String(spec.screens[i].states![k])) }));
}
