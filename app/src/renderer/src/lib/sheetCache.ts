/**
 * 一次拆图里的裁图和识别缓存：按裁图实际用的整数坐标记，存 Promise。
 * 浮层出现后预裁 / 识别过的框，点「建页」时直接用；改过大小位置的框坐标变了，自然重做。
 */
export interface Rect { x: number; y: number; w: number; h: number }

/** 框 → 实际裁哪一块（取整、不出图） */
export function cropRect(size: { width: number; height: number }, box: Rect): Rect {
  const x = Math.max(0, Math.round(box.x));
  const y = Math.max(0, Math.round(box.y));
  return { x, y, w: Math.max(1, Math.min(size.width - x, Math.round(box.w))), h: Math.max(1, Math.min(size.height - y, Math.round(box.h))) };
}

/** 同时最多跑 max 个，多的排队 */
export function createLimiter(max: number) {
  let running = 0;
  const queue: (() => void)[] = [];
  return async <T>(fn: () => Promise<T>): Promise<T> => {
    if (running < max) running++;
    else await new Promise<void>((r) => queue.push(r)); // 名额直接交接，running 不变
    try { return await fn(); } finally {
      const next = queue.shift();
      if (next) next(); else running--;
    }
  };
}

export function createSheetCache<L>(
  size: { width: number; height: number },
  crop: (rect: Rect) => Promise<Uint8Array>,
  recognize: (png: Uint8Array) => Promise<L | null>,
  limit: <T>(fn: () => Promise<T>) => Promise<T>,
) {
  const pngs = new Map<string, Promise<Uint8Array>>();
  const texts = new Map<string, Promise<L | null>>();
  const done = new Set<string>();
  let disposed = false;
  const at = (box: Rect) => {
    const rect = cropRect(size, box);
    return { rect, key: `${rect.x},${rect.y},${rect.w},${rect.h}` };
  };

  function png(box: Rect): Promise<Uint8Array> {
    const { rect, key } = at(box);
    let p = pngs.get(key);
    if (!p) {
      p = crop(rect);
      pngs.set(key, p);
      p.catch(() => pngs.delete(key));
    }
    return p;
  }
  /** 识别失败返回 null，且不缓存 */
  function lines(box: Rect): Promise<L | null> {
    const { key } = at(box);
    let p = texts.get(key);
    if (!p) {
      p = png(box).then((bytes) => limit(async () => (disposed ? null : recognize(bytes)))).catch(() => null).then((r) => {
        if (r) done.add(key); else texts.delete(key);
        return r;
      });
      texts.set(key, p);
    }
    return p;
  }
  return {
    png,
    lines,
    /** 建页时用：之前就开始的那次（正在跑的）失败了，补试一次 */
    async linesWithRetry(box: Rect): Promise<L | null> {
      const earlier = texts.has(at(box).key);
      const r = await lines(box);
      return !r && earlier ? lines(box) : r;
    },
    /** 这个框的识别结果已经在手上 */
    ready: (box: Rect) => done.has(at(box).key),
    get disposed() { return disposed; },
    /** 这次拆图结束：排队中的识别不再发起 */
    dispose() { disposed = true; pngs.clear(); texts.clear(); },
  };
}
