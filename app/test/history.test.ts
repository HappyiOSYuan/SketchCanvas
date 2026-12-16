import { describe, expect, it } from 'vitest';
import { History } from '../src/renderer/src/lib/history';
import type { HistEntry } from '../src/renderer/src/lib/history';
import { saveSpec } from '../src/main/saveSpec';

const snap = (text: string) => ({ text, positions: {} });
const entry = (before: string, after: string, t: number, key?: string): HistEntry => ({ label: 'x', before: snap(before), after: snap(after), t, ...(key ? { key } : {}) });

describe('撤销 / 重做栈', () => {
  it('撤销回到 before，重做回到 after；新操作清空重做栈', () => {
    const h = new History();
    h.push(entry('a', 'b', 0));
    h.push(entry('b', 'c', 5000));
    expect(h.takeUndo()!.before.text).toBe('b');
    expect(h.takeUndo()!.before.text).toBe('a');
    expect(h.canUndo).toBe(false);
    expect(h.takeRedo()!.after.text).toBe('b');
    expect(h.canRedo).toBe(true);
    h.push(entry('b', 'z', 9000));
    expect(h.canRedo).toBe(false);
  });

  it('同 key 的逐字输入在窗口内合并成一步，超过窗口另起一步', () => {
    const h = new History(100, 1000);
    h.push(entry('', 'a', 0, 'k'));
    h.push(entry('a', 'ab', 300, 'k'));
    h.push(entry('ab', 'abc', 600, 'k'));
    expect(h.undoStack).toHaveLength(1);
    expect(h.undoStack[0].before.text).toBe('');
    expect(h.undoStack[0].after.text).toBe('abc');
    h.push(entry('abc', 'abcd', 5000, 'k'));
    expect(h.undoStack).toHaveLength(2);
  });

  it('至少保留 50 步（默认上限 100），全部撤销再全部重做', () => {
    const h = new History();
    let t = 'v0';
    for (let i = 1; i <= 60; i++) { h.push(entry(t, `v${i}`, i * 10000)); t = `v${i}`; }
    expect(h.undoStack).toHaveLength(60);
    let cur = t;
    let n = 0;
    for (let e = h.takeUndo(); e; e = h.takeUndo()) { cur = e.before.text; n++; }
    expect(n).toBe(60);
    expect(cur).toBe('v0');
    for (let e = h.takeRedo(); e; e = h.takeRedo()) cur = e.after.text;
    expect(cur).toBe('v60');
  });

  it('超过上限丢最早的', () => {
    const h = new History(3);
    for (let i = 0; i < 5; i++) h.push(entry(`${i}`, `${i + 1}`, i * 10000));
    expect(h.undoStack.map((e) => e.before.text)).toEqual(['2', '3', '4']);
  });

  it('快照回放：补丁写回后撤销得到逐字节相同的原文（含注释）', () => {
    const t0 = '# 头部注释\nscreens:\n  - { id: A, kind: form }  # 行尾注释\n';
    const t1 = saveSpec(t0, [{ path: ['screens', 0, 'kind'], value: 'list' }]);
    const h = new History();
    h.push(entry(t0, t1, 0));
    expect(t1).not.toBe(t0);
    expect(h.takeUndo()!.before.text).toBe(t0);
  });
});
