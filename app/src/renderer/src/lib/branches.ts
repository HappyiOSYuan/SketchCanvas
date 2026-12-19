import { autoBranchFields, findEntry, parseWhen, valuesOf } from '../../../../../spec-core/src/apidoc';
import type { ApiDoc, ApiEntry } from '../../../../../spec-core/src/apidoc';
import { isPendingApi } from '../../../../../spec-core/src/types';
import type { ApiRef, Link, Screen } from '../../../shared/api';

type BranchItem = string | { field: string; values?: (string | number | boolean | null)[] };

/** 用户声明的分支字段及其取值（取值：手填的优先，否则取接口文档里列出的）。 */
export interface DeclaredBranch {
  field: string;
  values: string[];
  /** 取值是用户手填的（{field, values}） */
  manual: boolean;
  /** 既没手填、文档也没列出取值 */
  noValues: boolean;
}

export type PortState = 'linked' | 'ignored' | 'missing';
export interface PortInfo {
  /** 字段=值，也是连线出发端口的 handle 后缀 */
  key: string;
  field: string;
  value: string;
  /** 卡片端口上显示的字：只有一个分支字段时是取值，多个字段时带字段名 */
  label: string;
  state: PortState;
  apiIndex: number;
  linkIndex?: number;
  to?: string;
  reason?: string;
}

const isObj = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v);

export function apisOf(screen: Screen | undefined): ApiRef[] {
  return screen && Array.isArray(screen.apis) ? (screen.apis as ApiRef[]).filter(isObj) : [];
}

export function entryOf(doc: ApiDoc | null, api: ApiRef): ApiEntry | undefined {
  if (!doc || isPendingApi(api)) return undefined; // 待文档接口没有文档条目：分支取值只能手填
  return findEntry(doc, api.ref, api.endpoint).entry;
}

export function declaredBranches(api: ApiRef, doc: ApiDoc | null): DeclaredBranch[] {
  const entry = entryOf(doc, api);
  const out: DeclaredBranch[] = [];
  for (const b of (Array.isArray(api.branches) ? api.branches : []) as BranchItem[]) {
    const field = typeof b === 'string' ? b : isObj(b) ? String(b.field ?? '') : '';
    if (!field) continue;
    const manualVals = isObj(b) && Array.isArray(b.values) && b.values.length ? b.values.map((v) => String(v)) : undefined;
    const docVals = entry?.fields.find((f) => f.name === field) ? valuesOf(entry.fields.find((f) => f.name === field)!.desc) : [];
    const values = manualVals ?? docVals;
    out.push({ field, values, manual: !!manualVals, noValues: values.length === 0 });
  }
  return out;
}

/** 文档里「像是决定跳转」、但用户还没声明的字段。 */
export function suspectedBranches(api: ApiRef, doc: ApiDoc | null): { field: string; values: string[] }[] {
  const entry = entryOf(doc, api);
  if (!entry) return [];
  const declared = new Set(declaredBranches(api, doc).map((d) => d.field));
  return autoBranchFields(entry).filter((b) => !declared.has(b.field));
}

/** 整段返回交给别处：ignore 里有不带 field 的 "*"。 */
export const ignoresAll = (api: ApiRef): boolean => (Array.isArray(api.ignore) ? api.ignore : []).some((x) => isObj(x) && String(x.value) === '*' && !x.field);

/**
 * 某页所有已声明分支取值的连线状态（按 apis 顺序、字段顺序、取值顺序）。
 * card = true 时给画布卡片用：整段返回都忽略的接口、全部取值都被忽略的字段不出端口（浮卡里的取值网格仍用完整列表）。
 */
export function screenPorts(screen: Screen | undefined, links: Link[], doc: ApiDoc | null, opts: { card?: boolean } = {}): PortInfo[] {
  if (!screen) return [];
  const mine = links.map((l, i) => ({ l, i })).filter((x) => isObj(x.l) && x.l.from === screen.id);
  const raw: Omit<PortInfo, 'label'>[] = [];
  apisOf(screen).forEach((api, apiIndex) => {
    if (opts.card && ignoresAll(api)) return;
    const ignored = Array.isArray(api.ignore) ? api.ignore.filter(isObj) : [];
    for (const b of declaredBranches(api, doc)) {
      const group: Omit<PortInfo, 'label'>[] = [];
      for (const value of b.values) {
        const hit = mine.find(({ l }) => parseWhen(typeof l.when === 'string' ? l.when : '').some(([f, v]) => f === b.field && v === value));
        const ig = ignored.find((x) => (String(x.value) === value || String(x.value) === '*') && (!x.field || x.field === b.field));
        const state: PortState = hit ? 'linked' : ig ? 'ignored' : 'missing';
        group.push({
          key: `${b.field}=${value}`, field: b.field, value, state, apiIndex,
          ...(hit ? { linkIndex: hit.i, ...(typeof hit.l.to === 'string' ? { to: hit.l.to } : {}) } : {}),
          ...(ig ? { reason: typeof ig.reason === 'string' ? ig.reason : '' } : {}),
        });
      }
      if (opts.card && group.length && group.every((p) => p.state === 'ignored')) continue;
      raw.push(...group);
    }
  });
  const fields = new Set(raw.map((p) => p.field));
  return raw.map((p) => ({ ...p, label: fields.size > 1 ? p.key : p.value }));
}

/** 连线 when 里命中本页某个端口时，返回该端口的 key。 */
export function portKeyOfLink(link: Link, ports: PortInfo[]): string | null {
  if (!ports.length || typeof link.when !== 'string') return null;
  const w = parseWhen(link.when);
  const p = ports.find((x) => w.some(([f, v]) => f === x.field && v === x.value));
  return p ? p.key : null;
}
