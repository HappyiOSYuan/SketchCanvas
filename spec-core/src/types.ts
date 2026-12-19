export type Level = 'error' | 'warn' | 'info';

export interface Finding {
  id: string;
  level: Level;
  screen?: string;
  message: string;
}

export interface Reasoned { id?: string; value?: string; field?: string; reason?: string; }

export interface Message { component: string; text: string; }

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
  inputs?: { field: string; rules?: string[] }[];
  messages?: { when?: string; component: string; text: string }[];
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
  deviation?: string | { text?: string; reason?: string; source?: string };
}

export interface Flow {
  id: string;
  name?: string;
  screens: string[];
  state?: { key: string; start?: string; show_on?: string; rule?: string }[];
  interrupts?: { id: string; when?: string; message?: Message; then?: { action?: string; to?: string; [k: string]: unknown } }[];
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
