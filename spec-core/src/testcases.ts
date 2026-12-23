import { createHash } from 'node:crypto';
import { endpointBase, findEntry, parseWhen, topName, valuesOf } from './apidoc.js';
import type { ApiDoc, ApiEntry } from './apidoc.js';
import type { ApiRef, BranchDecl, Flow, Link, Screen, Spec } from './types.js';
import { DEFAULT_STATES } from './defaults.js';
import { hasRefOrEndpoint, isPendingApi } from './types.js';
import { analyzeNotes, markIds, noteScreens } from './notes.js';
import { arr, isObj, jsonSafe, str } from './util.js';
import type { Obj } from './util.js';

export type CaseKind = 'branch' | 'params' | 'message' | 'input' | 'flow' | 'rule' | 'display';
export interface TestCase {
  id: string;
  screen: string;
  kind: CaseKind;
  title: string;
  given: Record<string, unknown>;
  expect: Record<string, unknown>;
  source: string;
  note?: string;
}
export interface ManualCheck { screen?: string; what: string; source: string }
export interface TestCaseSet { version: 1; cases: TestCase[]; manual: ManualCheck[] }
export interface CaseDiff { added: string[]; changed: string[]; removed: string[] }

const KIND_ORDER: CaseKind[] = ['branch', 'params', 'message', 'input', 'flow', 'rule', 'display'];
const KIND_LABEL: Record<CaseKind, string> = { branch: '跳转', params: '入参', message: '提示', input: '输入', flow: '流程', rule: '计算', display: '展示' };

/** 反向用例里把一个条件的值换成反值 */
function negateValue(v: string): string {
  if (v === '0') return '1';
  if (v === '1') return '0';
  if (v === 'true') return 'false';
  if (v === 'false') return 'true';
  if (v === 'null') return '非空';
  return `非 ${v}`;
}
const condText = (f: string, v: string) => (v === 'null' ? `${f} 为空` : v === '非空' ? `${f} 非空` : `${f}=${v}`);

/** 推断 / 待确认的内容：不生成用例 */
export function isTentative(text: unknown): boolean {
  if (typeof text !== 'string') return false;
  const t = text.trim();
  return t.startsWith('默认：') || t.startsWith('默认:') || /待确认|推断|（猜测）|\(猜测\)|TODO/.test(t);
}

const sha6 = (key: string) => createHash('sha1').update(key).digest('hex').slice(0, 6);
const idPart = (s: string) => s.replace(/[^A-Za-z0-9_]/g, '_');

interface Draft extends Omit<TestCase, 'id'> { key: string; owner: number }

export function buildTestCases(input: Spec, apiDoc?: ApiDoc | null): TestCaseSet {
  const safe = jsonSafe(input);
  const spec = (isObj(safe) ? safe : {}) as unknown as Spec;
  const screens: Screen[] = arr<Screen>(spec.screens).filter(isObj) as Screen[];
  const links: Link[] = arr<Link>(spec.links);
  const flows: Flow[] = arr<Flow>(spec.flows);
  const drafts: Draft[] = [];
  const manual: ManualCheck[] = [];

  const idxOf = (id: string) => screens.findIndex((s) => s.id === id);
  const isVar = (s: Screen | undefined) => !!s && str(s.variant_of);
  const skipScreen = (s: Screen) => !!s.existing && s.existing.change === 'none';
  /** 页面 id → 归属的主页面 id（展示页归到主页面） */
  const mainOf = (id: string): string => {
    const s = screens.find((x) => x.id === id);
    return s && isVar(s) && screens.some((x) => x.id === s.variant_of) ? (s.variant_of as string) : id;
  };
  const displayNote = (id: string): string | undefined => (mainOf(id) !== id ? `展示：${id}` : undefined);
  const skipped = (id: string) => { const s = screens.find((x) => x.id === mainOf(id)); return !!s && skipScreen(s); };

  const push = (d: Omit<Draft, 'owner'>) => drafts.push({ ...d, owner: Math.max(idxOf(d.screen), 0) });
  const addManual = (screen: string | undefined, what: string, source: string) => manual.push({ ...(screen ? { screen } : {}), what, source });

  /** 带 when 的提示：正向一条；when 里每个「字段=值」条件再各生成一条反向（该条件取反值，其余保持，提示不应出现） */
  function pushMessage(key: string, screen: string, when: string, component: string, text: string, src: string, trigger: string | undefined, note: string | undefined) {
    const noteObj = note ? { note } : {};
    push({
      key, screen, kind: 'message',
      title: trigger ? `${trigger}（${when}）→ ${component}「${text}」` : `${when} → ${component}「${text}」`,
      given: trigger ? { trigger, when } : { when }, expect: { component, text }, source: src, ...noteObj,
    });
    const conds = parseWhen(when);
    conds.forEach(([f, v], ci) => {
      const flipped = conds.map(([f2, v2], i2) => (i2 === ci ? condText(f2, negateValue(v2)) : condText(f2, v2)));
      const full = String(text ?? '');
      const cut = full.length > 20 ? `${full.slice(0, 20)}…` : full;
      push({
        key: `${key}|not|${f}`, screen, kind: 'message',
        title: `${f}≠${v === 'null' ? '空' : v} 时不出「${cut}」`,
        given: trigger ? { trigger, when: flipped.join(' 且 ') } : { when: flipped.join(' 且 ') },
        expect: { notShown: { component, text } }, source: src, ...noteObj,
      });
    });
  }


  const srcNote = (mark: unknown, fallback: string) => markIds(mark)[0] ? `notes.${markIds(mark)[0]}` : fallback;
  const brief = (o: unknown) => fmtObj(isObj(o) ? o : {}).replace(/；/g, '，');

  function addCalc(s: Screen, si: number) {
    arr<any>(s.calc).forEach((c, ci) => {
      if (!isObj(c) || !str(c.name)) return;
      const cbase = `screens[${si}].calc[${ci}]`;
      const src = srcNote(c.note, cbase);
      if (isTentative(c.name) || isTentative(c.rule) || isTentative(c.output)) { addManual(s.id, `待确认，未生成用例：计算 ${c.name}`, cbase); return; }
      arr<any>(c.examples).forEach((e, ei) => {
        if (!isObj(e) || !isObj(e.given) || !isObj(e.expect)) return;
        push({
          key: `${c.name}|${JSON.stringify(e.given)}`, screen: s.id, kind: 'rule',
          title: `${c.name}：${brief(e.given)} → ${brief(e.expect)}`,
          given: e.given, expect: e.expect, source: src, note: `${cbase}.examples[${ei}]`,
        });
      });
    });
  }

  function addDisplay(s: Screen, si: number, main: string, variantId: string | undefined) {
    arr<any>(s.display).forEach((d, di) => {
      if (!isObj(d) || !str(d.target)) return;
      const dbase = `screens[${si}].display[${di}]`;
      const src = srcNote(d.note, dbase);
      const vnote = variantId ? `展示：${variantId}；` : '';
      if (isTentative(d.rule) || isTentative(d.value)) { addManual(main, `待确认，未生成用例：${d.target}：${d.rule ?? d.value}`, dbase); return; }
      if (d.kind === 'default' && str(d.value)) {
        push({
          key: `display|default|${d.target}|${d.value}`, screen: main, kind: 'display',
          title: `${d.target}${str(d.rule) ? `（${d.rule}）` : ''} → 显示「${d.value}」`,
          given: { target: d.target, ...(str(d.rule) ? { 条件: d.rule } : {}) }, expect: { text: d.value }, source: src, note: `${vnote}${dbase}`,
        });
        return;
      }
      const exs = arr<any>(d.examples).filter((e) => isObj(e) && isObj(e.given) && isObj(e.expect));
      if (exs.length) {
        exs.forEach((e, ei) => push({
          key: `display|${d.kind}|${d.target}|${JSON.stringify(e.given)}`, screen: main, kind: 'display',
          title: `${d.target}：${brief(e.given)} → ${brief(e.expect)}`,
          given: e.given, expect: e.expect, source: src, note: `${vnote}${dbase}.examples[${ei}]`,
        }));
        return;
      }
      addManual(main, `${d.target}：${d.rule ?? ''}`, src);
    });
  }

  // ---------- 页面级
  screens.forEach((s, si) => {
    if (!str(s.id)) return;
    const sid = s.id;
    const variant = isVar(s);
    const main = mainOf(sid);
    if (skipped(sid)) return;
    const base = `screens[${si}]`;

    // message（含展示页）
    arr<{ when?: string; component: string; text: string }>(s.messages).forEach((m, mi) => {
      if (!isObj(m)) return;
      const src = `${base}.messages[${mi}]`;
      if (!str(m.when)) { addManual(main, `无条件提示：${m.component}「${m.text}」${displayNote(sid) ? `（${displayNote(sid)}）` : ''}`, src); return; }
      if (isTentative(m.text) || isTentative(m.when)) { addManual(main, `待确认，未生成用例：提示「${m.text}」（${m.when}）`, src); return; }
      const key = `${m.component}|${m.when}`;
      pushMessage(key, main, m.when, m.component, m.text, src, undefined, displayNote(sid));
    });
    addDisplay(s, si, main, variant ? sid : undefined);
    if (variant) return;
    addCalc(s, si);

    // on / states：人工检查
    if (isObj(s.on)) {
      for (const k of ['back', 'confirm', 'return_from_child']) {
        if ((s.on as Obj)[k] !== undefined) addManual(sid, `on.${k}：${typeof (s.on as Obj)[k] === 'string' ? (s.on as Obj)[k] : JSON.stringify((s.on as Obj)[k])}`, `${base}.on.${k}`);
      }
    }
    if (isObj(s.states)) {
      const t = Object.entries(s.states).filter(([, v]) => str(v)).map(([k, v]) => `${k}=${v}`).join('；');
      if (t) addManual(sid, `states：${t}`, `${base}.states`);
    }

    // inputs
    const apis: ApiRef[] = s.apis === 'none' ? [] : arr<ApiRef>(s.apis).filter(isObj);
    const blurApi = apis.find((a) => /失焦/.test(String(a.when ?? '')));
    const blurName = blurApi ? apiName(blurApi) : undefined;
    arr<{ field: string; rules?: string[] }>(s.inputs).forEach((inp, ii) => {
      if (!isObj(inp)) return;
      arr<string>(inp.rules).forEach((rule, ri) => {
        const r = String(rule).trim();
        const src = `${base}.inputs[${ii}].rules[${ri}]`;
        const mk = (value: string, valid: boolean, tag: string) => push({
          key: `${inp.field}|${tag}|${value}`, screen: sid, kind: 'input',
          title: `${inp.field}（${tag}）输入「${value}」→ ${valid ? '通过' : '不通过'}`,
          given: { field: inp.field, rule: tag, value }, expect: { valid }, source: src,
        });
        if (/^integer\b/i.test(r)) { for (const v of ['12', '0']) mk(v, true, 'integer'); for (const v of ['1.5', '-', 'abc']) mk(v, false, 'integer'); }
        else if (/^decimal\b/i.test(r)) { for (const v of ['1.5', '12']) mk(v, true, 'decimal'); for (const v of ['1.2.3', 'abc', '-']) mk(v, false, 'decimal'); }
        else if (/^skip_same_value\b/i.test(r)) {
          push({
            key: `${inp.field}|skip_same_value|same`, screen: sid, kind: 'input',
            title: `${inp.field} 输入值与当前值相同 → 不发请求`,
            given: { field: inp.field, rule: 'skip_same_value', condition: '输入值与当前值相同', ...(blurName ? { api: blurName } : {}) }, expect: { request: false }, source: src,
          });
        } else if (/^judge_on_blur\b/i.test(r)) {
          push({
            key: `${inp.field}|judge_on_blur|changed`, screen: sid, kind: 'input',
            title: `${inp.field} 失焦且值有变化 → 发请求`,
            given: { field: inp.field, rule: 'judge_on_blur', condition: '失焦且值有变化', ...(blurName ? { api: blurName } : {}) }, expect: { request: true }, source: src,
          });
        } else addManual(sid, `输入规则：${inp.field}：${r}`, src);
      });
    });

    // apis
    apis.forEach((a, ai) => {
      const name = apiName(a);
      const pend = isPendingApi(a);
      const entry: ApiEntry | undefined = !pend && hasRefOrEndpoint(a) && apiDoc ? findEntry(apiDoc, a.ref, a.endpoint).entry : undefined;
      const abase = `${base}.apis[${ai}]`;

      // params
      if (isObj(a.params) && Object.keys(a.params).length) {
        const keys: string[] = [];
        const sources: Record<string, string> = {};
        for (const [k, v] of Object.entries(a.params)) {
          const text = typeof v === 'string' ? v : JSON.stringify(v);
          if (isTentative(text)) { addManual(sid, `待确认，未生成用例：${name} 的入参 ${k} → ${text}`, `${abase}.params.${k}`); continue; }
          keys.push(k); sources[k] = text;
        }
        if (keys.length) {
          const required = entry?.paramsKnown ? [...new Set(entry.params.filter((p) => p.required && p.name).map((p) => topName(p.name)))].filter((n) => keys.includes(n)) : [];
          push({
            key: name, screen: sid, kind: 'params',
            title: `${name} 请求参数含 ${keys.join('、')}`,
            given: { api: name, when: a.when ?? null }, expect: { paramKeys: keys, sources, required }, source: `${abase}.params`,
          });
        }
      }

      // branches
      const ignores = arr<{ value: unknown; field?: string; reason?: string }>(a.ignore).filter(isObj);
      const myLinks = links.map((l, li) => ({ l, li })).filter(({ l }) => isObj(l) && skipped(l.from) === false && mainOf(l.from) === sid);
      for (const b of arr<string | BranchDecl>(a.branches)) {
        const field = typeof b === 'string' ? b : isObj(b) ? String(b.field ?? '') : '';
        if (!field) continue;
        const handMade = isObj(b) && Array.isArray(b.values) && b.values.length ? b.values.map((v) => String(v)) : undefined;
        const docField = entry?.fields.find((x) => x.name === field);
        const docVals = docField ? valuesOf(docField.desc) : [];
        const values = handMade ?? (docVals.length ? docVals : undefined);
        if (!values) { addManual(sid, `${name} 的 ${field} 取值未知，未生成跳转用例`, `${abase}.branches`); continue; }
        const star = ignores.find((ig) => String(ig.value) === '*' && (!ig.field || ig.field === field));
        if (star) addManual(sid, `${name} 的 ${field} 其余取值都不跳转（ignore *）：${star.reason ?? '（未写原因）'}`, `${abase}.ignore`);
        for (const v of values) {
          const hits = myLinks.filter(({ l }) => parseWhen(l.when ?? '').some(([f, x]) => f === field && x === v));
          const vTitle = v === 'null' ? `${field} 为空` : `${field}=${v}`;
          const valObj = v === 'null' ? null : v;
          if (hits.length) {
            for (const { l, li } of hits) {
              const lmsg = isObj(l.message) ? l.message : undefined;
              if (isTentative(l.when) || (lmsg && isTentative(lmsg.text))) {
                addManual(sid, `待确认，未生成用例：${name} 返回 ${vTitle} → ${l.action}${l.to ? ' ' + l.to : ''}`, `links[${li}]`);
                continue;
              }
              const response: Record<string, unknown> = { [field]: valObj };
              for (const [f2, x2] of parseWhen(l.when ?? '')) if (f2 !== field && !(f2 in response)) response[f2] = x2 === 'null' ? null : x2;
              const toMain = l.to ? mainOf(l.to) : undefined;
              const expect: Record<string, unknown> = { action: l.action };
              if (toMain) expect.to = toMain;
              if (l.to && toMain !== l.to) expect.display = l.to;
              if (lmsg) expect.message = { component: lmsg.component, text: lmsg.text };
              const notes = [displayNote(l.from)].filter(Boolean);
              push({
                key: `${name}|${field}|${v}|${l.trigger}|${l.action}|${l.to ?? ''}`, screen: sid, kind: 'branch',
                title: `${name} 返回 ${vTitle} → ${l.action}${toMain ? ' ' + toMain : ''}`,
                given: { trigger: l.trigger, api: name, response }, expect, source: `links[${li}]`,
                ...(notes.length ? { note: notes.join('；') } : {}),
              });
            }
            continue;
          }
          const ig = ignores.find((x) => String(x.value) === v && (!x.field || x.field === field));
          if (ig) {
            const igi = ignores.indexOf(ig);
            if (isTentative(ig.reason)) { addManual(sid, `待确认，未生成用例：${name} 的 ${vTitle} 不跳转（${ig.reason}）`, `${abase}.ignore[${igi}]`); continue; }
            push({
              key: `${name}|${field}|${v}|ignore`, screen: sid, kind: 'branch',
              title: `${name} 返回 ${vTitle} → 不跳转`,
              given: { api: name, response: { [field]: valObj } }, expect: { navigate: false, reason: ig.reason ?? null }, source: `${abase}.ignore[${igi}]`,
            });
          }
        }
      }
    });
  });

  // ---------- links 里带 when 的 message
  links.forEach((l, li) => {
    if (!isObj(l) || !isObj(l.message) || typeof l.from !== 'string' || skipped(l.from)) return;
    const src = `links[${li}].message`;
    if (!str(l.when)) return;
    if (isTentative(l.message.text) || isTentative(l.when)) { addManual(mainOf(l.from), `待确认，未生成用例：${l.trigger} 提示「${l.message.text}」（${l.when}）`, src); return; }
    pushMessage(`link|${l.from}|${l.trigger}|${l.when}`, mainOf(l.from), l.when, l.message.component, l.message.text, src, l.trigger, displayNote(l.from));
  });

  // ---------- flows
  flows.forEach((f, fi) => {
    if (!isObj(f)) return;
    const fbase = `flows[${fi}]`;
    arr<NonNullable<Flow['state']>[number]>(f.state).forEach((st, sti) => {
      if (!isObj(st)) return;
      const src = `${fbase}.state[${sti}]`;
      const rule = typeof st.rule === 'string' ? st.rule : '';
      if (!rule) return;
      const owner = screens.some((x) => x.id === st.show_on) ? mainOf(String(st.show_on)) : mainOf(flowScreen(f) ?? '');
      if (isTentative(rule)) { addManual(owner || undefined, `待确认，未生成用例：flow ${f.id} ${st.key}：${rule}`, src); return; }
      let hit = false;
      const mk = (tag: string, n: number, expect: Record<string, unknown>, title: string) => push({
        key: `${f.id}|${st.key}|${tag}@${n}`, screen: owner, kind: 'flow', title,
        given: { flow: f.id, state: st.key, remaining: n }, expect, source: src, note: `流程：${f.id}`,
      });
      const vis = rule.match(/(?:≤|<=|＜=)\s*(\d+)\s*秒才显示/) ?? rule.match(/不超过\s*(\d+)\s*秒/);
      if (vis) {
        hit = true; const n = Number(vis[1]);
        mk('visible', n + 1, { visible: false }, `${st.key} 剩余 ${n + 1} 秒 → 不显示`);
        mk('visible', n, { visible: true }, `${st.key} 剩余 ${n} 秒 → 显示`);
      }
      const red = rule.match(/最后\s*(\d+)\s*秒变红/);
      if (red) {
        hit = true; const n = Number(red[1]);
        mk('red', n, { red: true }, `${st.key} 剩余 ${n} 秒 → 红色`);
        mk('red', n + 1, { red: false }, `${st.key} 剩余 ${n + 1} 秒 → 非红色`);
      }
      if (!hit) addManual(owner || undefined, `流程状态 ${f.id}.${st.key}：${rule}`, src);
    });
    arr<{ id: string; when?: string; message?: { component: string; text: string } }>(f.interrupts).forEach((it, ii) => {
      addManual(flowScreen(f), `流程 ${f.id} 中断 ${it?.id}：${it?.when ?? ''}${it?.message ? `（${it.message.component}「${it.message.text}」）` : ''}`, `${fbase}.interrupts[${ii}]`);
    });
    arr<{ trigger?: string; api?: string }>(f.exit).forEach((ex, ei) => {
      addManual(flowScreen(f), `流程 ${f.id} 退出：${ex?.trigger ?? ''}${ex?.api ? `，调用 ${ex.api}` : ''}`, `${fbase}.exit[${ei}]`);
    });
  });

  // ---------- 带 manual 的说明条目
  for (const n of analyzeNotes(spec).notes) {
    if (n.skipped || !n.manual) continue;
    const first = noteScreens(n)[0];
    addManual(first ? mainOf(first) : undefined, `说明 ${n.note.id}：${n.note.manual}`, `module.notes[${n.index}]`);
  }

  // ---------- 排序 + 稳定 id
  drafts.sort((a, b) =>
    a.owner - b.owner || KIND_ORDER.indexOf(a.kind) - KIND_ORDER.indexOf(b.kind) || (a.source < b.source ? -1 : a.source > b.source ? 1 : 0)
    || (a.key < b.key ? -1 : a.key > b.key ? 1 : 0));
  const used = new Map<string, number>();
  const cases: TestCase[] = drafts.map((d) => {
    const baseId = `${idPart(d.screen)}_${d.kind}_${sha6(d.key)}`;
    const n = (used.get(baseId) ?? 0) + 1;
    used.set(baseId, n);
    const { key: _k, owner: _o, ...rest } = d;
    return { id: n === 1 ? baseId : `${baseId}_${n}`, ...rest };
  });
  manual.sort((a, b) => screenIdx(a.screen) - screenIdx(b.screen));
  function screenIdx(id?: string) { const i = id ? idxOf(id) : -1; return i < 0 ? screens.length : i; }
  return { version: 1, cases, manual };
}

/** 流程的第一个页面（不是字符串就当没有） */
function flowScreen(f: Flow): string | undefined {
  const s: unknown = arr(f.screens)[0];
  return typeof s === 'string' ? s : undefined;
}

function apiName(a: ApiRef): string {
  if (isPendingApi(a)) return `待文档「${a.pending}」`;
  if (a.endpoint) return endpointBase(a.endpoint);
  return `ref ${a.ref}`;
}

const caseSig = (c: TestCase) => JSON.stringify({ t: c.title, g: c.given, e: c.expect });

export function diffCases(prev: TestCaseSet | undefined, next: TestCaseSet): CaseDiff {
  const out: CaseDiff = { added: [], changed: [], removed: [] };
  if (!prev || !Array.isArray(prev.cases)) return out;
  const pm = new Map(prev.cases.map((c) => [c.id, c]));
  const nm = new Map(next.cases.map((c) => [c.id, c]));
  for (const c of next.cases) {
    const p = pm.get(c.id);
    if (!p) out.added.push(c.id);
    else if (caseSig(p) !== caseSig(c)) out.changed.push(c.id);
  }
  for (const c of prev.cases) if (!nm.has(c.id)) out.removed.push(c.id);
  return out;
}

function fmtVal(v: unknown): string {
  if (v === null) return 'null';
  if (Array.isArray(v)) return `[${v.map(fmtVal).join(',')}]`;
  if (isObj(v)) return `{${Object.entries(v).map(([k, x]) => `${k}=${fmtVal(x)}`).join(', ')}}`;
  if (v === '') return '""';
  return String(v);
}
const fmtObj = (o: Record<string, unknown>) => Object.entries(o).map(([k, v]) => `${k}=${fmtVal(v)}`).join('；');
const cell = (s: string) => s.replace(/\|/g, '\\|').replace(/\n/g, ' ');

export function renderTestsMd(set: TestCaseSet, diff?: CaseDiff, opts: { hasApiDoc?: boolean; prev?: TestCaseSet } = {}): string {
  const o: string[] = [];
  o.push('# 测试用例（由需求包生成，别手改）', '');
  o.push(`共 ${set.cases.length} 条 · 人工检查 ${set.manual.length} 条 · 生成依据 spec.yaml（+ 接口文档 ${opts.hasApiDoc ? '有' : '无'}）`, '');
  if (diff && (diff.added.length || diff.changed.length || diff.removed.length)) {
    const title = new Map<string, string>([...(opts.prev?.cases ?? []), ...set.cases].map((c) => [c.id, c.title]));
    const prevTitle = new Map((opts.prev?.cases ?? []).map((c) => [c.id, c.title]));
    o.push('## 与上次相比', '');
    for (const id of diff.added) o.push(`- 新增：${id}（${title.get(id) ?? ''}）`);
    for (const id of diff.changed) o.push(`- 变化：${id}（${title.get(id) ?? ''}）`);
    for (const id of diff.removed) o.push(`- 删掉：${id}（${prevTitle.get(id) ?? ''}）`);
    o.push('');
  }
  const order: string[] = [];
  for (const c of set.cases) if (!order.includes(c.screen)) order.push(c.screen);
  for (const sid of order) {
    o.push(`## ${sid || '（流程）'}`, '', '| id | 类型 | 给定 | 期望 | 来源 |', '|---|---|---|---|---|');
    for (const c of set.cases.filter((x) => x.screen === sid)) {
      o.push(`| ${c.id} | ${(c.kind === 'message' && c.expect.notShown ? '提示（反向）' : KIND_LABEL[c.kind])} | ${cell(fmtObj(c.given))} | ${cell(fmtObj(c.expect))} | ${cell(c.source + (c.note ? `（${c.note}）` : ''))} |`);
    }
    o.push('');
  }
  o.push('## 人工检查', '');
  if (!set.manual.length) o.push('- 无');
  const groups = new Map<string, string[]>();
  for (const m of set.manual) {
    if (!m.screen) continue;
    const k = manualLabel(m.what);
    const g = groups.get(k) ?? [];
    if (!g.includes(m.screen)) g.push(m.screen);
    groups.set(k, g);
  }
  const done = new Set<string>();
  for (const m of set.manual) {
    const label = manualLabel(m.what);
    const g = m.screen ? groups.get(label) : undefined;
    if (g && g.length >= 2) {
      if (done.has(label)) continue;
      done.add(label);
      o.push(`- ${label}：${g.join('、')}（${g.length} 页）`);
    } else o.push(`- ${m.screen ? m.screen + '：' : ''}${label}（${m.source}）`);
  }
  o.push('');
  return o.join('\n');
}

const DEFAULT_STATES_TEXT = (['loading', 'empty', 'error'] as const).map((k) => `${k}=${DEFAULT_STATES[k]}`).join('；');
const ON_LABEL: Record<string, string> = {
  'on.back：keep': '返回直接回上一页，不调接口、不撤销',
  'on.back：same_as_back': '侧滑同返回',
  'on.swipe：same_as_back': '侧滑同返回',
  'on.return_from_child：keep': '从子页回来保持原样（不刷新、不回写）',
  'on.return_from_child：refresh': '从子页回来刷新',
  'on.return_from_child：writeback': '从子页回来把结果写回本页',
};

/** 人工检查条目的显示文字：只有枚举值、没有说明的常见条目改成人话，其余原样 */
export function manualLabel(what: string): string {
  if (what === `states：${DEFAULT_STATES_TEXT}`) return 'states 都用默认（骨架屏 / 工程空态 / 出错插图）';
  if (ON_LABEL[what]) return ON_LABEL[what];
  const m = /^(on\.(?:confirm|back))：n\/a$/.exec(what);
  if (m) return `${m[1]} 不适用`;
  return what;
}
