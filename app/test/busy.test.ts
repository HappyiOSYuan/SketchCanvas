import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createBusy, MIN_BUSY_MS } from '../src/renderer/src/lib/busy';

describe('createBusy', () => {
  beforeEach(() => { vi.useFakeTimers(); });
  afterEach(() => { vi.useRealTimers(); });
  const make = () => {
    const log: boolean[] = [];
    return { log, run: createBusy((on) => { log.push(on); }) };
  };

  it('操作立刻执行；很快做完也至少忙 MIN_BUSY_MS', async () => {
    const { log, run } = make();
    const fn = vi.fn();
    const p = run(fn);
    expect(fn).toHaveBeenCalledTimes(1);
    expect(log).toEqual([true]);
    await p;
    vi.advanceTimersByTime(MIN_BUSY_MS - 1);
    expect(log).toEqual([true]);
    vi.advanceTimersByTime(1);
    expect(log).toEqual([true, false]);
  });

  it('忙着时再点不重复触发；慢操作做完立刻复位', async () => {
    const { log, run } = make();
    let finish = () => {};
    const fn = vi.fn(() => new Promise<void>((r) => { finish = r; }));
    const p = run(fn);
    await run(fn);
    expect(fn).toHaveBeenCalledTimes(1);
    vi.advanceTimersByTime(MIN_BUSY_MS * 2);
    expect(log).toEqual([true]);
    finish();
    await p;
    expect(log).toEqual([true, false]);
  });

  it('失败（Promise 或同步抛出）也复位，异常照常抛出', async () => {
    for (const fn of [() => Promise.reject(new Error('坏了')), () => { throw new Error('坏了'); }]) {
      const { log, run } = make();
      await expect(run(fn)).rejects.toThrow('坏了');
      vi.advanceTimersByTime(MIN_BUSY_MS);
      expect(log).toEqual([true, false]);
      await run();
      expect(log).toEqual([true, false, true]);
    }
  });
});
