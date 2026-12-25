/** 渲染端的 t()：读响应式 locale，模板和 computed 里切换语言后自动更新。 */
import { ref, watch } from 'vue';
import './platform';
import { isLangPref, setLocaleSource, translate } from '../../../shared/i18n';
import type { LangPref, LangState, Locale, TParams } from '../../../shared/i18n';

export type { LangPref, LangState, Locale };

// 主进程建窗口时用 query 带过来，首帧就是对的；单元测试里没有 location，用中文
const query = typeof location === 'undefined' ? null : new URLSearchParams(location.search);
const queryPref = query?.get('langPref');

export const locale = ref<Locale>(query?.get('lang') === 'en' ? 'en' : 'zh');
export const langPref = ref<LangPref>(isLangPref(queryPref) ? queryPref : 'system');
setLocaleSource(() => locale.value);

export const t = (key: string, params?: TParams): string => translate(locale.value, key, params);

function apply(s: LangState) {
  langPref.value = s.pref;
  locale.value = s.locale;
}

export async function setLang(pref: LangPref): Promise<void> {
  apply(await window.sa.setLang(pref));
}

/** main.ts 启动时调一次 */
export function initI18n(): void {
  watch(locale, (l) => { document.documentElement.lang = l === 'zh' ? 'zh-CN' : 'en'; }, { immediate: true });
  window.sa.onLangChanged(apply);
  // 页面重新载入时 query 里还是建窗口那一刻的语言，再问一次
  void window.sa.getLang().then(apply);
}
