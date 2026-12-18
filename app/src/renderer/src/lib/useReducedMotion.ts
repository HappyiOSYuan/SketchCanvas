import { ref } from 'vue';
import type { Ref } from 'vue';

/** 系统「减少动态效果」开关（prefers-reduced-motion）。模块级单例，监听 change 事件，CSS 之外的 JS 动效都读它。 */
const mq = typeof window !== 'undefined' && typeof window.matchMedia === 'function' ? window.matchMedia('(prefers-reduced-motion: reduce)') : null;
const reduced = ref(mq?.matches ?? false);
mq?.addEventListener('change', (e) => { reduced.value = e.matches; });

export function useReducedMotion(): Ref<boolean> {
  return reduced;
}
