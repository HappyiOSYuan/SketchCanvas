import { describe, expect, it } from 'vitest';
import { installImeGuard } from '../src/renderer/src/lib/ime';

const ev = (type: string, extra: Record<string, unknown> = {}) => Object.assign(new Event(type, { bubbles: true }), extra);
const tick = () => new Promise((r) => setTimeout(r, 0));

describe('installImeGuard', () => {
  it('组字中的 input 被挡住；上屏后补发一次 input', async () => {
    const root = new EventTarget();
    installImeGuard(root);
    const got: boolean[] = [];
    root.addEventListener('input', (e) => got.push((e as Event & { isComposing?: boolean }).isComposing === true));
    root.dispatchEvent(ev('input', { isComposing: true }));
    root.dispatchEvent(ev('input', { isComposing: true }));
    expect(got).toEqual([]);
    root.dispatchEvent(ev('compositionend'));
    await tick();
    expect(got).toEqual([false]);
    root.dispatchEvent(ev('input'));
    expect(got).toEqual([false, false]);
  });

  it('组字中的回车 / Esc 被挡住，平常的回车照常', () => {
    const root = new EventTarget();
    installImeGuard(root);
    const keys: string[] = [];
    root.addEventListener('keydown', (e) => keys.push((e as KeyboardEvent).key));
    root.dispatchEvent(ev('keydown', { key: 'Enter', isComposing: true }));
    root.dispatchEvent(ev('keydown', { key: 'Escape', keyCode: 229 }));
    root.dispatchEvent(ev('keydown', { key: 'Enter' }));
    expect(keys).toEqual(['Enter']);
  });

  it('卸载后不再拦', () => {
    const root = new EventTarget();
    const off = installImeGuard(root);
    off();
    let n = 0;
    root.addEventListener('input', () => n++);
    root.dispatchEvent(ev('input', { isComposing: true }));
    expect(n).toBe(1);
  });
});
