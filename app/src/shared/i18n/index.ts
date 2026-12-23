/**
 * 界面国际化（gettext 式）：中文原文就是 key，英文从 en/ 下的译表查，缺译文显示中文原文。
 * 同一中文要不同译法时加上下文后缀 `打开|菜单`，竖线及之后不显示。
 */
import canvas from './en/canvas';
import common from './en/common';
import findings from './en/findings';
import main from './en/main';
import start from './en/start';
import update from './en/update';

export type Locale = 'zh' | 'en';
export type LangPref = 'system' | Locale;
export type TParams = Record<string, string | number>;
/** 当前语言设置与实际生效的语言 */
export interface LangState { pref: LangPref; locale: Locale }

const EN: Record<string, string> = { ...common, ...main, ...update, ...canvas, ...start, ...findings };

export const isLangPref = (v: unknown): v is LangPref => v === 'system' || v === 'zh' || v === 'en';

/** system：系统首选语言以 zh 开头用中文，其余用英文 */
export function resolveLocale(pref: LangPref, systemLangs: readonly string[]): Locale {
  if (pref !== 'system') return pref;
  return systemLangs[0]?.toLowerCase().startsWith('zh') ? 'zh' : 'en';
}

export function translate(locale: Locale, key: string, params?: TParams): string {
  const hit = locale === 'en' && Object.prototype.hasOwnProperty.call(EN, key) ? EN[key] : undefined;
  const text = hit ?? key.replace(/\|[^|{}]+$/, '');
  if (!params) return text;
  return text.replace(/\{(\w+)\}/g, (all, name: string) => (Object.prototype.hasOwnProperty.call(params, name) ? String(params[name]) : all));
}

/*
 * 给主进程和渲染端都会打包进去的代码用（如 main/saveSpec.ts）：语言来源由所在进程登记
 * （main/i18n.ts、renderer 的 lib/i18n.ts）。其他代码用各自进程的 t()。
 */
let localeSource: () => Locale = () => 'zh';
export function setLocaleSource(source: () => Locale): void { localeSource = source; }
export const tShared = (key: string, params?: TParams): string => translate(localeSource(), key, params);
