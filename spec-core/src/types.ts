export type Level = 'error' | 'warn' | 'info';

export interface Finding {
  id: string;
  level: Level;
  screen?: string;
  message: string;
}

export interface Reasoned { id?: string; value?: string; field?: string; reason?: string; }

export interface Message { component: string; text: string; }

/** 「落到」标记：写在被落到的条目上，指向 module.notes 里的说明条目 id */
export type NoteMark = string | string[];

export interface DisplayExample { given: Record<string, unknown>; expect: Record<string, unknown> }
/** 展示规则：排序 / 默认文案 / 颜色格式 */
export interface DisplayRule {
  kind: 'sort' | 'default' | 'format';
  target: string;
  /** kind: default 必填：默认显示的文案 */
  value?: string;
  rule?: string;
  examples?: DisplayExample[];
  note?: NoteMark;
}
/** 计算规则：写清输入、输出和至少 2 个「给定 → 期望」的例子 */
export interface CalcRule {
  name: string;
  inputs: Record<string, string>;
  output: string;
  rule?: string;
  examples: DisplayExample[];
  note?: NoteMark;
}

export interface Note {
  /** 条目编号（文档里的；没有时画布给 N1、N2…）；模块内唯一 */
  id: string;
  /** 原文（画布文字识别得来，可改） */
  text: string;
  /** 出自哪张图（drafts/ 下） */
  image?: string;
  /** true = 识别文字还没人改过 / 确认过 */
  ocr?: boolean;
  /** 归属页面 */
  screens?: string[];
  /** module = 整个模块都适用 */
  scope?: 'module';
  /** 本期不做 / 只是背景（要写原因） */
  skip?: { kind: 'out_of_scope' | 'background'; reason?: string };
  /** 落到 states / on 这类映射字段（它们没法打标记） */
  lands?: { screen: string; field: 'states' | 'on' }[];
  /** 没法结构化：进人工检查 */
  manual?: string;
}
export const NOTE_SKIP_KINDS = ['out_of_scope', 'background'];
export const NOTE_LAND_FIELDS = ['states', 'on'];
export const DISPLAY_KINDS = ['sort', 'default', 'format'];

export interface BranchDecl { field: string; values?: (string | number | boolean | null)[] }

export interface ApiRef {
  /** 待文档接口：一句用途；没有 ref / endpoint 时才算待文档 */
  pending?: string;
  ref?: string | number;
  endpoint?: string;
  when?: string;
  params?: Record<string, unknown>;
  uses?: Record<string, string>;
  /** 用户确认「这个字段决定跳转」的字段；{field, values} 的 values 手填，优先于文档 */
  branches?: (string | BranchDecl)[];
  ignore?: { value: string; field?: string; reason?: string }[];
  unused?: string[];
}

/** 工程（trunk）里已有、和别处共用的页面：不新建，类名取 existing.class */
export interface ExistingRef {
  /** 相对 module.repo 的 .swift 文件 */
  file: string;
  class: string;
  /** none = 只跳转，不改它的代码；modify = 要改（note 写清改什么） */
  change: 'none' | 'modify';
}
export const EXISTING_CHANGES = ['none', 'modify'];

export interface Screen {
  id: string;
  /** 有 = 工程里已有的页面；这时 kind / dir / design / title 都不要求 */
  existing?: ExistingRef;
  /** 有 = 这是 <variant_of> 页的另一种展示（同一个类、同一个文件）；只允许 id/variant_of/when/draft/attachments/note/prompts/messages */
  variant_of?: string;
  /** 展示页：什么情况下显示成这样（必填） */
  when?: string;
  /** 缺省 = module.name */
  title?: string;
  kind: string;
  draft: string;
  /** 附图：包内相对路径（drafts/ 下），这页的需求说明截图，执行时和 draft 一起看 */
  attachments?: string[];
  /** 本页代码目录（相对 repo，不含 ..）；缺省 = module.dir */
  dir?: string;
  design: string;
  prompts?: { do?: string[]; dont?: string[] };
  apis?: ApiRef[] | 'none';
  /** 文档里的页面编号（如 G7、B12）；说明条目里出现同样的编号就自动关联到本页 */
  code?: string;
  display?: DisplayRule[];
  calc?: CalcRule[];
  inputs?: { field: string; rules?: string[]; note?: NoteMark }[];
  messages?: { when?: string; component: string; text: string; note?: NoteMark }[];
  states?: { loading?: string; empty?: string; error?: string };
  tests?: string[];
  tests_skip?: { id: string; reason?: string }[];
  on?: Record<string, unknown>;
  open?: { q: string; blocks?: string[] | string }[];
  note?: string;
}

export interface Link {
  from: string;
  trigger: string;
  when?: string;
  action: string;
  present_style?: string;
  to?: string;
  pass?: Record<string, unknown>;
  returns?: { via?: string; data?: string };
  message?: Message;
  note?: NoteMark;
  deviation?: string | { text?: string; reason?: string; source?: string };
}

export interface Flow {
  id: string;
  name?: string;
  screens: string[];
  state?: { key: string; start?: string; show_on?: string; rule?: string; note?: NoteMark }[];
  interrupts?: { id: string; when?: string; message?: Message; then?: { action?: string; to?: string; [k: string]: unknown }; note?: NoteMark }[];
  exit?: { trigger?: string; api?: string }[];
}

export interface Spec {
  version: number;
  module: {
    name: string;
    repo: string;
    dir: string;
    prefix: string;
    legacy?: string;
    /** 总览图：用户贴进来的原始拼图，只作参考，页面和连线以 spec 为准 */
    overviews?: string[];
    services?: string[];
    sources?: { api_doc?: string; tests?: string; tests_sections?: string[] };
    entries?: { from: string; trigger?: string; to: string; action?: string }[];
    tests_skip?: { id: string; reason?: string }[];
    /** 说明条目：需求文档里的说明（多为截图）转成的文字，每条要有归属、要落到字段 */
    notes?: Note[];
  };
  run?: { stop_at?: string[] };
  screens: Screen[];
  links?: Link[];
  flows?: Flow[];
  decisions?: { about?: string; text?: string; source?: string }[];
}

export type Gate = 'design' | 'code' | 'accept';
export const GATES: Gate[] = ['design', 'code', 'accept'];
/** 规则所属的门：这一道门之前不计 error。 */
export const RULE_GATE: Record<string, Gate> = {
  S01: 'design', S02: 'design', S03: 'design', S04: 'design', S13: 'design',
  S05: 'code', S06: 'code', S07: 'code', S09: 'code', S14: 'code', S16: 'code',
  S19: 'code',
  S08: 'accept',
  S21: 'design', S22: 'code',
};
/** 这些规则在所属门之前降为 warn（而不是 info） */
export const WARN_BEFORE_GATE = new Set(['S19']);

/** ref / endpoint 至少写了一个 */
export const hasRefOrEndpoint = (a: ApiRef): boolean =>
  (a.ref !== undefined && a.ref !== null && String(a.ref).trim() !== '') || (typeof a.endpoint === 'string' && a.endpoint.trim() !== '');
/** 待文档接口：pending 非空 且 没有 ref / endpoint */
export const isPendingApi = (a: ApiRef): boolean =>
  typeof a.pending === 'string' && a.pending.trim() !== '' && !hasRefOrEndpoint(a);

/** 页面类型（用户 2026-12-17）：值存小写标识，界面和任务计划显示基类；新建页面默认 swiftui */
export const KINDS = ['swiftui', 'form', 'jlybase'];
export const KIND_LABELS: Record<string, string> = { swiftui: 'SwiftUI', form: 'GFForm', jlybase: 'JLYBaseViewController' };
export const kindLabel = (k: string) => KIND_LABELS[k] ?? k;
export const ACTIONS = ['push', 'present', 'pop', 'popTo', 'dismiss', 'stay', 'replace_root'];
export const COMPONENTS = ['top_warning', 'top_failed', 'top_success', 'inline_red', 'alert', 'toast', 'empty_state'];
export const ON_VALUES = ['keep', 'clear', 'writeback', 'revoke', 'refresh', 'same_as_back', 'n/a'];
export const PRESENT_STYLES = ['full_screen', 'page_sheet', 'form_sheet', 'over_full_screen'];
