/** 主进程的 t()。不引 electron：主进程各模块在单元测试里直接跑。语言由 index.ts 设定，缺省中文。 */
import { setLocaleSource, translate } from '../shared/i18n';
import type { Locale, TParams } from '../shared/i18n';

let current: Locale = 'zh';
setLocaleSource(() => current);

export const getLocale = (): Locale => current;
export function setLocale(l: Locale): void { current = l; }
export const t = (key: string, params?: TParams): string => translate(current, key, params);
