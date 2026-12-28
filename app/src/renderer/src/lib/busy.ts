/** 操作按钮的忙状态：点击立刻进入忙，操作不延迟；转圈至少显示 MIN_BUSY_MS，忙着的时候再点不重复触发。 */
export const MIN_BUSY_MS = 250;

export function createBusy(set: (on: boolean) => void, minMs = MIN_BUSY_MS) {
  let busy = false;
  return (fn?: () => unknown): Promise<void> => {
    if (busy) return Promise.resolve();
    busy = true;
    set(true);
    const start = Date.now();
    const off = () => { busy = false; set(false); };
    // 复位不挡住调用方：结果 / 异常一出来就交回去，转圈不够时长的话另外补
    const done = () => {
      const left = minMs - (Date.now() - start);
      if (left > 0) setTimeout(off, left); else off();
    };
    let r: unknown;
    try { r = fn?.(); } catch (e) { done(); return Promise.reject(e); }
    return Promise.resolve(r).then(done, (e) => { done(); throw e; });
  };
}
