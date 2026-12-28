import { describe, expect, it, vi } from 'vitest';
import { createLimiter, createSheetCache, cropRect } from '../src/renderer/src/lib/sheetCache';

const size = { width: 100, height: 100 };
const flush = () => new Promise((r) => setTimeout(r, 0));
const box = (x: number, w = 10) => ({ x, y: 0, w, h: 10 });

function make(results: (string | null)[] = [], max = 3) {
  const crop = vi.fn(async (r: { x: number }) => new Uint8Array([r.x]));
  const pending: ((v: string | null) => void)[] = [];
  const recognize = vi.fn((png: Uint8Array) => (results.length ? Promise.resolve(results.shift()!) : new Promise<string | null>((r) => { pending[png[0]] = r; })));
  return { crop, recognize, pending, cache: createSheetCache<string>(size, crop, recognize, createLimiter(max)) };
}

describe('拆图缓存', () => {
  it('按取整后的坐标记：同一块不重复裁和识别，坐标变了重做', async () => {
    const { crop, recognize, cache } = make(['甲', '乙']);
    expect(cropRect(size, { x: -3, y: 1.6, w: 200, h: 0 })).toEqual({ x: 0, y: 2, w: 100, h: 1 });
    expect(await cache.lines(box(1))).toBe('甲');
    expect(await cache.lines(box(1.4))).toBe('甲');
    expect(cache.ready(box(1))).toBe(true);
    expect(cache.ready(box(1, 20))).toBe(false);
    expect(await cache.lines(box(1, 20))).toBe('乙');
    expect([crop.mock.calls.length, recognize.mock.calls.length]).toEqual([2, 2]);
  });

  it('正在识别的等同一次', async () => {
    const { recognize, pending, cache } = make();
    const a = cache.lines(box(1));
    const b = cache.linesWithRetry(box(1));
    await flush();
    pending[1]('甲');
    expect([await a, await b]).toEqual(['甲', '甲']);
    expect(recognize).toHaveBeenCalledTimes(1);
  });

  it('失败不缓存；之前那次失败的建页时补试一次，当场才发起的不重试', async () => {
    const x = make([null, '甲']);
    expect(await x.cache.lines(box(1))).toBeNull();
    expect(await x.cache.linesWithRetry(box(1))).toBe('甲');

    const y = make([null, '乙']);
    void y.cache.lines(box(1));
    expect(await y.cache.linesWithRetry(box(1))).toBe('乙');

    const z = make([null, '丙']);
    expect(await z.cache.linesWithRetry(box(1))).toBeNull();
    expect(z.recognize).toHaveBeenCalledTimes(1);
  });

  it('并发不超过上限，结果按调用顺序对应，与完成先后无关', async () => {
    const { recognize, pending, cache } = make([], 3);
    const all = Promise.all([1, 2, 3, 4, 5].map((x) => cache.lines(box(x))));
    await flush();
    expect(recognize).toHaveBeenCalledTimes(3);
    pending[3]('3');
    await flush();
    expect(recognize).toHaveBeenCalledTimes(4);
    for (const x of [4, 2, 1]) pending[x](String(x));
    await flush();
    pending[5]('5');
    expect(await all).toEqual(['1', '2', '3', '4', '5']);
  });
});
