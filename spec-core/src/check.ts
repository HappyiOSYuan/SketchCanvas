import { existsSync, readFileSync, readdirSync } from 'node:fs';
import { isAbsolute, resolve } from 'node:path';
import { autoBranchFields, endpointBase, findEntry, parseApiDoc, parseWhen, valuesOf } from './apidoc.js';
import type { ApiDoc, ApiEntry } from './apidoc.js';
import { expandIds, filterSections, parseTests } from './tests.js';
import type { TestItem } from './tests.js';
import { expandHome, extractTypeNames, findClasses, loadSpecFile, resolveSource, safeRepoPath, SpecLoadError } from './load.js';
import {
  ACTIONS, COMPONENTS, EXISTING_CHANGES, KINDS, ON_VALUES, PRESENT_STYLES,
} from './types.js';
import { GATES, RULE_GATE, WARN_BEFORE_GATE, hasRefOrEndpoint, isPendingApi } from './types.js';
import { analyzeNotes } from './notes.js';
import { DISPLAY_KINDS, NOTE_SKIP_KINDS } from './types.js';
import { apiDocChangeFindings, diffApiDocs, readApiDocLock, sha256 } from './apidiff.js';
import type { ApiDocLock } from './apidiff.js';
import type { ApiRef, BranchDecl, Finding, Gate, Level, Link, Screen, Spec } from './types.js';

export interface CheckContext {
  /** undefined = 未配置；null = 文件读不到 */
  apiDoc?: ApiDoc | null;
  apiDocPath?: string;
  /** 当前接口文档内容的 sha256（读到文件时） */
  apiDocSha?: string;
  /** spec 里 module.sources.api_doc 的原文 */
  apiDocSource?: string;
  /** 包目录下 api_doc.lock.json 的内容（没有 / 坏了 = undefined） */
  apiDocLock?: ApiDocLock;
  tests?: TestItem[] | null;
  testsPath?: string;
  /** 类名 -> 是否找到；undefined = 超时未决 */
  classes?: Record<string, boolean | undefined>;
  repoExists?: boolean;
  fileExists?: (rel: string) => boolean;
  /** repo 下的相对目录是否存在（仅 repoExists 时使用） */
  dirExists?: (rel: string) => boolean;
  /** repo 下的相对目录（含子目录）里是否有 .swift 文件 */
  dirHasSwift?: (rel: string) => boolean;
  /** repo 下的相对文件是否存在（仅 repoExists 时使用；路径不合法也算不存在） */
  repoFileExists?: (rel: string) => boolean;
  /** repo 下的文件里是否声明了 class / struct <name>；文件读不到返回 undefined */
  repoFileHasType?: (rel: string, name: string) => boolean | undefined;
}

type Obj = Record<string, any>;
const isObj = (v: unknown): v is Obj => typeof v === 'object' && v !== null && !Array.isArray(v);
const str = (v: unknown): v is string => typeof v === 'string' && v.trim() !== '';
const arr = <T = any>(v: unknown): T[] => (Array.isArray(v) ? (v as T[]) : []);
/** 声明了 existing 的页面 = 工程里已有，不新建 */
const isExisting = (s: unknown) => isObj(s) && s.existing !== undefined && s.existing !== null;
/** 声明了 variant_of 的页面 = 某页的另一种展示，不是新类 */
const isVariant = (s: unknown) => isObj(s) && s.variant_of !== undefined && s.variant_of !== null;
/** 展示页只允许写这些字段，其余以主页面为准 */
const VARIANT_FIELDS = ['id', 'variant_of', 'when', 'draft', 'attachments', 'note', 'prompts', 'messages', 'display'];

export { parseWhen };
export interface CheckOptions { gate?: Gate }

/** 门之外的 error 降为 info，消息前加「留到 X 门：」；warn / info 不受影响。 */
export function applyGate(findings: Finding[], gate: Gate): Finding[] {
  const at = GATES.indexOf(gate);
  return findings.map((f) => {
    if (f.level !== 'error') return f;
    if (f.id === 'S12') return f;
    const own = RULE_GATE[f.id];
    if (!own || GATES.indexOf(own) <= at) return f;
    if (WARN_BEFORE_GATE.has(f.id)) return { ...f, level: 'warn' as Level, message: `接口待文档，留到 ${own} 门：${f.message}` };
    return { ...f, level: 'info' as Level, message: `留到 ${own} 门：${f.message}` };
  });
}

export function checkSpec(raw: unknown, ctx: CheckContext = {}, opts: CheckOptions = {}): Finding[] {
  return applyGate(checkRules(raw, ctx), opts.gate ?? 'accept');
}

function checkRules(raw: unknown, ctx: CheckContext): Finding[] {
  const out: Finding[] = [];
  const add = (id: string, level: Level, message: string, screen?: string) =>
    out.push({ id, level, message, ...(screen ? { screen } : {}) });

  if (!isObj(raw)) {
    add('S01', 'error', 'spec.yaml 顶层必须是一个映射');
    return out;
  }
  const spec = raw as unknown as Spec;
  const m = (isObj(raw.module) ? raw.module : {}) as Obj;
  for (const k of ['name', 'repo', 'dir', 'prefix']) {
    if (!str(m[k])) add('S01', 'error', `module.${k} 必填`);
  }
  if (raw.version !== 1) add('S01', 'error', 'version 必须为 1');
  const screens: Screen[] = arr(raw.screens).filter(isObj) as Screen[];
  if (!Array.isArray(raw.screens) || screens.length === 0) {
    add('S01', 'error', 'screens 必须是非空列表');
    return out;
  }

  // ---- S01 结构
  const inDrafts = (p: string) => !isAbsolute(p) && p.startsWith('drafts/') && !p.split(/[\\/]/).includes('..');
  const ids = new Set<string>();
  for (const s of screens) {
    if (!str(s.id)) { add('S01', 'error', '有页面缺少 id'); continue; }
    if (ids.has(s.id)) add('S01', 'error', `页面 id 重复：${s.id}`, s.id);
    ids.add(s.id);
  }
  if (ctx.repoExists && ctx.dirHasSwift && str(m.dir) && !isAbsolute(m.dir) && !m.dir.split(/[\\/]/).includes('..') && ctx.dirHasSwift(m.dir)) {
    add('S01', 'warn', `module.dir ${m.dir} 已有代码：开工后新页面会建进这个已有模块，若是新模块请换目录或改 module.name`);
  }
  const hasScreen = (id: unknown) => typeof id === 'string' && ids.has(id);
  for (const s of screens) {
    if (!str(s.id)) continue;
    const vr = isVariant(s);
    const ex = isExisting(s) || vr;
    for (const k of ['kind', 'draft', 'design'] as const) {
      if (ex && !(vr && k === 'draft')) continue;
      if (!str(s[k])) add('S01', 'error', `${s.id}：${k} 必填`, s.id);
    }
    if (!ex && s.dir !== undefined) {
      const d = s.dir as unknown;
      if (!str(d)) add('S01', 'error', `${s.id}：dir 必须是非空的相对路径`, s.id);
      else if (isAbsolute(d) || d.startsWith('~') || d.split(/[\\/]/).includes('..')) add('S01', 'error', `${s.id}：dir「${d}」必须是相对 repo 的路径，且不能含 ..`, s.id);
      else if (ctx.repoExists && ctx.dirExists && !ctx.dirExists(d)) add('S01', 'info', `${s.id}：目录 ${d} 不存在，将新建目录`, s.id);
    }
    if (!ex && /^Page\d+$/.test(s.id)) add('S01', 'error', `${s.id}：页面还没起名（会成为类名 GF${str(m.prefix) ? m.prefix : ''}${s.id}）`, s.id);
    if (!ex && !str(s.title)) add('S01', 'info', `${s.id}：title 缺省，导航标题用模块名「${str(m.name) ? m.name : ''}」`, s.id);
    if (!ex && str(s.kind) && !KINDS.includes(s.kind)) add('S01', 'error', `${s.id}：kind「${s.kind}」不在枚举 ${KINDS.join('/')} 内`, s.id);
    if (!ex && str(s.design) && !['direct', 'directions'].includes(s.design)) add('S01', 'error', `${s.id}：design 只能是 direct 或 directions`, s.id);
    if (ex && !vr && (s.draft === undefined || s.draft === 'none' || !str(s.draft))) { /* 参考截图可选 */ }
    else if (s.draft === 'none') {
      if (!str(s.note)) add('S01', 'error', `${s.id}：draft: none 时必须在 note 说明原因`, s.id);
    } else if (str(s.draft) && ctx.fileExists && !ctx.fileExists(s.draft)) {
      add('S01', 'warn', `${s.id}：草稿图不存在：${s.draft}`, s.id);
    }
    for (const a of arr(s.attachments)) {
      if (!str(a)) continue;
      if (!inDrafts(a)) add('S01', 'warn', `${s.id}：附图不在 drafts/ 下：${a}`, s.id);
      else if (ctx.fileExists && !ctx.fileExists(a)) add('S01', 'warn', `${s.id}：附图不存在：${a}`, s.id);
    }
    for (const [k, v] of Object.entries(isObj(s.on) ? s.on : {})) {
      const val = typeof v === 'string' ? v : isObj(v) ? Object.keys(v)[0] : '';
      if (val) {
        const head = val.split(/[:：]/)[0].trim();
        if (!ON_VALUES.includes(head) && k !== 'return_from_child') add('S01', 'error', `${s.id}：on.${k} 的值「${head}」不在枚举 ${ON_VALUES.join('/')} 内`, s.id);
        if (k === 'return_from_child' && !['keep', 'refresh', 'writeback'].includes(head)) add('S01', 'error', `${s.id}：on.return_from_child 只能是 keep/refresh/writeback`, s.id);
      }
    }
  }
  for (const o of arr(m.overviews)) {
    if (!str(o)) continue;
    if (!inDrafts(o)) add('S01', 'warn', `总览图不在 drafts/ 下：${o}`);
    else if (ctx.fileExists && !ctx.fileExists(o)) add('S01', 'warn', `总览图不存在：${o}`);
  }
  const links: Link[] = arr(raw.links).filter(isObj) as Link[];
  links.forEach((l, i) => {
    const tag = `links[${i}]`;
    if (!hasScreen(l.from)) add('S01', 'error', `${tag}：from「${l.from}」不是已有页面`, typeof l.from === 'string' ? l.from : undefined);
    if (!str(l.trigger)) add('S01', 'error', `${tag}：trigger 必填`, l.from);
    if (!ACTIONS.includes(l.action)) add('S01', 'error', `${tag}：action「${l.action}」不在枚举 ${ACTIONS.join('/')} 内`, l.from);
    const needTo = ['push', 'present', 'popTo', 'replace_root'].includes(l.action);
    if (l.to !== undefined ? !hasScreen(l.to) : needTo) {
      add('S01', 'error', `${tag}（${l.from}）：${l.to === undefined ? `${l.action} 必须写 to` : `to「${l.to}」不是已有页面`}`, l.from);
    }
    if (l.present_style !== undefined && (l.action !== 'present' || !PRESENT_STYLES.includes(l.present_style))) {
      add('S01', 'error', `${tag}（${l.from}）：present_style 仅用于 present，取值 ${PRESENT_STYLES.join('/')}`, l.from);
    }
  });
  const flows = arr(raw.flows).filter(isObj) as Obj[];
  const flowIds = new Set<string>();
  for (const f of flows) {
    if (!str(f.id)) { add('S01', 'error', 'flows 有条目缺少 id'); continue; }
    if (flowIds.has(f.id)) add('S01', 'error', `flow id 重复：${f.id}`);
    flowIds.add(f.id);
    for (const sid of arr(f.screens)) if (!hasScreen(sid)) add('S01', 'error', `flow ${f.id}：screens 里的「${sid}」不是已有页面`);
    for (const it of arr<Obj>(f.interrupts)) {
      const t = it?.then?.to;
      if (t !== undefined && !hasScreen(t)) add('S01', 'error', `flow ${f.id}：interrupt ${it.id} 的 then.to「${t}」不是已有页面`);
    }
  }
  const entries = arr<Obj>(m.entries);
  for (const e of entries) {
    if (!hasScreen(e?.to)) add('S01', 'error', `entries：to「${e?.to}」不是已有页面`);
  }

  // ---- S02 / S03 / S15 / S16 接口
  const doc = ctx.apiDoc;
  const flowText = JSON.stringify(flows.map((f) => ({ s: f.state, i: f.interrupts, e: f.exit })));
  const lookupApi = (screen: string, a: ApiRef): ApiEntry | undefined => {
    if (!doc) return undefined; // 文档没配 / 读不到：由 S19 模块级一条统一报
    const r = findEntry(doc, a.ref, a.endpoint);
    if (r.error) add('S03', 'error', `${screen}：${a.endpoint ?? `ref ${a.ref}`}：${r.error}`, screen);
    if (r.entry && !r.error) {
      add('S03', 'info', `${r.entry.endpointName}：请求方式 ${r.entry.methodKnown ? r.entry.method : '文档未给出'}（文档${r.entry.ref ? `第 ${r.entry.ref} 条` : '无编号'}）`, screen);
      return r.entry;
    }
    return undefined;
  };
  let anyApi = false;

  const linksFrom = (id: string) => links.filter((l) => l.from === id);

  for (const s of screens) {
    if (!str(s.id)) continue;
    const sid = s.id;
    if (isVariant(s)) { checkVariant(s); checkOpen(s, sid); continue; }
    // 展示页连出的线算主页面在这种展示下的出线
    const myLinks = [...linksFrom(sid), ...screens.filter((v) => isVariant(v) && v.variant_of === sid && str(v.id)).flatMap((v) => linksFrom(v.id))];
    const apis: ApiRef[] = s.apis === 'none' ? [] : arr<ApiRef>(s.apis).filter(isObj);
    if (!isExisting(s) && (s.apis === undefined || (s.apis !== 'none' && !Array.isArray(s.apis)))) {
      add('S02', 'error', `${sid}：必须写 apis 列表，或明确写 apis: none`, sid);
    }
    const covered = new Set<string>();
    for (const l of myLinks) {
      for (const [f, v] of parseWhen(l.when ?? '')) covered.add(`${f}=${v}`);
    }
    for (const a of apis) {
      anyApi = true;
      const pend = isPendingApi(a);
      const hasRef = hasRefOrEndpoint(a);
      const name = pend ? `待文档「${a.pending}」` : a.endpoint ? endpointBase(a.endpoint) : `ref ${a.ref}`;
      if (pend) add('S19', 'error', `${sid}：接口待文档：${a.pending}（${a.when ?? '未写 when'}）`, sid);
      else if (!hasRef) add('S03', 'error', `${sid}：apis 里有条目既没写 ref 也没写 endpoint（或写 pending: 用途）`, sid);
      else if (str(a.pending)) add('S03', 'warn', `${sid}：${name} 已有 ref / endpoint，pending 可以删掉`, sid);
      for (const ig of arr<any>(a.ignore)) {
        if (!str(ig?.reason)) add('S13', 'error', `${sid}：${name} 的 ignore ${ig?.value ?? ''} 没写原因（要带原因和出处）`, sid);
      }
      const entry = hasRef ? lookupApi(sid, a) : undefined;
      // 文档存在、但接口找不到 / 条目没写 ref：S03 已报，不再往下
      if (!entry && !pend && (!hasRef || doc)) continue;

      // S04：只对用户在 branches 里声明的字段做覆盖检查
      const branch = new Map<string, string[]>();
      const declared = new Set<string>();
      for (const b of arr<string | BranchDecl>(a.branches)) {
        const f = typeof b === 'string' ? b : isObj(b) ? String(b.field ?? '') : '';
        if (!f) continue;
        declared.add(f);
        const manual = isObj(b) && Array.isArray(b.values) && b.values.length ? b.values.map((v) => String(v)) : undefined;
        if (manual) {
          branch.set(f, manual);
          const docFd = entry?.fields.find((x) => x.name === f);
          const docVals = docFd ? valuesOf(docFd.desc) : [];
          if (docVals.length) {
            const miss = docVals.filter((x) => !manual.includes(x));
            const extra = manual.filter((x) => !docVals.includes(x));
            if (miss.length) add('S04', 'warn', `${sid}：${name} 的 ${f} 文档列出 ${miss.join('、')}，手填 values 里没有：确认后补连线或写进 ignore`, sid);
            if (extra.length) add('S04', 'warn', `${sid}：${name} 的 ${f} 手填的 ${extra.join('、')} 文档里没有`, sid);
          }
          continue;
        }
        if (!entry) { add('S19', 'error', `${sid}：${name} 的 ${f} 是分支字段，文档没到，请在 branches 写 values，或等文档`, sid); continue; }
        const fd = entry.fields.find((x) => x.name === f);
        if (!fd) {
          if (entry.fieldsKnown) add('S04', 'error', `${sid}：${name} 的 branches 声明了 ${f}，但文档返回表里没有这个字段（也没写 values）`, sid);
          else add('S04', 'error', `${sid}：${name} 的 ${f} 被声明为分支字段，但文档未给出返回字段表，也没写 values`, sid);
          continue;
        }
        const vals = valuesOf(fd.desc);
        if (vals.length === 0) { add('S04', 'error', `${sid}：${name} 的 ${f} 被声明为分支字段，但文档未列出取值，请在 branches 里写 { field: ${f}, values: [...] }`, sid); continue; }
        branch.set(f, vals);
      }
      for (const b of entry ? autoBranchFields(entry) : []) {
        if (declared.has(b.field)) continue;
        add('S04', 'info', `${sid}：${name} 的 ${b.field} 像是决定跳转（取值 ${b.values.join('、')}），如果是，在 branches 里声明`, sid);
      }
      const ignored = arr<any>(a.ignore);
      for (const [field, values] of branch) {
        for (const v of values) {
          const hit = covered.has(`${field}=${v}`) || ignored.some((ig) => String(ig?.value) === v && (!ig.field || ig.field === field)) || ignored.some((ig) => String(ig?.value) === '*' && (!ig.field || ig.field === field));
          if (!hit) {
            add('S04', 'error', v === 'null'
              ? `${sid}：${name} 的 ${field} 可能为空（null），但没有 when: ${field} 为空 的连线，也没写进 ignore`
              : `${sid}：${name} 的 ${field} 可能为 ${v}，但没有 when: ${field}=${v} 的连线，也没写进 ignore`, sid);
          }
        }
      }

      if (!entry) continue; // 待文档 / 文档缺席：S15、S16 跳过

      // S15（整段返回交给别处：ignore 里有不带 field 的 "*"，不追问字段用途）
      if (ignored.some((ig) => String(ig?.value) === '*' && !ig?.field)) { /* 跳过 S15 */ } else if (!entry.fieldsKnown) {
        add('S15', 'info', `${sid}：文档未给出 ${name} 的返回字段表，不检查返回字段用途`, sid);
      } else {
      const known = new Set<string>([...Object.keys(isObj(a.uses) ? a.uses : {}), ...declared, ...arr<string>(a.unused), ...branch.keys()]);
      const unexplained = [...new Set(responseFields(entry).filter((n) => !known.has(n) && !flowText.includes(n)))];
      if (unexplained.length) add('S15', 'warn', `${sid}：${name} 返回 ${unexplained.join('、')} 未说明用途（写进 uses，或确认不用就列进 unused）`, sid);
      }

      // S16
      if (!entry.paramsKnown) { add('S16', 'info', `${sid}：文档未给出 ${name} 的入参表（含必选 / 必填列），不检查必填入参`, sid); continue; }
      const given = isObj(a.params) ? Object.keys(a.params) : [];
      const missing = [...new Set(entry.params.filter((p) => p.required && p.name).map((p) => topName(p.name)))].filter((n) => !given.includes(n));
      if (missing.length) add('S16', 'error', `${sid}：${name} 缺少必填入参 ${missing.join('、')}，请在 params 里写清值从哪来`, sid);
    }

    // S17：工程里已有的页面
    if (isExisting(s)) checkExisting(s, myLinks);

    // S05
    const on = isObj(s.on) ? s.on : {};
    if (isExisting(s)) { checkOpen(s, sid); continue; }
    if (!on.back) add('S05', 'error', `${sid}：on.back 必填（返回时数据怎么处理）`, sid);
    if (myLinks.some((l) => /确定|确认|confirm/i.test(l.trigger ?? '')) && !on.confirm) {
      add('S05', 'error', `${sid}：有「确定」类触发的连线，on.confirm 必填`, sid);
    }
    if (myLinks.some((l) => l.action === 'push' || l.action === 'present') && !on.return_from_child) {
      add('S05', 'error', `${sid}：本页有 push / present 出去的子页，on.return_from_child 必填（keep/refresh/writeback）`, sid);
    }

    // S06
    const st = s.states ?? {};
    for (const k of ['loading', 'empty', 'error'] as const) {
      const v = st[k];
      if (str(v) && v.startsWith('默认：')) {
        add('S06', 'info', `${sid}：states.${k} 用的是默认值`, sid);
      }
    }
    if (apis.length) {
      // 有接口：都要写加载和出错；swiftui 页（多为列表）还要写空态
      const need = s.kind === 'swiftui' ? (['loading', 'empty', 'error'] as const) : (['loading', 'error'] as const);
      for (const k of need) if (!str(st[k])) add('S06', 'error', `${sid}：有接口的${s.kind === 'swiftui' ? ' swiftui ' : ''}页面必须写 states.${k}`, sid);
    }

    // S07
    for (const msg of arr<any>(s.messages)) checkMessage(msg, `${sid}：message`, sid);

    // S14
    for (const inp of arr<any>(s.inputs)) {
      if (arr<string>(inp?.rules).some((r) => /judge_on_blur/.test(String(r))) && apis.length === 0) {
        add('S14', 'error', `${sid}：输入「${inp.field}」带 judge_on_blur 会调接口，但本页没有接口`, sid);
      }
    }

    checkOpen(s, sid);
  }

  if (anyApi) {
    if (doc === undefined) add('S19', 'error', '没有配置 module.sources.api_doc，接口待文档');
    else if (doc === null) add('S19', 'error', `接口文档不存在：${ctx.apiDocPath ?? '接口文档'}`);
  }

  /** S12 未决问题 */
  function checkOpen(s: Screen, sid: string) {
    for (const o of arr<any>(s.open)) {
      const b = o?.blocks;
      const all = b === 'all';
      const list = all ? [] : Array.isArray(b) ? b : b ? [b] : [sid];
      add('S12', all ? 'error' : 'warn', `${sid} 未决：${o?.q}${all ? '（卡住：全部页面）' : `（卡住：${list.join('、')}）`}`, sid);
    }
  }

  /** S18：展示页（variant_of）：指向的主页面存在且不是展示页；when 必填；其余字段以主页面为准 */
  function checkVariant(s: Screen) {
    const sid = s.id;
    const v = s.variant_of as unknown;
    if (!str(v)) add('S18', 'error', `${sid}：variant_of 必须是主页面的 id`, sid);
    else if (v === sid) add('S18', 'error', `${sid}：不能是自己的另一种展示`, sid);
    else {
      const main = screens.find((x) => x.id === v);
      if (!main) add('S18', 'error', `${sid}：variant_of 指向的页面「${v}」不存在`, sid);
      else if (isVariant(main)) add('S18', 'error', `${sid}：「${v}」本身也是展示页，不能多层；请直接指向主页面「${String(main.variant_of)}」`, sid);
    }
    if (!str(s.when)) add('S18', 'error', `${sid}：展示页必须写 when（什么情况下显示成这样）`, sid);
    const extra = Object.keys(s).filter((k) => !VARIANT_FIELDS.includes(k) && (s as Obj)[k] !== undefined);
    for (const k of extra) add('S18', 'warn', `${sid}：展示页的 ${k} 以主页面为准，这里写了不生效`, sid);
  }

  /** S17：existing 声明完整；modify 要写清改什么；文件 / 类能在 repo 里找到；只跳转的已有页面不能有出线到新页面 */
  function checkExisting(s: Screen, myLinks: Link[]) {
    const sid = s.id;
    const e = s.existing as unknown;
    if (!isObj(e)) { add('S17', 'error', `${sid}：existing 必须是 { file, class, change }`, sid); return; }
    if (!str(e.file)) add('S17', 'error', `${sid}：existing.file 必填（从工程文件树选）`, sid);
    if (!str(e.class)) add('S17', 'error', `${sid}：existing.class 必填`, sid);
    if (!str(e.change) || !EXISTING_CHANGES.includes(e.change)) add('S17', 'error', `${sid}：existing.change 必须是 ${EXISTING_CHANGES.join(' 或 ')}（只跳转 / 要改）`, sid);
    if (e.change === 'modify' && !str(s.note)) add('S17', 'error', `${sid}：要改的已有页面要写清改什么（note）`, sid);
    if (ctx.repoExists && str(e.file)) {
      if (ctx.repoFileExists && !ctx.repoFileExists(e.file)) add('S17', 'error', `${sid}：existing.file ${e.file} 在 module.repo 里不存在`, sid);
      else if (ctx.repoFileHasType && str(e.class) && ctx.repoFileHasType(e.file, e.class) === false) {
        add('S17', 'warn', `${sid}：${e.file} 里找不到 ${/\.(h|m)$/.test(e.file) ? '@interface' : 'class / struct'} ${e.class}`, sid);
      }
    }
    if (e.change === 'none') {
      const toNew = myLinks.filter((l) => hasScreen(l.to) && !isExisting(screens.find((x) => x.id === l.to)));
      if (toNew.length) add('S17', 'warn', `${sid}：从已有页面跳到新页面（${[...new Set(toNew.map((l) => l.to))].join('、')}）要改它的代码，改为「要改」或删掉连线`, sid);
    }
  }

  function checkMessage(msg: any, where: string, screen?: string) {
    if (!isObj(msg)) return;
    if (!COMPONENTS.includes(msg.component)) add('S07', 'error', `${where} 的 component「${msg.component}」不在枚举 ${COMPONENTS.join('/')} 内`, screen);
    if (!str(msg.text)) add('S07', 'error', `${where} 的 text 不能为空（可写「按清单 T26 原文」）`, screen);
    else if (/^(见|同(?!步)|参见|参考|如上|同上)/.test(msg.text.trim()) || /^见\s*\S+\.messages/.test(msg.text.trim())) {
      add('S07', 'error', `${where} 的 text 是转述（「${msg.text}」）：写原文，或写「按清单 Txx 原文」/「接口返回的 <字段> 原文」`, screen);
    }
  }
  links.forEach((l, i) => {
    if (l.message) checkMessage(l.message, `links[${i}]（${l.from}）`, typeof l.from === 'string' ? l.from : undefined);
    // S13 deviation
    if (l.deviation !== undefined) {
      const d = l.deviation;
      const ok = typeof d === 'string' ? d.trim() !== '' : isObj(d) && str(d.reason);
      if (!ok) add('S13', 'error', `links[${i}]（${l.from}）：deviation 没写原因`, l.from);
    }
    // S10 returns.via
    if (l.returns && !str(l.returns.via)) add('S10', 'warn', `links[${i}]（${l.from}）：returns 缺 via`, l.from);
  });
  for (const f of flows) {
    for (const it of arr<any>(f.interrupts)) {
      if (it?.message) checkMessage(it.message, `flow ${f.id} interrupt ${it.id}`);
    }
  }

  // ---- S09
  for (const f of flows) {
    for (const s of arr<any>(f.state)) {
      if (!str(s?.start)) add('S09', 'error', `flow ${f.id}：state ${s?.key} 缺 start`);
      if (!str(s?.show_on)) add('S09', 'error', `flow ${f.id}：state ${s?.key} 缺 show_on`);
    }
    for (const it of arr<any>(f.interrupts)) {
      if (!str(it?.then?.action)) add('S09', 'error', `flow ${f.id}：interrupt ${it?.id} 缺 then.action`);
    }
    for (const ex of arr<any>(f.exit)) {
      if (ex?.api === undefined) continue;
      if (doc && !doc.entries.some((e) => e.endpointName === endpointBase(String(ex.api)))) {
        add('S09', 'error', `flow ${f.id}：exit.api ${ex.api} 在接口文档里找不到`);
      }
    }
  }

  // ---- S08 测试清单
  const modSkip = arr<any>(m.tests_skip);
  const allSkips: { id: string; reason?: string; where: string }[] = [
    ...modSkip.map((x) => ({ ...x, where: 'module' })),
    ...screens.flatMap((s) => arr<any>(s.tests_skip).map((x) => ({ ...x, where: s.id }))),
  ];
  for (const k of allSkips) if (!str(k.reason)) add('S13', 'error', `${k.where}：tests_skip ${k.id} 没写原因`, k.where === 'module' ? undefined : k.where);
  if (ctx.tests === null) {
    add('S08', 'error', `源文件不存在：${ctx.testsPath ?? '测试清单'}`);
  } else if (ctx.tests) {
    const mounted = new Set<string>([...expandIds(screens.flatMap((s) => arr<string>(s.tests))), ...expandIds(allSkips.map((k) => k.id))]);
    for (const t of ctx.tests) {
      if (!mounted.has(t.id)) add('S08', 'error', `${t.id}（${t.section}）没挂到任何页面的 tests，也不在 tests_skip 里：${t.text.slice(0, 40)}`);
    }
    const known = new Set(ctx.tests.map((t) => t.id));
    for (const s of screens) {
      for (const t of expandIds(arr<string>(s.tests))) if (!known.has(t)) add('S08', 'warn', `${s.id}：tests 里的 ${t} 不在清单（已按 tests_sections 过滤）中`, s.id);
    }
  }

  // ---- S10 popTo 上游
  const roots = entries.map((e) => e.to).filter(hasScreen);
  const next = (from: string) => links.filter((l) => l.from === from && (l.action === 'push' || l.action === 'present') && hasScreen(l.to)).map((l) => l.to as string);
  const reach = (starts: string[]) => {
    const seen = new Set<string>(starts);
    const q = [...starts];
    while (q.length) for (const n of next(q.shift()!)) if (!seen.has(n)) { seen.add(n); q.push(n); }
    return seen;
  };
  links.forEach((l, i) => {
    if (l.action !== 'popTo' || !hasScreen(l.to) || !hasScreen(l.from)) return;
    const fromTarget = reach([l.to as string]);
    const fromEntries = roots.length ? reach(roots) : null;
    if (!fromTarget.has(l.from) || (fromEntries && !fromEntries.has(l.to as string))) {
      add('S10', 'warn', `links[${i}]：${l.from} popTo ${l.to}，但 ${l.to} 不在 ${l.from} 的上游（沿 push/present 从入口到不了）`, l.from);
    }
  });

  // ---- S11
  for (const e of entries) {
    if (!str(e?.from)) continue;
    if (ctx.repoExists === false) { add('S11', 'info', `module.repo 不存在，跳过 ${e.from} 的查找`); continue; }
    if (!ctx.classes || !(e.from in ctx.classes)) continue;
    const r = ctx.classes[e.from];
    if (r === undefined) add('S11', 'info', `entries：查找 ${e.from} 超时（5s），未能确认`);
    else if (!r) add('S11', 'warn', `entries：在 module.repo 下找不到 ${e.from}.swift / .m`);
  }

  // ---- S21 / S22 说明条目
  checkNotes();
  function checkNotes() {
    // 页面 code 唯一
    const codeOwner = new Map<string, string>();
    for (const s of screens) {
      if (s.code === undefined || !str(s.id)) continue;
      if (!str(s.code)) { add('S01', 'error', `${s.id}：code 必须是非空字符串（文档里的页面编号）`, s.id); continue; }
      const c = s.code.trim();
      if (codeOwner.has(c)) add('S01', 'error', `页面 code 重复：${c}（${codeOwner.get(c)}、${s.id}）`, s.id);
      else codeOwner.set(c, s.id);
    }
    const rawNotes = arr<Obj>(m.notes);
    const seen = new Set<string>();
    rawNotes.forEach((n, i) => {
      if (!isObj(n)) { add('S01', 'error', `module.notes[${i}] 必须是映射`); return; }
      if (!str(n.id)) add('S01', 'error', `module.notes[${i}] 缺少 id`);
      else if (seen.has(n.id.trim())) add('S01', 'error', `说明条目 id 重复：${n.id}`);
      else seen.add(n.id.trim());
      if (n.image !== undefined && str(n.image)) {
        if (!inDrafts(n.image)) add('S01', 'warn', `说明 ${n.id}：图片不在 drafts/ 下：${n.image}`);
        else if (ctx.fileExists && !ctx.fileExists(n.image)) add('S01', 'warn', `说明 ${n.id}：图片不存在：${n.image}`);
      }
    });
    const analysis = analyzeNotes(raw as unknown as Spec);
    const head = (t: unknown) => { const x = String(t ?? '').replace(/\s+/g, ' ').trim(); return x.length > 30 ? `${x.slice(0, 30)}…` : x; };
    for (const info of analysis.notes) {
      const n = info.note as unknown as Obj;
      const id = String(n.id ?? `#${info.index}`);
      if (info.skipped) {
        const sk = n.skip as Obj;
        if (!NOTE_SKIP_KINDS.includes(sk.kind)) add('S21', 'error', `说明 ${id}：skip.kind 只能是 ${NOTE_SKIP_KINDS.join(' / ')}（本期不做 / 只是背景）`);
        if (!str(sk.reason)) add('S13', 'error', `说明 ${id}：skip 没写原因`);
        continue;
      }
      if (n.scope !== undefined && n.scope !== 'module') add('S21', 'error', `说明 ${id}：scope 只能是 module`);
      for (const sid of arr<unknown>(n.screens)) if (!hasScreen(sid)) add('S21', 'error', `说明 ${id}：screens 里的「${String(sid)}」不是已有页面`);
      for (const a of info.auto) add('S21', 'info', `说明 ${id} 提到 ${a.code}，自动关联到 ${a.screen}`, a.screen);
      if (info.unmatched.length) {
        add('S21', 'warn', `说明 ${id} 提到 ${info.unmatched.join('、')}，需求包里没有 code=${info.unmatched.join(' / ')} 的页面：多半是包外的已有页面，加一页 existing（change: modify），或把这条标「本期不做」`);
      }
      if (n.ocr === true) add('S21', 'warn', `说明 ${id} 的文字是识别出来的，还没确认（在画布里核对后改一下即可）`);
      if (!info.attached) add('S21', 'error', `说明 ${id} 没挂到任何页面：挂到页面 / 模块，或标「本期不做」「只是背景」并写原因（${head(n.text)}）`);
      // S22 落字段
      if (!info.landed) add('S22', 'error', `说明 ${id} 还没落到需求包字段（连线 / 提示 / 输入 / 状态 / 流程 / 展示 display / 计算 calc），没法结构化就写 manual（${head(n.text)}）`);
      for (const l of arr<Obj>(n.lands)) {
        if (!isObj(l) || !hasScreen(l.screen) || !['states', 'on'].includes(l.field)) add('S22', 'error', `说明 ${id}：lands 要写 { screen: 已有页面, field: states 或 on }`);
      }
    }
    for (const d of analysis.danglingMarks) add('S22', 'error', `${d.where}：note「${d.id}」不是 module.notes 里的条目`);

    // display / calc 写法
    screens.forEach((s, si) => {
      if (!str(s.id)) return;
      const sid = s.id;
      if (s.display !== undefined && !Array.isArray(s.display)) add('S22', 'error', `${sid}：display 必须是列表`, sid);
      arr<Obj>(s.display).forEach((d, i) => {
        const tag = `${sid}：display[${i}]`;
        if (!isObj(d)) { add('S22', 'error', `${tag} 必须是映射`, sid); return; }
        if (!DISPLAY_KINDS.includes(d.kind)) add('S22', 'error', `${tag} 的 kind「${String(d.kind)}」不在枚举 ${DISPLAY_KINDS.join('/')} 内`, sid);
        if (!str(d.target)) add('S22', 'error', `${tag} 缺 target（展示的是什么）`, sid);
        if (d.kind === 'default' && !str(d.value)) add('S22', 'error', `${tag} 是 default，必须写 value（默认文案）`, sid);
      });
      if (s.calc !== undefined && !Array.isArray(s.calc)) add('S22', 'error', `${sid}：calc 必须是列表`, sid);
      arr<Obj>(s.calc).forEach((c, i) => {
        const tag = `${sid}：calc[${i}]${isObj(c) && str(c.name) ? `（${c.name}）` : ''}`;
        if (!isObj(c)) { add('S22', 'error', `${tag} 必须是映射`, sid); return; }
        if (!str(c.name)) add('S22', 'error', `${tag} 缺 name`, sid);
        if (!isObj(c.inputs) || Object.keys(c.inputs).length === 0) add('S22', 'error', `${tag} 缺 inputs（写清输入）`, sid);
        if (!str(c.output)) add('S22', 'error', `${tag} 缺 output（写清输出）`, sid);
        const exs = arr<Obj>(c.examples);
        if (exs.length < 2) add('S22', 'error', `${tag} 的 examples 至少 2 个「给定 → 期望」（现在 ${exs.length} 个）`, sid);
        exs.forEach((e, k) => {
          if (!isObj(e) || !isObj(e.given) || !isObj(e.expect)) add('S22', 'error', `${tag} 的 examples[${k}] 要有 given 和 expect`, sid);
        });
      });
    });
  }

  // ---- S20 接口文档换版
  const lock = ctx.apiDocLock;
  if (lock && doc && ctx.apiDocSha && lock.sha256 !== ctx.apiDocSha) {
    out.push(...apiDocChangeFindings(diffApiDocs({ entries: lock.entries }, doc, raw)));
    out.push({ id: 'S20', level: 'info', message: `接口文档已换版（${lock.source} → ${ctx.apiDocSource ?? ctx.apiDocPath ?? '当前文档'}）：确认改完后运行 check --accept-api-doc 记下这一版` });
  }

  return out;
}

const topName = (n: string) => n.split(/[[.]/)[0];

/** S15 用的返回字段：数组响应（所有行都以 []. 开头）取 [].x 的 x；否则跳过嵌套行和 data / error.message。 */
export function responseFields(entry: ApiEntry): string[] {
  const names = entry.fields.map((f) => f.name).filter(Boolean);
  if (names.length && names.every((n) => n.startsWith('[].'))) return names.map((n) => n.slice(3)).filter((n) => !/[[.]/.test(n));
  return names.filter((n) => !/[[.]/.test(n) && n !== 'data');
}

/**
 * 由已解析的 spec 构造检查上下文（读接口文档 / 测试清单、查 entries 的类名）。
 * classMemo：画布里频繁重查时，把「在 repo 里找类名」（最慢的一步）的结果按 repo + 类名缓存起来。
 */
export function buildCheckContext(raw: unknown, specDir: string, classMemo?: Map<string, Record<string, boolean | undefined>>): CheckContext {
  const ctx: CheckContext = { fileExists: (rel) => existsSync(resolve(specDir, rel)) };
  if (isObj(raw) && isObj(raw.module)) {
    const mod = raw.module as Obj;
    const repo = str(mod.repo) ? mod.repo : undefined;
    const src = isObj(mod.sources) ? mod.sources : {};
    if (str(src.api_doc)) {
      const p = resolveSource(src.api_doc, specDir, repo);
      ctx.apiDocPath = p;
      ctx.apiDocSource = src.api_doc;
      if (existsSync(p)) {
        const text = readFileSync(p, 'utf8');
        ctx.apiDoc = parseApiDoc(text);
        ctx.apiDocSha = sha256(text);
      } else ctx.apiDoc = null;
    }
    ctx.apiDocLock = readApiDocLock(specDir);
    if (str(src.tests)) {
      const p = resolveSource(src.tests, specDir, repo);
      ctx.testsPath = p;
      ctx.tests = existsSync(p) ? filterSections(parseTests(readFileSync(p, 'utf8')), src.tests_sections) : null;
    }
    if (repo) {
      ctx.repoExists = existsSync(expandHome(repo));
      ctx.dirExists = (rel) => existsSync(resolve(expandHome(repo), rel));
      ctx.dirHasSwift = (rel) => hasSwiftIn(resolve(expandHome(repo), rel));
      ctx.repoFileExists = (rel) => { const p = safeRepoPath(repo, rel); return !!p && existsSync(p); };
      ctx.repoFileHasType = (rel, name) => {
        const p = safeRepoPath(repo, rel);
        if (!p) return undefined;
        try { return extractTypeNames(rel, readFileSync(p, 'utf8'))?.includes(name); } catch { return undefined; }
      };
      const names = arr<Obj>(mod.entries).map((e) => e?.from).filter(str);
      if (ctx.repoExists && names.length) {
        const key = `${repo}|${names.join(',')}`;
        const hit = classMemo?.get(key);
        if (hit) ctx.classes = hit;
        else {
          ctx.classes = findClasses(repo, names);
          if (classMemo && !Object.values(ctx.classes).includes(undefined)) classMemo.set(key, ctx.classes);
        }
      }
    }
  }
  return ctx;
}

function hasSwiftIn(dir: string, depth = 0): boolean {
  if (depth > 8) return false;
  let ents;
  try { ents = readdirSync(dir, { withFileTypes: true }); } catch { return false; }
  for (const e of ents) {
    if (e.isFile() && e.name.endsWith('.swift')) return true;
    if (e.isDirectory() && !e.name.startsWith('.') && hasSwiftIn(resolve(dir, e.name), depth + 1)) return true;
  }
  return false;
}

function loadCheckInput(specPath: string): { raw?: unknown; ctx: CheckContext; specDir: string; loadError?: string } {
  let loaded;
  try {
    loaded = loadSpecFile(specPath);
  } catch (e) {
    if (e instanceof SpecLoadError) return { ctx: {}, specDir: resolve(expandHome(specPath), '..'), loadError: e.message };
    throw e;
  }
  const { raw, specDir } = loaded;
  return { raw, ctx: buildCheckContext(raw, specDir), specDir };
}

/** 完整流程：读 spec.yaml 与它引用的文档，跑全部检查。 */
export function checkSpecFile(specPath: string, opts: CheckOptions = {}): { findings: Finding[]; specDir: string } {
  const { raw, ctx, specDir, loadError } = loadCheckInput(specPath);
  if (loadError) return { findings: applyGate([{ id: 'S01', level: 'error', message: loadError }], opts.gate ?? 'accept'), specDir };
  return { findings: checkSpec(raw, ctx, opts), specDir };
}

/** 一次读文件、查类名，三个门各出一份结果（GUI 取数用，避免重复扫 repo）。 */
export function checkSpecFileGates(specPath: string): { findings: Record<Gate, Finding[]>; specDir: string } {
  const { raw, ctx, specDir, loadError } = loadCheckInput(specPath);
  const out = {} as Record<Gate, Finding[]>;
  for (const g of GATES) {
    out[g] = loadError ? applyGate([{ id: 'S01', level: 'error', message: loadError }], g) : checkSpec(raw, ctx, { gate: g });
  }
  return { findings: out, specDir };
}
