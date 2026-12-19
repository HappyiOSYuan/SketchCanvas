import { createHash } from 'node:crypto';
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { autoBranchFields, endpointBase, findEntry, parseApiDoc, valuesOf } from './apidoc.js';
import type { ApiDoc, ApiEntry } from './apidoc.js';
import type { Finding } from './types.js';

export interface ApiDocChange {
  kind: 'removed' | 'moved' | 'param_required_added' | 'branch_values_changed' | 'fields_changed';
  /** 旧版 endpointName */
  endpoint: string;
  /** moved 时：新版 endpointName */
  newEndpoint?: string;
  detail: string;
  /** 受影响的页面 id（按 spec 引用算） */
  screens: string[];
}

export interface ApiDocLock {
  version: 1;
  source: string;
  path: string;
  sha256: string;
  accepted_at: string;
  entries: ApiEntry[];
}

export const API_DOC_LOCK_FILE = 'api_doc.lock.json';

export function sha256(text: string): string {
  return createHash('sha256').update(text).digest('hex');
}

export function readApiDocLock(specDir: string): ApiDocLock | undefined {
  const p = join(specDir, API_DOC_LOCK_FILE);
  if (!existsSync(p)) return undefined;
  try {
    const j = JSON.parse(readFileSync(p, 'utf8'));
    if (!j || j.version !== 1 || typeof j.sha256 !== 'string' || !Array.isArray(j.entries)) return undefined;
    return {
      version: 1,
      source: String(j.source ?? ''),
      path: String(j.path ?? ''),
      sha256: j.sha256,
      accepted_at: String(j.accepted_at ?? ''),
      entries: j.entries as ApiEntry[],
    };
  } catch {
    return undefined;
  }
}

export function writeApiDocLock(specDir: string, source: string, path: string, text: string): void {
  const lock: ApiDocLock = {
    version: 1, source, path, sha256: sha256(text),
    accepted_at: new Date().toISOString(),
    entries: parseApiDoc(text).entries,
  };
  writeFileSync(join(specDir, API_DOC_LOCK_FILE), JSON.stringify(lock, null, 2) + '\n');
}

type Obj = Record<string, any>;
const isObj = (v: unknown): v is Obj => typeof v === 'object' && v !== null && !Array.isArray(v);
const topName = (n: string) => n.split(/[[.]/)[0];

/** 返回字段（同 check.ts 的 responseFields，这里自带一份以免循环依赖） */
function respFields(entry: ApiEntry): string[] {
  const names = entry.fields.map((f) => f.name).filter(Boolean);
  if (names.length && names.every((n) => n.startsWith('[].'))) return names.map((n) => n.slice(3)).filter((n) => !/[[.]/.test(n));
  return names.filter((n) => !/[[.]/.test(n) && n !== 'data');
}

const plusMinus = (a: string[], b: string[]) => {
  const add = b.filter((x) => !a.includes(x));
  const del = a.filter((x) => !b.includes(x));
  return { add, del, text: [add.length ? `+${add.join('、')}` : '', del.length ? `−${del.join('、')}` : ''].filter(Boolean).join(' ') };
};

interface Usage { screens: Set<string>; fields: Set<string> }

/** 对比两版接口文档，只看本包（spec）引用的接口；按旧版文档定位接口。 */
export function diffApiDocs(oldDoc: ApiDoc, newDoc: ApiDoc, spec: unknown): ApiDocChange[] {
  const used = new Map<ApiEntry, Usage>();
  const touch = (e: ApiEntry): Usage => {
    let u = used.get(e);
    if (!u) { u = { screens: new Set(), fields: new Set() }; used.set(e, u); }
    return u;
  };
  const sp = isObj(spec) ? spec : {};
  for (const s of Array.isArray(sp.screens) ? sp.screens : []) {
    if (!isObj(s) || typeof s.id !== 'string' || !Array.isArray(s.apis)) continue;
    for (const a of s.apis) {
      if (!isObj(a)) continue;
      const hasRef = (a.ref !== undefined && a.ref !== null && String(a.ref) !== '') || (typeof a.endpoint === 'string' && a.endpoint !== '');
      if (!hasRef) continue; // pending 不算
      const { entry } = findEntry(oldDoc, a.ref, a.endpoint);
      if (!entry) continue;
      const u = touch(entry);
      u.screens.add(s.id);
      for (const b of Array.isArray(a.branches) ? a.branches : []) {
        const f = typeof b === 'string' ? b : isObj(b) ? String(b.field ?? '') : '';
        if (f) u.fields.add(f);
      }
    }
  }
  for (const f of Array.isArray(sp.flows) ? sp.flows : []) {
    if (!isObj(f)) continue;
    for (const ex of Array.isArray(f.exit) ? f.exit : []) {
      if (!isObj(ex) || ex.api === undefined || ex.api === null) continue;
      const base = endpointBase(String(ex.api));
      const entry = oldDoc.entries.find((e) => e.endpointName === base);
      if (!entry) continue;
      const u = touch(entry);
      for (const sid of Array.isArray(f.screens) ? f.screens : []) if (typeof sid === 'string') u.screens.add(sid);
    }
  }

  const oldNames = new Set(oldDoc.entries.map((e) => e.endpointName));
  const changes: ApiDocChange[] = [];
  for (const [old, u] of used) {
    const screens = [...u.screens].sort();
    const same = newDoc.entries.filter((e) => e.endpointName === old.endpointName);
    const now = same.find((e) => e.ref === old.ref) ?? same[0];
    if (!now) {
      const cand = newDoc.entries.find((e) => !oldNames.has(e.endpointName) && ((old.ref !== '' && e.ref === old.ref) || (old.title !== '' && e.title === old.title)));
      if (cand) {
        changes.push({ kind: 'moved', endpoint: old.endpointName, newEndpoint: cand.endpointName, detail: `改了路径 ${old.endpointName} → ${cand.endpointName}`, screens });
      } else {
        changes.push({ kind: 'removed', endpoint: old.endpointName, detail: '已从新版消失', screens });
      }
      continue;
    }
    if (old.paramsKnown && now.paramsKnown) {
      const req = (e: ApiEntry) => [...new Set(e.params.filter((p) => p.required && p.name).map((p) => topName(p.name)))];
      const added = req(now).filter((n) => !req(old).includes(n));
      if (added.length) changes.push({ kind: 'param_required_added', endpoint: old.endpointName, detail: `新增必填入参 ${added.join('、')}`, screens });
    }
    const fields = new Set<string>([...u.fields, ...autoBranchFields(old).map((b) => b.field), ...autoBranchFields(now).map((b) => b.field)]);
    for (const f of fields) {
      const o = old.fields.find((x) => x.name === f);
      const n = now.fields.find((x) => x.name === f);
      if (!o || !n) continue;
      const d = plusMinus(valuesOf(o.desc), valuesOf(n.desc));
      if (d.add.length || d.del.length) changes.push({ kind: 'branch_values_changed', endpoint: old.endpointName, detail: `${f} 取值 ${d.text}`, screens });
    }
    if (old.fieldsKnown && now.fieldsKnown) {
      const d = plusMinus(respFields(old), respFields(now));
      if (d.add.length || d.del.length) changes.push({ kind: 'fields_changed', endpoint: old.endpointName, detail: `返回字段 ${d.text}`, screens });
    }
  }
  return changes;
}

export function apiDocChangeFindings(changes: ApiDocChange[]): Finding[] {
  return changes.map((c) => {
    const who = c.screens.length ? `影响：${c.screens.join('、')}` : '影响：（未找到引用页面）';
    const screen = c.screens.length === 1 ? c.screens[0] : undefined;
    let level: Finding['level'];
    let message: string;
    switch (c.kind) {
      case 'removed':
        level = 'error'; message = `接口文档换版：${c.endpoint} 已从新版消失（${who}）`; break;
      case 'moved':
        level = 'error'; message = `接口文档换版：${c.endpoint} 改了路径 ${c.endpoint} → ${c.newEndpoint}（${who}）`; break;
      case 'param_required_added':
        level = 'warn'; message = `接口文档换版：${c.endpoint} ${c.detail}（${who}；code 门 S16 会要求写进 params）`; break;
      case 'branch_values_changed':
        level = 'warn'; message = `接口文档换版：${c.endpoint} ${c.detail}（${who}；S04 已按新版重新核对）`; break;
      default:
        level = 'warn'; message = `接口文档换版：${c.endpoint} ${c.detail}（${who}）`;
    }
    return { id: 'S20', level, message, ...(screen ? { screen } : {}) };
  });
}
