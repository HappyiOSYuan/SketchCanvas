import type { SpecPatch, YamlPath } from '../../../main/saveSpec';
import { newScreen } from '../../../../../spec-core/src/defaults';
import type { Link, Screen, Spec } from '../../../shared/api';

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

/** 展示页 = 声明了 variant_of（包括还没选主页面的空串）的页面 */
export const isVariant = (s: Screen | undefined): boolean => !!s && typeof s.variant_of === 'string';
/** 主页面 id 的所有展示页 id（按 screens 顺序） */
export function variantIdsOf(spec: Spec, main: string): string[] {
  return arr<Screen>(spec.screens).filter((s) => isObj(s) && s.variant_of === main && typeof s.id === 'string').map((s) => s.id);
}
/** 展示页的画布名：<主页面>V2、V3…，不与 taken 重复；主页面名不合法返回 ''。 */
export function variantIdFor(main: string, taken: Iterable<string> = []): string {
  if (!ID_RE.test(main)) return '';
  const used = new Set(taken);
  for (let n = 2; ; n++) if (!used.has(`${main}V${n}`)) return `${main}V${n}`;
}
/** 设为 main 的另一种展示：写 variant_of（main 为 '' = 只切到展示模式、还没选主页面）；同时去掉 existing（两者互斥）。 */
export function setVariantPatches(spec: Spec, id: string, main: string): SpecPatch[] {
  return [...screenDel(spec, id, ['existing']), ...screenSet(spec, id, ['variant_of'], main)];
}
/** 切回普通页：只删 variant_of / when 两个字段（其余字段原样保留）。 */
export function clearVariantPatches(spec: Spec, id: string): SpecPatch[] {
  return [...screenDel(spec, id, ['variant_of']), ...screenDel(spec, id, ['when'])];
}

/** 占位页面名（Page1、Page2…）。 */
export const isPlaceholderId = (id: string): boolean => /^Page\d+$/.test(id);

/** 由已有页面的类名推画布页面名：去开头一个 GF（去后仍以字母开头才去），去结尾 ViewController / Controller / VC（取最长匹配）；
 *  结果为空或不合法返回 ''；与 taken 里的 id 冲突时加 2、3… 后缀。 */
export function pageIdFromClass(cls: string, taken: Iterable<string> = []): string {
  let n = cls.trim();
  if (/^GF/.test(n) && /^[A-Za-z]/.test(n.slice(2))) n = n.slice(2);
  for (const suf of ['ViewController', 'Controller', 'VC']) {
    if (n.endsWith(suf)) { n = n.slice(0, -suf.length); break; }
  }
  if (!n || !ID_RE.test(n)) return '';
  const used = new Set(taken);
  if (!used.has(n)) return n;
  for (let i = 2; ; i++) if (!used.has(`${n}${i}`)) return `${n}${i}`;
}

export function addScreenPatches(spec: Spec, screen: Screen): SpecPatch[] {
  return appendTo(spec, ['screens'], screen);
}

/** 手动新建的空白页：不写 title、不写 draft（缺草稿图，设计门会报 1 个错，直到补图或声明 draft: none）。 */
export function blankScreen(id: string): Screen {
  const s = newScreen({ id, kind: 'swiftui' });
  delete (s as { title?: string }).title;
  delete (s as { draft?: string }).draft;
  return s;
}

/** 页面改 id：同步 links 的 from / to、entries.to、variant_of、open.blocks、flows 的 screens / state.show_on / interrupts.then.to、说明条目的 screens / lands。 */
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
  arr<unknown>(spec.module?.notes).forEach((n, ni) => {
    if (!isObj(n)) return;
    if (Array.isArray(n.screens) && n.screens.includes(oldId)) out.push({ path: ['module', 'notes', ni, 'screens'], value: n.screens.map((x) => (x === oldId ? newId : x)) });
    arr(n.lands).forEach((l, li) => {
      if (isObj(l) && l.screen === oldId) out.push({ path: ['module', 'notes', ni, 'lands', li, 'screen'], value: newId });
    });
  });
  arr<{ screens?: string[]; state?: { show_on?: string }[]; interrupts?: { then?: { to?: string } }[] }>(spec.flows).forEach((f, fi) => {
    if (!isObj(f)) return;
    if (Array.isArray(f.screens) && f.screens.includes(oldId)) out.push({ path: ['flows', fi, 'screens'], value: f.screens.map((x) => (x === oldId ? newId : x)) });
    arr<{ show_on?: string }>(f.state).forEach((st, k) => {
      if (isObj(st) && st.show_on === oldId) out.push({ path: ['flows', fi, 'state', k, 'show_on'], value: newId });
    });
    arr<{ then?: { to?: string } }>(f.interrupts).forEach((it, ii) => {
      if (isObj(it) && isObj(it.then) && it.then.to === oldId) out.push({ path: ['flows', fi, 'interrupts', ii, 'then', 'to'], value: newId });
    });
  });
  arr<Screen>(spec.screens).forEach((s, i) => {
    if (isObj(s) && s.variant_of === oldId) out.push({ path: ['screens', i, 'variant_of'], value: newId });
    arr<{ blocks?: string[] | string }>(s?.open).forEach((o, oi) => {
      if (!isObj(o)) return;
      if (o.blocks === oldId) out.push({ path: ['screens', i, 'open', oi, 'blocks'], value: newId });
      else if (Array.isArray(o.blocks) && o.blocks.includes(oldId)) out.push({ path: ['screens', i, 'open', oi, 'blocks'], value: o.blocks.map((x) => (x === oldId ? newId : x)) });
    });
  });
  return out;
}

export interface RemoveInfo { links: number; entries: number; /** 一起删的展示页数 */ variants: number }

/** 删主页面时一起删的页面：自己 + 它的展示页 */
export const removalGroup = (spec: Spec, id: string): string[] => [id, ...variantIdsOf(spec, id)];

export function removeScreenInfo(spec: Spec, id: string): RemoveInfo {
  const ids = new Set(removalGroup(spec, id));
  return {
    links: arr<Link>(spec.links).filter((l) => isObj(l) && (ids.has(l.from) || (typeof l.to === 'string' && ids.has(l.to)))).length,
    entries: arr<{ to?: string }>(spec.module?.entries).filter((e) => isObj(e) && typeof e.to === 'string' && ids.has(e.to)).length,
    variants: ids.size - 1,
  };
}

/**
 * 删页面：连同它出入的连线、指向它的入口、flows 里的成员关系和 show_on、说明条目的归属、别页 open.blocks 里的它一起删；
 * 主页面的展示页一并删。草稿图文件不动。interrupts 的 then.to 保留：S01 会报错，让用户决定改到哪。
 */
export function removeScreenPatches(spec: Spec, id: string): SpecPatch[] {
  const si = screenIndex(spec, id);
  if (si < 0) return [];
  const ids = new Set(removalGroup(spec, id));
  const out: SpecPatch[] = [];
  const linkIdx = arr<Link>(spec.links).flatMap((l, i) => (isObj(l) && (ids.has(l.from) || (typeof l.to === 'string' && ids.has(l.to))) ? [i] : []));
  out.push(...removeIndices(spec, ['links'], linkIdx));
  const entryIdx = arr<{ to?: string }>(spec.module?.entries).flatMap((e, i) => (isObj(e) && typeof e.to === 'string' && ids.has(e.to) ? [i] : []));
  out.push(...removeIndices(spec, ['module', 'entries'], entryIdx));
  const gone = (x: unknown) => typeof x === 'string' && ids.has(x);
  arr<{ screens?: string[]; state?: { show_on?: string }[] }>(spec.flows).forEach((f, fi) => {
    if (!isObj(f)) return;
    if (Array.isArray(f.screens) && f.screens.some(gone)) out.push({ path: ['flows', fi, 'screens'], value: f.screens.filter((x) => !gone(x)) });
    arr<{ show_on?: string }>(f.state).forEach((st, k) => {
      if (isObj(st) && gone(st.show_on)) out.push({ op: 'delete', path: ['flows', fi, 'state', k, 'show_on'] });
    });
  });
  arr<unknown>(spec.module?.notes).forEach((n, ni) => {
    if (!isObj(n)) return;
    if (Array.isArray(n.screens) && n.screens.some(gone)) out.push({ path: ['module', 'notes', ni, 'screens'], value: n.screens.filter((x) => !gone(x)) });
    const lands = arr(n.lands).flatMap((l, li) => (isObj(l) && gone(l.screen) ? [li] : []));
    out.push(...removeIndices(spec, ['module', 'notes', ni, 'lands'], lands));
  });
  arr<Screen>(spec.screens).forEach((s, i) => {
    if (!isObj(s) || gone(s.id)) return;
    arr<{ blocks?: string[] | string }>(s.open).forEach((o, oi) => {
      if (!isObj(o)) return;
      const list = Array.isArray(o.blocks) ? o.blocks : [o.blocks];
      if (!list.some(gone)) return;
      const rest = list.filter((x) => !gone(x));
      const path = ['screens', i, 'open', oi, 'blocks'];
      out.push(rest.length ? { path, value: rest } : { op: 'delete', path });
    });
  });
  out.push(...removeIndices(spec, ['screens'], [...ids].map((x) => screenIndex(spec, x))));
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

/** 加接口（可一次多个，一步撤销），按给定顺序追加；apis 缺失或写成 none 时重建成列表；ref 文档没编号就不写。 */
export function addApisPatches(spec: Spec, id: string, apis: { ref?: string; endpoint: string }[]): SpecPatch[] {
  const i = screenIndex(spec, id);
  if (i < 0 || !apis.length) return [];
  const items = apis.map((api) => {
    const item: Record<string, unknown> = {};
    if (api.ref) item.ref = api.ref;
    item.endpoint = api.endpoint;
    return item;
  });
  const cur = spec.screens[i].apis;
  if (Array.isArray(cur) && cur.length) return items.map((item, k) => ({ path: ['screens', i, 'apis', cur.length + k], value: item }));
  return setPath(spec, ['screens', i, 'apis'], items);
}

/** 去掉第 ai 个接口；删光时连 apis 键一起删，让 S02 继续提醒。 */
export function removeApiPatches(spec: Spec, id: string, ai: number): SpecPatch[] {
  const i = screenIndex(spec, id);
  if (i < 0) return [];
  const cur = spec.screens[i].apis;
  if (!Array.isArray(cur)) return [];
  return cur.length <= 1 ? [{ op: 'delete', path: ['screens', i, 'apis'] }] : removeIndices(spec, ['screens', i, 'apis'], [ai]);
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
