/**
 * 输入法（拼音等）组字期间的保护，装在 document 的捕获阶段，对所有输入框生效：
 * - 组字中的 input 不往下传：`:value` + `@input` 的框每个字母都写回需求包，重渲染把值塞回正在组字的框，
 *   上屏时同一段文字会再插一遍（录 picking 得到两个 picking）。上屏（compositionend）后补发一次 input。
 * - 组字中的按键不往下传：回车是输入法在确认候选 / 上屏英文，不是「提交」；Esc 是取消组字，不是取消改名。
 */
const composingOf = (e: Event) => (e as Event & { isComposing?: boolean }).isComposing === true;

const CAP = { capture: true } as const;

export function installImeGuard(root: EventTarget): () => void {
  const onInput = (e: Event) => { if (composingOf(e)) e.stopImmediatePropagation(); };
  const onKey = (e: Event) => {
    const k = e as KeyboardEvent;
    if (composingOf(e) || k.keyCode === 229) e.stopImmediatePropagation();
  };
  const onEnd = (e: Event) => {
    const t = e.target;
    if (!t) return;
    // 等本轮 compositionend 的其他处理（如 v-model 的）跑完，再让监听方拿到上屏后的值
    queueMicrotask(() => t.dispatchEvent(new Event('input', { bubbles: true })));
  };
  root.addEventListener('input', onInput, CAP);
  root.addEventListener('keydown', onKey, CAP);
  root.addEventListener('compositionend', onEnd, CAP);
  return () => {
    root.removeEventListener('input', onInput, CAP);
    root.removeEventListener('keydown', onKey, CAP);
    root.removeEventListener('compositionend', onEnd, CAP);
  };
}
