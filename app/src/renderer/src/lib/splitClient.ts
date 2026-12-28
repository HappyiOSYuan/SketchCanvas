/**
 * 把一张图交给 split.worker；Worker 起不来或出错时退回主线程同步算，保证图总能打开。
 * 马上就要拆的图可以先 prefetchSheet：全局只留一份，没用上的要关掉位图（大图两份位图约 125MB）。
 */
import { decodeSheet, splitDecoded } from './sheet';
import type { DecodedSheet, SheetWork } from './sheet';
import type { SheetReply } from './split.worker';

interface Job { promise: Promise<SheetWork | null>; cancel: () => void }

function inWorker(png: Uint8Array): Job {
  let cancel = () => {};
  const promise = new Promise<SheetWork | null>((resolve, reject) => {
    const worker = new Worker(new URL('./split.worker.ts', import.meta.url), { type: 'module' });
    cancel = () => worker.terminate();
    const fail = (why: unknown) => { worker.terminate(); reject(why); };
    worker.onmessage = (e: MessageEvent<SheetReply>) => {
      if (!e.data.ok) { fail(e.data.message); return; }
      worker.terminate();
      resolve(e.data.work);
    };
    worker.onerror = (e) => fail(e.message);
    worker.onmessageerror = () => fail('messageerror');
    worker.postMessage(png);
  });
  return { promise, cancel: () => cancel() };
}

let ready: { png: Uint8Array; job: Job } | null = null;

const sameBytes = (a: Uint8Array, b: Uint8Array) => a.length === b.length && a.every((v, i) => v === b[i]);

function closeWork(work: SheetWork | null) {
  work?.bitmap.close();
  work?.clean.close();
}

/** 丢掉预取的那份：没算完的结束 Worker，算完的关掉位图 */
export function releasePrefetch(): void {
  const old = ready;
  if (!old) return;
  ready = null;
  old.job.cancel();
  void old.job.promise.then(closeWork, () => {});
}

/** 预取的不是这张图就丢掉 */
export function keepPrefetch(png: Uint8Array): void {
  if (ready && !sameBytes(ready.png, png)) releasePrefetch();
}

/** 提前开算。只走 Worker：失败就当没预取过，不会占用主线程 */
export function prefetchSheet(png: Uint8Array): void {
  if (ready && sameBytes(ready.png, png)) return;
  releasePrefetch();
  const entry = { png, job: inWorker(png) };
  ready = entry;
  entry.job.promise.catch(() => { if (ready === entry) ready = null; });
}

async function onMainThread(png: Uint8Array): Promise<SheetWork | null> {
  // 同步计算会冻住界面：先让出一帧，把转圈画出来
  await new Promise<void>((r) => requestAnimationFrame(() => setTimeout(r, 0)));
  let sheet: DecodedSheet;
  try { sheet = await decodeSheet(png); } catch { return null; }
  return splitDecoded(sheet);
}

/** 返回 null = 不用拆（读不出来，或切出不到 2 块）。返回的位图归调用方关。 */
export async function runSheet(png: Uint8Array): Promise<SheetWork | null> {
  // 预取过同一张：拿走（没算完就等它），这份从此归调用方
  if (ready && sameBytes(ready.png, png)) {
    const { job } = ready;
    ready = null;
    try { return await job.promise; } catch { /* 预取失败：照常现算 */ }
  }
  try { return await inWorker(png).promise; } catch (e) {
    console.warn('split worker failed, falling back to main thread', e);
    return onMainThread(png);
  }
}
