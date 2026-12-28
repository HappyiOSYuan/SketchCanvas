import { relative, resolve } from 'node:path';
import { findEntry, valuesOf } from './apidoc.js';
import { arr, isObj, jsonSafe } from './util.js';
import type { Obj } from './util.js';
import type { ApiDoc } from './apidoc.js';
import { parseWhen } from './check.js';
import { expandHome } from './load.js';
import { analyzeNotes } from './notes.js';
import type { NoteInfo } from './notes.js';
import { expandIds } from './tests.js';
import type { TestItem } from './tests.js';
import type { TestSuggestion } from './suggest.js';
import type { ApiRef, BranchDecl, Finding, Flow, Link, Message, Screen, Spec } from './types.js';
import { isPendingApi, kindLabel } from './types.js';

/** 写进计划和命令里的绝对路径：win32 一律用 /（反斜杠在 markdown 和 Git Bash 里会被吃掉）；其他平台原样。 */
export const slashPath = (p: string, platform: NodeJS.Platform = process.platform) => (platform === 'win32' ? p.replaceAll('\\', '/') : p);
const abs = (...parts: string[]) => slashPath(resolve(...parts));
/** 包内文件（草稿图、附图）写进计划的路径 */
const pkgFile = (ctx: PlanContext, p: string) => {
  const dir = ctx.specDir ?? '.';
  return ctx.portable ? slashPath(relative(resolve(dir), resolve(dir, p))) : abs(dir, p);
};

export interface PlanContext {
  apiDoc?: ApiDoc | null;
  tests?: TestItem[] | null;
  /** 已存在的类名（GF<prefix><id>ViewController 找到了的页面类名，如 GFXMainInput）；缺省 = 都不存在 */
  existing?: Set<string> | string[];
  /** spec.yaml 所在目录，用于草稿图绝对路径 */
  specDir?: string;
  /** 就绪检查结果计数 */
  errors?: number;
  warns?: number;
  /** code 门的 error（按页面分组写进 plan.md） */
  codeQuestions?: Finding[];
  /** accept 门里 S08 的 error 条数 */
  acceptS08?: number;
  suggestions?: TestSuggestion[];
  /** 测试用例条数（plan-cli 生成 tests.json 后传入） */
  testCount?: { cases: number; manual: number };
  /** 不依赖本仓库和脚本的流程（给只装了应用的人）：不给骨架脚本，包内文件用相对需求包目录的路径 */
  portable?: boolean;
}

export interface Plan { planMd: string; screens: Record<string, string> }

/** 生成模块骨架的脚本名（在 repo 的 Tools/ 下）；用环境变量 SC_SKELETON_SCRIPT 改成你工程里的脚本。 */
const GENERATOR = process.env.SC_SKELETON_SCRIPT || 'new_module_swift.sh';

/** 工程里已有的页面 = 声明了 existing 的页面；类名取 existing.class，其余 GF + prefix + id */
export const isExistingScreen = (s: Screen | undefined): s is Screen & { existing: NonNullable<Screen['existing']> } =>
  !!s && typeof s.existing === 'object' && s.existing !== null;
/** 展示页 = 声明了 variant_of 的页面：某页的另一种展示，不是新类 */
export const isVariantScreen = (s: Screen | undefined): s is Screen & { variant_of: string } =>
  !!s && typeof s.variant_of === 'string' && s.variant_of.trim() !== '';
/** 展示页 → 主页面 id（主页面不存在或本身不是展示页就原样返回） */
export const mainIdOf = (spec: Spec, id: string): string => {
  const s = spec.screens.find((x) => x.id === id);
  return isVariantScreen(s) && spec.screens.some((x) => x.id === s.variant_of) ? s.variant_of : id;
};
const variantsOf = (spec: Spec, id: string) => spec.screens.filter((x) => isVariantScreen(x) && x.variant_of === id);
export const className = (spec: Spec, rawId: string): string => {
  const id = mainIdOf(spec, rawId);
  const s = spec.screens.find((x) => x.id === id);
  return isExistingScreen(s) && s.existing.class ? s.existing.class : `GF${spec.module.prefix}${id}`;
};
const changeText = (s: Screen & { existing: NonNullable<Screen['existing']> }) =>
  s.existing.change === 'modify' ? `要改：${s.note ?? '（未写）'}` : '只跳转';
const dash = (s: string | undefined) => (s && String(s).trim() !== '' ? s : '无');

function fmt(v: unknown): string {
  if (v === null || v === undefined) return '';
  if (typeof v === 'string') return v;
  if (typeof v === 'number' || typeof v === 'boolean') return String(v);
  if (Array.isArray(v)) return v.map(fmt).join('、');
  if (typeof v === 'object') return Object.entries(v as Record<string, unknown>).map(([k, x]) => `${k}: ${fmt(x)}`).join('；');
  return String(v);
}

/** 多行文本放进围栏块，保留原文换行。 */
function fenced(text: string, indent = ''): string[] {
  return [`${indent}\`\`\``, ...text.split('\n').map((l) => `${indent}${l}`), `${indent}\`\`\``];
}

function msgLines(m: Message | undefined, indent = ''): string[] {
  if (!m) return [];
  const text = String(m.text ?? '');
  if (text.includes('\n')) return [`${indent}- 提示组件：${m.component}，原文：`, ...fenced(text, indent + '  ')];
  return [`${indent}- 提示组件：${m.component}，原文：${text}`];
}


const oneLine = (t: unknown, n = 30) => { const x = String(t ?? '').replace(/\s+/g, ' ').trim(); return x.length > n ? `${x.slice(0, n)}…` : x; };

/** 条目落到了哪里（标记它的字段 / lands / manual） */
function landText(n: NoteInfo): string {
  const parts: string[] = [];
  if (n.marks.length) parts.push(n.marks.map((m) => m.where).join('、'));
  for (const l of n.lands) parts.push(`${l.screen}.${l.field}（lands）`);
  if (n.manual) parts.push(`人工检查：${n.note.manual}`);
  return parts.length ? parts.join('；') : '未落字段（停点 1 问）';
}

/** 挂到本页（含自动关联、含 scope: module）的说明条目；展示页的归属算主页面 */
function notesFor(spec: Spec, id: string): NoteInfo[] {
  return analyzeNotes(spec).notes.filter((n) => {
    if (n.skipped) return false;
    if (n.moduleScope) return true;
    return [...n.explicit, ...n.auto.map((a) => a.screen)].some((sid) => mainIdOf(spec, sid) === id);
  });
}

function notesSection(spec: Spec, id: string, ctx: PlanContext): string[] {
  const ns = notesFor(spec, id);
  if (!ns.length) return [];
  const out: string[] = ['## 需求说明（来自说明图）', '', '下面是需求文档里的说明原文（文字来自说明图），按原文实现，不要转述：', ''];
  for (const n of ns) {
    out.push(`### ${n.note.id}`, '');
    const meta: string[] = [];
    if (n.note.image) meta.push(`图片：${pkgFile(ctx, n.note.image)}`);
    if (n.moduleScope) meta.push('范围：整个模块');
    if (meta.length) out.push(meta.join('｜'), '');
    if (n.note.ocr === true) out.push('识别未确认：这段文字是识别出来的，和图对不上时以图为准并告诉用户', '');
    out.push(...fenced(String(n.note.text ?? '')), '');
    out.push(`落到：${landText(n)}`, '');
  }
  return out;
}

function exampleText(e: { given?: unknown; expect?: unknown }): string {
  return `${fmt(e?.given)} → ${fmt(e?.expect)}`;
}

function displayCalcSections(spec: Spec, s: Screen): string[] {
  const out: string[] = [];
  const mine = [s, ...variantsOf(spec, s.id)];
  const disp = mine.flatMap((x) => arr<NonNullable<Screen['display']>[number]>(x.display).map((d) => ({ d, v: x.id !== s.id ? x.id : undefined })));
  if (disp.length) {
    out.push('## 展示规则 display', '');
    for (const { d, v } of disp) {
      out.push(`- ${d.kind}：${d.target}${v ? `（展示 ${v}）` : ''}${d.value !== undefined ? `｜默认文案：${d.value}` : ''}${d.rule ? `｜规则：${d.rule}` : ''}${d.note ? `｜说明：${fmt(d.note)}` : ''}`);
      for (const e of arr<{ given?: unknown; expect?: unknown }>(d.examples)) out.push(`  - 例：${exampleText(e)}`);
    }
    out.push('');
  }
  const calc = arr<NonNullable<Screen['calc']>[number]>(s.calc);
  if (calc.length) {
    out.push('## 计算 calc（实现成 Logic 里的纯函数）', '');
    for (const c of calc) {
      out.push(`### ${c.name}${c.note ? `（说明 ${fmt(c.note)}）` : ''}`, '');
      out.push(`- inputs：${Object.entries(c.inputs ?? {}).map(([k, v]) => `${k}（${fmt(v)}）`).join('；')}`);
      out.push(`- output：${c.output}`);
      if (c.rule) out.push(`- rule：${c.rule}`);
      out.push('- examples：');
      for (const e of arr<{ given?: unknown; expect?: unknown }>(c.examples)) out.push(`  - ${exampleText(e)}`);
      out.push('');
    }
  }
  return out;
}

function notesOverview(spec: Spec): string[] {
  const a = analyzeNotes(spec);
  if (!a.notes.length) return [];
  const out: string[] = ['## 说明条目', ''];
  const live = a.notes.filter((n) => !n.skipped);
  const idOf = (n: NoteInfo) => String(n.note.id ?? `#${n.index}`);
  out.push(`- 总数：${a.notes.length}（要落字段 ${live.length}，跳过 ${a.notes.length - live.length}）`);
  const unattached = live.filter((n) => !n.attached);
  out.push(`- 未挂（S21）：${unattached.length ? unattached.map((n) => `${idOf(n)}（${oneLine(n.note.text)}）`).join('；') : '无'}`);
  const unlanded = live.filter((n) => !n.landed);
  out.push(`- 未落字段（S22，停点 1 起草落法问用户）：${unlanded.length ? unlanded.map((n) => `${idOf(n)}（${oneLine(n.note.text)}）`).join('；') : '无'}`);
  const skipped = a.notes.filter((n) => n.skipped);
  out.push(`- 跳过（skip）：${skipped.length ? skipped.map((n) => `${idOf(n)}：${n.note.skip?.kind === 'background' ? '只是背景' : '本期不做'}，${n.note.skip?.reason ?? '（未写原因）'}`).join('；') : '无'}`);
  const um = live.filter((n) => n.unmatched.length);
  out.push(`- 编号对不上页面：${um.length ? um.map((n) => `${idOf(n)} 提到 ${n.unmatched.join('、')}`).join('；') : '无'}`);
  const ocr = live.filter((n) => n.note.ocr === true);
  if (ocr.length) out.push(`- 识别未确认：${ocr.map(idOf).join('、')}`);
  const man = live.filter((n) => n.manual);
  if (man.length) out.push(`- 人工检查（进停点 2 验收清单）：${man.map((n) => `${idOf(n)}：${n.note.manual}`).join('；')}`);
  out.push('');
  return out;
}

function apis(s: Screen): ApiRef[] { return Array.isArray(s.apis) ? s.apis : []; }

function linkTarget(l: Link, spec?: Spec): string {
  if (!l.to) return l.action;
  const v = spec?.screens.find((x) => x.id === l.to);
  if (spec && isVariantScreen(v) && mainIdOf(spec, l.to) !== l.to) return `${l.action} ${v.variant_of}（以「${v.when ?? ''}」展示）`;
  return `${l.action} ${l.to}`;
}

function deviationText(d: Link['deviation']): string {
  if (!d) return '';
  if (typeof d === 'string') return d;
  return [d.text, d.reason && `原因：${d.reason}`, d.source && `出处：${d.source}`].filter(Boolean).join('；');
}

function linkLines(l: Link, indent = '', spec?: Spec): string[] {
  const out = [`${indent}- 触发：${l.trigger}｜条件：${dash(l.when)}｜动作：${linkTarget(l, spec)}${l.present_style ? `（${l.present_style}）` : ''}`];
  if (l.pass && Object.keys(l.pass).length) out.push(`${indent}  - 传参：${Object.entries(l.pass).map(([k, v]) => `${k} → ${fmt(v)}`).join('；')}`);
  if (l.returns) out.push(`${indent}  - 回传：via ${l.returns.via ?? '（未写）'}，data ${l.returns.data ?? '（未写）'}`);
  if (l.message) out.push(...msgLines(l.message, indent + '  '));
  if (l.deviation) out.push(`${indent}  - 偏离：${deviationText(l.deviation)}`);
  return out;
}

/** 入边：以本页（或它的某种展示）为 to 的连线。 */
function inLinks(spec: Spec, id: string): Link[] {
  return arr<Link>(spec.links).filter((l) => l.to !== undefined && mainIdOf(spec, l.to) === id);
}
/** 入边末尾的说明：连线指向的是某种展示 */
const inVariantTag = (spec: Spec, l: Link, id: string): string => {
  const v = spec.screens.find((x) => x.id === l.to);
  return l.to !== id && isVariantScreen(v) ? `｜以展示「${v.id}」出现（${v.when ?? ''}）` : '';
};

/** 「多种展示」小节：每种一行 + 进入这种展示的连线 + 展示页连出的线 */
function variantLines(spec: Spec, id: string, ctx: PlanContext): string[] {
  const vs = variantsOf(spec, id);
  if (!vs.length) return [];
  const out: string[] = ['## 多种展示', '', `这页有 ${vs.length + 1} 种展示（同一个类、同一个文件）：在 ${id} 里按下面的 when 分支显示，不要为展示新建类。`, ''];
  for (const v of vs) {
    const draft = v.draft && v.draft !== 'none' ? `图 ${pkgFile(ctx, v.draft)}` : '无图';
    out.push(`- ${v.id}：${v.when ?? '（未写）'}，${draft}`);
    if (v.note) out.push(`  - 和主页面的差异：${v.note}`);
    for (const a of arr<string>(v.attachments)) out.push(`  - 附图：${pkgFile(ctx, a)}`);
    const pr = [...arr<string>(v.prompts?.do).map((x) => `do：${x}`), ...arr<string>(v.prompts?.dont).map((x) => `dont：${x}`)];
    for (const x of pr) out.push(`  - ${x}`);
    for (const m of arr<{ when?: string; component: string; text: string }>(v.messages)) out.push(`  - 提示：${dash(m.when)}｜${m.component}｜${String(m.text ?? '').replace(/\n/g, '\\n')}`);
    for (const l of arr<Link>(spec.links).filter((x) => x.to === v.id)) out.push(`  - 进入：来自 ${l.from}｜触发：${l.trigger}｜条件：${dash(l.when)}｜动作：${l.action}`);
    for (const l of arr<Link>(spec.links).filter((x) => x.from === v.id)) out.push(`  - 在这种展示下的出线：${linkLines(l, '', spec)[0].slice(2)}`);
  }
  out.push('');
  return out;
}

/** 执行顺序：入口 to → 沿 push/present 连线按层广度优先；返回 [可达顺序, 不可达]。 */
export function executionOrder(spec: Spec): { reachable: string[]; unreachable: string[] } {
  const ids = spec.screens.filter((s) => !isVariantScreen(s)).map((s) => s.id);
  const m = (id: string) => mainIdOf(spec, id);
  const idx = new Map(ids.map((id, i) => [id, i]));
  const byIdx = (xs: Iterable<string>) => [...new Set(xs)].filter((x) => idx.has(x)).sort((a, b) => idx.get(a)! - idx.get(b)!);
  const seen = new Set<string>();
  const reachable: string[] = [];
  let frontier = byIdx(arr<{ to: string }>(spec.module.entries).map((e) => m(e.to)));
  while (frontier.length) {
    const next: string[] = [];
    for (const id of frontier) {
      if (seen.has(id)) continue;
      seen.add(id);
      reachable.push(id);
    }
    for (const id of frontier) {
      for (const l of arr<Link>(spec.links)) {
        if (m(l.from) === id && l.to && (l.action === 'push' || l.action === 'present') && !seen.has(m(l.to))) next.push(m(l.to));
      }
    }
    frontier = byIdx(next).filter((x) => !seen.has(x));
  }
  return { reachable, unreachable: ids.filter((id) => !seen.has(id)) };
}

function testLine(id: string, tests?: TestItem[] | null): string {
  const t = tests?.find((x) => x.id === id);
  return t ? `${id}${t.ref ? ` [${t.ref}]` : ''} ${t.text}` : id;
}

function skipLines(items: { id: string; reason?: string }[] | undefined): string[] {
  return arr<{ id: string; reason?: string }>(items).map((t) => `- 跳过 ${t.id}：${t.reason ?? '（未写原因）'}`);
}

function stepDeps(spec: Spec, id: string): string {
  const parts: string[] = [];
  for (const e of arr<{ from: string; trigger?: string; to: string }>(spec.module.entries)) {
    if (mainIdOf(spec, e.to) === id) parts.push(`入口 ${e.from}（${dash(e.trigger)}）`);
  }
  for (const l of inLinks(spec, id)) parts.push(`来自 ${l.from}（${l.trigger}${l.when ? `，${l.when}` : ''}；${l.action}）`);
  return parts.length ? parts.join('；') : '无';
}

/** 工程里已有的页面：none 一行说明；modify 写改动说明 + 连线，不写新建页面才有的章节。 */
function existingMd(spec: Spec, s: Screen & { existing: NonNullable<Screen['existing']> }, ctx: PlanContext): string {
  const e = s.existing;
  const out: string[] = [`# ${s.id}（${e.class}，工程里已有）`, ''];
  out.push(`文件：${e.file}`, '');
  if (e.change !== 'modify') {
    out.push('只跳转，不改它的代码：一行都不要动这个文件。其他页面跳到它时用 ' + e.class + '。', '');
  } else {
    out.push('共用页面：停点 1 前不改代码；停点 1 列出要改的文件和改动点，用户确认后才改。', '');
    out.push('## 要改什么', '', s.note ?? '（未写）', '');
  }
  if (s.draft && s.draft !== 'none') out.push(`参考截图：${pkgFile(ctx, s.draft)}`, '');
  const att = arr<string>(s.attachments).map((a) => pkgFile(ctx, a));
  if (att.length) out.push(`附图：${att.join('、')}（需求说明截图，按图里文字理解）`, '');
  const outLinks = arr<Link>(spec.links).filter((l) => l.from === s.id);
  out.push('## 出边', '');
  if (!outLinks.length) out.push('- 无');
  for (const l of outLinks) out.push(...linkLines(l, '', spec));
  out.push('');
  out.push('## 入边', '');
  const ins = inLinks(spec, s.id);
  if (!ins.length) out.push('- 无');
  for (const l of ins) out.push(`- 来自 ${l.from}｜触发：${l.trigger}｜条件：${dash(l.when)}｜动作：${l.action}${inVariantTag(spec, l, s.id)}`);
  out.push('');
  out.push(...variantLines(spec, s.id, ctx));
  out.push(...notesSection(spec, s.id, ctx));
  return out.join('\n');
}

function screenMd(spec: Spec, s: Screen, ctx: PlanContext): string {
  if (isExistingScreen(s)) return existingMd(spec, s, ctx);
  const out: string[] = [];
  const draft = s.draft === 'none' || !s.draft ? '无草稿图' : pkgFile(ctx, s.draft);
  out.push(`# ${s.id}（${className(spec, s.id)}）`, '');
  out.push(`导航标题：${s.title || spec.module.name}｜kind：${s.kind}（${kindLabel(s.kind)}）｜design：${s.design}｜草稿图：${draft}`, '');
  if (s.note) out.push(`备注：${s.note}`, '');
  const att = arr<string>(s.attachments).map((a) => pkgFile(ctx, a));
  if (att.length) out.push(`附图：${att.join('、')}（需求说明截图，按图里文字理解）`, '');

  out.push('## 提示词', '');
  const doList = arr<string>(s.prompts?.do);
  const dontList = arr<string>(s.prompts?.dont);
  out.push('do：');
  out.push(...(doList.length ? doList.map((x) => `- ${x}`) : ['- 无']));
  out.push('dont：');
  out.push(...(dontList.length ? dontList.map((x) => `- ${x}`) : ['- 无']), '');

  out.push('## 接口', '');
  const as = apis(s);
  if (as.length === 0) out.push('无接口', '');
  const outLinks = arr<Link>(spec.links).filter((l) => l.from === s.id);
  for (const a of as) {
    if (isPendingApi(a)) {
      out.push(`### 待文档：${a.pending}`, '', `待文档：${a.pending}（${dash(a.when)}）——骨架和界面先做，Interactor 里的请求等文档到了再写`, '');
      const pb = arr<string | BranchDecl>(a.branches).map((b) => (typeof b === 'string' ? b : `${b?.field}${b?.values?.length ? `（手填取值：${b.values.map((v) => String(v)).join('、')}）` : ''}`));
      if (pb.length) out.push(`- 分支字段：${pb.join('；')}`, '');
      continue;
    }
    const lk = ctx.apiDoc ? findEntry(ctx.apiDoc, a.ref, a.endpoint) : { entry: undefined };
    const entry = lk.entry;
    out.push(`### ${a.endpoint ?? entry?.endpointName ?? '（未写 endpoint）'}（ref ${a.ref ?? '未写'}）`, '');
    out.push(`- 请求方式：${entry?.method || '未知'}`);
    out.push(`- when：${dash(a.when)}`);
    out.push(`- params：${a.params && Object.keys(a.params).length ? Object.entries(a.params).map(([k, v]) => `${k} → ${fmt(v)}`).join('；') : '无'}`);
    const uses = a.uses && Object.keys(a.uses).length ? Object.entries(a.uses) : [];
    out.push('- uses：');
    out.push(...(uses.length ? uses.map(([k, v]) => `  - ${k} → ${fmt(v)}`) : ['  - 无']));
    out.push(`- unused：${arr<string>(a.unused).length ? arr<string>(a.unused).join('、') : '无'}`);
    const branches = arr<string | BranchDecl>(a.branches).map((b) => (typeof b === 'string' ? { field: b } : { field: String(b?.field ?? ''), values: b?.values?.map((v) => String(v)) })).filter((b) => b.field);
    if (branches.length) {
      out.push('- branches：');
      for (const { field, values: manual } of branches) {
        const doc = entry?.fields.find((f) => f.name === field);
        const ignores = arr<{ value: string; field?: string; reason?: string }>(a.ignore).filter((i) => !i.field || i.field === field);
        const linkVals = new Map<string, Link[]>();
        for (const l of outLinks) {
          for (const [f, v] of parseWhen(l.when ?? '')) {
            if (f !== field) continue;
            if (!linkVals.has(v)) linkVals.set(v, []);
            linkVals.get(v)!.push(l);
          }
        }
        const values = [...new Set([
          ...(manual?.length ? manual : doc ? valuesOf(doc.desc) : []),
          ...linkVals.keys(),
          ...ignores.map((i) => String(i.value)),
        ])];
        for (const v of values) {
          const ls = linkVals.get(v) ?? [];
          const ig = ignores.find((i) => String(i.value) === v) ?? ignores.find((i) => String(i.value) === '*');
          const parts: string[] = [];
          for (const l of ls) parts.push(`${linkTarget(l)}（触发：${l.trigger}）`);
          if (!ls.length && ig) parts.push(`忽略：${ig.reason ?? '（未写原因）'}`);
          if (!parts.length) parts.push('无连线、未忽略');
          out.push(`  - ${field}=${v} → ${parts.join('；')}`);
        }
        const star = ignores.find((i) => String(i.value) === '*');
        if (star && !values.includes('*')) out.push(`  - ${field}=* → 忽略：${star.reason ?? '（未写原因）'}`);
      }
    }
    out.push('');
  }

  out.push('## 输入规则', '');
  const inputs = arr<{ field: string; rules?: string[] }>(s.inputs);
  out.push(...(inputs.length ? inputs.map((i) => `- ${i.field}：${arr<string>(i.rules).join('、') || '无'}`) : ['- 无']), '');

  out.push(...displayCalcSections(spec, s));

  out.push('## 提示', '');
  const msgs = arr<{ when?: string; component: string; text: string }>(s.messages);
  if (!msgs.length) out.push('- 无');
  for (const m of msgs) {
    out.push(`- 时机：${dash(m.when)}｜组件：${m.component}`);
    const text = String(m.text ?? '');
    if (text.includes('\n')) { out.push('  原文：', ...fenced(text, '  ')); } else out.push(`  原文：${text}`);
  }
  out.push('');

  out.push('## states', '');
  const st = s.states ?? {};
  out.push(`- loading：${dash(st.loading)}`, `- empty：${dash(st.empty)}`, `- error：${dash(st.error)}`, '');

  out.push('## 返回行为 on', '');
  const on = Object.entries(s.on ?? {});
  out.push(...(on.length ? on.map(([k, v]) => `- ${k}：${fmt(v)}`) : ['- 无']), '');

  out.push('## 出边', '');
  if (!outLinks.length) out.push('- 无');
  for (const l of outLinks) out.push(...linkLines(l, '', spec));
  out.push('');

  out.push('## 入边', '');
  const entriesIn = arr<{ from: string; trigger?: string; to: string; action?: string }>(spec.module.entries).filter((e) => mainIdOf(spec, e.to) === s.id);
  const ins = inLinks(spec, s.id);
  if (!entriesIn.length && !ins.length) out.push('- 无');
  for (const e of entriesIn) out.push(`- 入口：${e.from}｜触发：${dash(e.trigger)}｜动作：${dash(e.action)}`);
  for (const l of ins) {
    out.push(`- 来自 ${l.from}｜触发：${l.trigger}｜条件：${dash(l.when)}｜动作：${l.action}${inVariantTag(spec, l, s.id)}`);
    if (l.pass && Object.keys(l.pass).length) out.push(`  - 本页接收参数：${Object.entries(l.pass).map(([k, v]) => `${k} → ${fmt(v)}`).join('；')}`);
    if (l.returns) out.push(`  - 回传：via ${l.returns.via ?? '（未写）'}，data ${l.returns.data ?? '（未写）'}`);
  }
  out.push('');

  out.push(...variantLines(spec, s.id, ctx));

  out.push('## 所属流程', '');
  const flows = arr<Flow>(spec.flows).filter((f) => arr<string>(f.screens).includes(s.id));
  if (!flows.length) out.push('- 无');
  for (const f of flows) {
    out.push(`- 流程 ${f.id}${f.name ? `（${f.name}）` : ''}`);
    for (const st2 of arr<NonNullable<Flow['state']>[number]>(f.state)) {
      out.push(`  - 共享状态 ${st2.key}：show_on：${dash(st2.show_on)}${st2.rule ? `；rule：${st2.rule}` : ''}`);
    }
    for (const it of arr<NonNullable<Flow['interrupts']>[number]>(f.interrupts)) {
      out.push(`  - 中断 ${it.id}：when：${dash(it.when)}；then：${fmt(it.then)}`);
      if (it.message) out.push(...msgLines(it.message, '    '));
    }
    for (const ex of arr<NonNullable<Flow['exit']>[number]>(f.exit)) {
      out.push(`  - 退出：${dash(ex.trigger)}${ex.api ? `；api：${ex.api}` : ''}`);
    }
  }
  out.push('');

  out.push(...notesSection(spec, s.id, ctx));

  out.push('## 测试条目', '');
  const ids = expandIds(arr<string>(s.tests));
  out.push(...(ids.length ? ids.map((id) => `- ${testLine(id, ctx.tests)}`) : ['- 无']));
  out.push(...skipLines(s.tests_skip), '');

  out.push('## 未决', '');
  const open = arr<{ q: string; blocks?: string[] | string }>(s.open);
  out.push(...(open.length ? open.map((o) => `- ${o.q}${o.blocks ? `（卡住：${fmt(o.blocks)}）` : ''}`) : ['- 无']), '');
  return out.join('\n');
}

const objs = (v: unknown): Obj[] => arr(v).filter(isObj);
const strs = (v: unknown): string[] => arr(v).filter((x): x is string => typeof x === 'string');
const textOr = <T>(v: unknown, other: T): string | T => (typeof v === 'string' ? v : other);

/** 把任意形状的 spec 收拾成生成计划时能安全读取的样子；格式正确的内容原样保留。 */
export function planInput(input: unknown): Spec {
  const safe = jsonSafe(input);
  const sp: Obj = isObj(safe) ? safe : {};
  const m: Obj = isObj(sp.module) ? sp.module : {};
  const api = (a: Obj) => ({
    ...a,
    ignore: objs(a.ignore),
    branches: arr(a.branches).filter((b) => typeof b === 'string' || isObj(b)).map((b) => (isObj(b) ? { ...b, values: Array.isArray(b.values) ? b.values : undefined } : b)),
  });
  const screen = (s: Obj) => ({
    ...s,
    apis: Array.isArray(s.apis) ? objs(s.apis).map(api) : s.apis,
    dir: textOr(s.dir, undefined),
    draft: textOr(s.draft, undefined),
    attachments: strs(s.attachments),
    inputs: objs(s.inputs),
    messages: objs(s.messages),
    display: objs(s.display),
    calc: objs(s.calc),
    open: objs(s.open),
    tests_skip: objs(s.tests_skip),
  });
  return {
    ...sp,
    module: {
      ...m,
      name: textOr(m.name, String(m.name ?? '')),
      repo: textOr(m.repo, ''),
      dir: textOr(m.dir, ''),
      prefix: textOr(m.prefix, String(m.prefix ?? '')),
      overviews: strs(m.overviews),
      entries: objs(m.entries),
      tests_skip: objs(m.tests_skip),
      notes: objs(m.notes).map((n) => ({ ...n, image: textOr(n.image, undefined) })),
    },
    screens: objs(sp.screens).map(screen),
    links: objs(sp.links),
    flows: objs(sp.flows).map((f) => ({ ...f, state: objs(f.state), interrupts: objs(f.interrupts), exit: objs(f.exit) })),
    decisions: objs(sp.decisions),
  } as unknown as Spec;
}

export function buildPlan(input: Spec, ctx: PlanContext = {}): Plan {
  const spec = planInput(input);
  const m = spec.module;
  const existing = new Set(ctx.existing ?? []);
  const errors = ctx.errors ?? 0;
  const warns = ctx.warns ?? 0;
  const linkCount = arr<Link>(spec.links).length;
  const p: string[] = [];
  p.push(`# 执行计划：${m.name}`, '');

  p.push('## 1. 概况', '');
  if (errors > 0) p.push(`未就绪：${errors} 个 error，见 report.md`, '');
  p.push(`- 模块名：${m.name}`, `- repo：${m.repo}`, `- dir：${m.dir}`, `- 页面数：${spec.screens.filter((s) => !isVariantScreen(s)).length}${spec.screens.some(isVariantScreen) ? `（另有 ${spec.screens.filter(isVariantScreen).length} 个是某页的另一种展示，不单独建类）` : ''}`, `- 连线数：${linkCount}`, `- 就绪检查：${errors} 个 error，${warns} 个 warn`);
  const ovs = arr<string>(m.overviews).map((a) => pkgFile(ctx, a));
  if (ovs.length) p.push(`- 总览图：${ovs.join('、')}（只作参考，以 spec 为准）`);
  p.push('');

  const pendings = spec.screens.filter((s) => !isVariantScreen(s)).flatMap((s) => apis(s).filter(isPendingApi).map((a) => `- ${s.id}：${a.pending}（${dash(a.when)}）`));
  if (pendings.length) {
    p.push('## 接口待文档', '', '这些页面先做骨架和界面，Interactor 里的请求等文档到了再写：', '', ...pendings, '');
  }

  p.push(ctx.portable ? '## 2. 骨架' : '## 2. 骨架命令', '');
  const repoAbs = expandHome(m.repo);
  const todo = spec.screens.filter((s) => !isExistingScreen(s) && !isVariantScreen(s) && !existing.has(className(spec, s.id)));
  if (todo.length === 0) p.push('无需生成', '');
  else {
    const groups = new Map<string, Screen[]>();
    for (const s of todo) {
      const d = s.dir ?? m.dir;
      if (!groups.has(d)) groups.set(d, []);
      groups.get(d)!.push(s);
    }
    if (ctx.portable) {
      p.push('照工程里最像的现有 Swift 模块建文件，见 ai/AI_FLOW.md 第 2 步。要建的类和所在目录（相对 repo）：', '');
      for (const [d, ss] of groups) p.push(`- ${slashPath(d)}：${ss.map((s) => className(spec, s.id)).join('、')}`);
      p.push('');
    } else {
      p.push('在 repo 根目录执行：', '', '```');
      for (const [d, ss] of groups) p.push(`Tools/${GENERATOR} ${ss.map((s) => m.prefix + s.id).join(',')} ${abs(repoAbs, d)}`);
      p.push('```', '');
    }
  }
  p.push('类名：');
  for (const s of spec.screens.filter((x) => !isVariantScreen(x))) p.push(`- ${className(spec, s.id)}${isExistingScreen(s) ? '（工程里已有，不新建）' : existing.has(className(spec, s.id)) ? '（已存在，跳过）' : ''}`);
  p.push('', ctx.portable ? '提醒：新文件要加进 Xcode 工程。' : '提醒：脚本不改 pbxproj，需要手动加；新文件要 svn add。', '');
  const shared = spec.screens.filter(isExistingScreen);
  if (shared.length) {
    p.push('## 2a. 工程里已有的页面', '');
    p.push(`这些页面不新建、不进骨架${ctx.portable ? '' : '命令'}；跳到它们的地方直接用它们的类。「要改」的是共用页面：停点 1 前不改代码，停点 1 列出要改的文件和改动点，用户确认后才改；「只跳转」的一行都不改。`, '');
    for (const s of shared) p.push(`- ${s.id} → ${s.existing.class}（${s.existing.file}）｜${changeText(s)}`);
    p.push('');
  }

  const variants = spec.screens.filter(isVariantScreen);
  if (variants.length) {
    p.push('## 2b. 多种展示', '');
    p.push(`下面这些「页面」不是新类：它们是主页面的另一种展示（同一个类、同一个文件），不进骨架${ctx.portable ? '' : '命令'}、没有单独的 screens/<id>.md。在主页面里按 when 分支显示；详情见主页面那份 screens 文件的「多种展示」。`, '');
    const mains = [...new Set(variants.map((v) => v.variant_of))];
    for (const mid of mains) {
      p.push(`- ${mid}（${className(spec, mid)}）共 ${variantsOf(spec, mid).length + 1} 种展示：`);
      for (const v of variantsOf(spec, mid)) p.push(`  - ${v.id}：${v.when ?? '（未写）'}，图 ${v.draft && v.draft !== 'none' ? pkgFile(ctx, v.draft) : '无'}`);
    }
    p.push('');
  }

  p.push('## 3. 需注册的服务', '');
  const services = arr<string>(m.services);
  p.push(services.length ? services.map((x) => `- ${x}`).join('\n') : '无', '');

  p.push('## 4. 方向门', '');
  const dir = spec.screens.filter((s) => !isVariantScreen(s) && s.design === 'directions');
  if (dir.length) {
    p.push(ctx.portable ? '这些页面写代码前在停点 1 给布局方案，让用户选：' : '这些页面先派设计，一次性停下等用户选方向：', '');
    for (const s of dir) p.push(`- ${s.id}（${className(spec, s.id)}）`);
    p.push('');
  } else p.push('无，全部照草稿直接做', '');

  p.push('## 5. 执行顺序', '');
  const flows = arr<Flow>(spec.flows);
  let n = 0;
  if (flows.length) {
    p.push(`${n}. 第 0 步「流程层」（共享状态先做，页面再用）`);
    for (const f of flows) {
      p.push(`   - 流程 ${f.id}${f.name ? `（${f.name}）` : ''}：页面 ${arr<string>(f.screens).join('、')}`);
      for (const st of arr<NonNullable<Flow['state']>[number]>(f.state)) {
        p.push(`     - state ${st.key}：start：${dash(st.start)}；show_on：${dash(st.show_on)}${st.rule ? `；rule：${st.rule}` : ''}`);
      }
      for (const it of arr<NonNullable<Flow['interrupts']>[number]>(f.interrupts)) {
        p.push(`     - interrupt ${it.id}：when：${dash(it.when)}；then：${fmt(it.then)}`);
        if (it.message) p.push(`       message：${it.message.component}｜${String(it.message.text).replace(/\n/g, '\\n')}`);
      }
      for (const ex of arr<NonNullable<Flow['exit']>[number]>(f.exit)) {
        p.push(`     - exit：${dash(ex.trigger)}${ex.api ? `；api：${ex.api}` : ''}`);
      }
    }
  }
  const { reachable, unreachable } = executionOrder(spec);
  const byId = new Map(spec.screens.map((s) => [s.id, s]));
  const step = (id: string, tag = '') => {
    n++;
    const s = byId.get(id)!;
    if (isExistingScreen(s)) {
      p.push(`${n}. ${id}｜${s.existing.class}｜工程里已有｜${changeText(s)}${s.existing.change === 'modify' ? '｜共用页面：停点 1 前不改代码' : ''}｜依赖：${stepDeps(spec, id)}｜screens/${id}.md${tag}`);
      return;
    }
    p.push(`${n}. ${id}｜${className(spec, id)}｜kind：${s.kind}（${kindLabel(s.kind)}）｜design：${s.design}｜依赖：${stepDeps(spec, id)}｜screens/${id}.md${tag}`);
  };
  for (const id of reachable) step(id);
  for (const id of unreachable) step(id, '｜入口不可达');
  p.push('');

  p.push('## 6. 测试条目', '');
  for (const s of spec.screens.filter((x) => !isVariantScreen(x))) {
    const ids = expandIds(arr<string>(s.tests));
    p.push(`- ${s.id}：${ids.length ? ids.join('、') : '无'}`);
    for (const t of arr<{ id: string; reason?: string }>(s.tests_skip)) p.push(`  - 跳过 ${t.id}：${t.reason ?? '（未写原因）'}`);
  }
  const ms = arr<{ id: string; reason?: string }>(m.tests_skip);
  p.push('', '模块级 tests_skip：');
  p.push(...(ms.length ? ms.map((t) => `- ${t.id}：${t.reason ?? '（未写原因）'}`) : ['- 无']), '');

  p.push('## 7. 决策记录', '');
  p.push(ctx.portable ? '下面是已经定下的决定，照做；新定的记进 spec.yaml 的 decisions。' : '完成后由主控写进 trunk `.agents/MEMORY.md`。', '');
  const ds = arr<{ about?: string; text?: string; source?: string }>(spec.decisions);
  p.push(...(ds.length ? ds.map((d) => `- ${dash(d.about)}：${dash(d.text)}（${dash(d.source)}）`) : ['- 无']), '');

  p.push('## 8. 未决问题', '');
  const opens: string[] = [];
  for (const s of spec.screens) for (const o of arr<{ q: string; blocks?: string[] | string }>(s.open)) opens.push(`- ${s.id}：${o.q}${o.blocks ? `（卡住：${fmt(o.blocks)}）` : ''}`);
  p.push(...(opens.length ? opens : ['无']), '');

  p.push(...notesOverview(spec));

  p.push('## 9. 写代码前要问的问题（code 门）', '');
  const qs = ctx.codeQuestions ?? [];
  if (!qs.length) p.push('无', '');
  else {
    p.push(ctx.portable ? '在停点 1 把这些改写成选择题问用户：' : '执行 skill 会把这些改写成选择题问用户：', '');
    const order = [...spec.screens.map((s) => s.id), ''];
    for (const sid of order) {
      const g = qs.filter((f) => (f.screen ?? '') === sid);
      if (!g.length) continue;
      p.push(`### ${sid || '模块 / 流程'}`, '');
      for (const f of g) p.push(`- [${f.id}] ${f.message}`);
      p.push('');
    }
  }

  p.push('## 10. 验收前要确认（accept 门）', '');
  if (ctx.testCount) p.push(`- 测试用例：plan/tests.md（${ctx.testCount.cases} 条，人工检查 ${ctx.testCount.manual} 条）`);
  p.push(`- S08：${ctx.acceptS08 ?? 0} 条测试条目未挂到页面`, '');
  const sg = ctx.suggestions ?? [];
  if (sg.length) {
    p.push('建议挂载：', '', '| 测试 | 建议页面 | 依据 |', '|---|---|---|');
    for (const g of sg) p.push(`| ${g.testId} | ${g.screen ?? '（无建议）'} | ${g.screen ? g.reasons.join('；').replace(/\|/g, '/') : '低于阈值或并列，不硬猜'} |`);
    p.push('');
  }

  const screens: Record<string, string> = {};
  for (const s of spec.screens) if (!isVariantScreen(s)) screens[s.id] = screenMd(spec, s, ctx);
  return { planMd: p.join('\n'), screens };
}
