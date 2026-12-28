import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { keepPrefetch, prefetchSheet, releasePrefetch, runSheet } from '../src/renderer/src/lib/splitClient';
import type { SheetWork } from '../src/renderer/src/lib/sheet';

class FakeWorker {
  static all: FakeWorker[] = [];
  onmessage: ((e: { data: unknown }) => void) | null = null;
  onerror: ((e: { message: string }) => void) | null = null;
  onmessageerror: (() => void) | null = null;
  terminated = false;
  png: Uint8Array | null = null;
  constructor() { FakeWorker.all.push(this); }
  postMessage(png: Uint8Array) { this.png = png; }
  terminate() { this.terminated = true; }
  done(work: SheetWork | null) { this.onmessage?.({ data: { ok: true, work } }); }
  fail() { this.onerror?.({ message: '起不来' }); }
}

const bitmap = () => ({ close: vi.fn() }) as unknown as ImageBitmap & { close: ReturnType<typeof vi.fn> };
function work() {
  const a = bitmap();
  const b = bitmap();
  return { a, b, value: { bitmap: a, clean: b, width: 1, height: 1, boxes: [] } as SheetWork };
}
const png = (...v: number[]) => new Uint8Array(v);
const flush = () => new Promise((r) => setTimeout(r, 0));
const workers = () => FakeWorker.all;

describe('拆图预取', () => {
  beforeEach(() => {
    FakeWorker.all = [];
    vi.stubGlobal('Worker', FakeWorker);
    // 主线程退路第一步是让出一帧：被调到就说明走了退路
    vi.stubGlobal('requestAnimationFrame', vi.fn((f: () => void) => { f(); return 0; }));
    vi.stubGlobal('createImageBitmap', vi.fn(async () => { throw new Error('no dom'); }));
    vi.spyOn(console, 'warn').mockImplementation(() => {});
  });
  afterEach(() => { releasePrefetch(); vi.unstubAllGlobals(); vi.restoreAllMocks(); });

  it('命中：内容相同就直接用，不另起 Worker，用过一次就没了，位图归调用方', async () => {
    const w = work();
    prefetchSheet(png(1, 2, 3));
    workers()[0].done(w.value);
    expect(await runSheet(png(1, 2, 3))).toBe(w.value);
    expect(workers()).toHaveLength(1);
    releasePrefetch();
    await flush();
    expect(w.a.close).not.toHaveBeenCalled();
    void runSheet(png(1, 2, 3));
    expect(workers()).toHaveLength(2);
  });

  it('未命中：长度相同内容不同要现算，预取的那份不动', async () => {
    prefetchSheet(png(1, 2, 3));
    const p = runSheet(png(1, 2, 4));
    expect(workers()).toHaveLength(2);
    expect(workers()[0].terminated).toBe(false);
    workers()[1].done(null);
    expect(await p).toBeNull();
  });

  it('算到一半被取用：等同一个 Worker 的结果', async () => {
    const w = work();
    prefetchSheet(png(5));
    const p = runSheet(png(5));
    releasePrefetch();
    expect(workers()[0].terminated).toBe(false);
    workers()[0].done(w.value);
    expect(await p).toBe(w.value);
    expect(workers()).toHaveLength(1);
  });

  it('换新的：算完的关位图，没算完的结束 Worker；同一张重复预取不重来', async () => {
    const w = work();
    prefetchSheet(png(1));
    prefetchSheet(png(1));
    expect(workers()).toHaveLength(1);
    workers()[0].done(w.value);
    prefetchSheet(png(2));
    await flush();
    expect(w.a.close).toHaveBeenCalledTimes(1);
    expect(w.b.close).toHaveBeenCalledTimes(1);
    keepPrefetch(png(2));
    expect(workers()[1].terminated).toBe(false);
    keepPrefetch(png(3));
    expect(workers()[1].terminated).toBe(true);
  });

  it('预取时 Worker 失败：静默放弃，不退回主线程；之后照常打开', async () => {
    prefetchSheet(png(7));
    workers()[0].fail();
    await flush();
    expect(requestAnimationFrame).not.toHaveBeenCalled();
    expect(console.warn).not.toHaveBeenCalled();
    const w = work();
    const p = runSheet(png(7));
    expect(workers()).toHaveLength(2);
    workers()[1].done(w.value);
    expect(await p).toBe(w.value);
  });

  it('算到一半取用后 Worker 失败：现算，再不行才走主线程', async () => {
    prefetchSheet(png(8));
    const p = runSheet(png(8));
    workers()[0].fail();
    await flush();
    expect(workers()).toHaveLength(2);
    expect(requestAnimationFrame).not.toHaveBeenCalled();
    workers()[1].fail();
    expect(await p).toBeNull();
    expect(requestAnimationFrame).toHaveBeenCalled();
  });
});
