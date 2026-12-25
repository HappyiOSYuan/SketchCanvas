import { renameSync, rmSync, writeFileSync } from 'node:fs';

/** Windows 上目标文件被杀毒软件、索引或编辑器短暂占着时的错误码 */
const BUSY = new Set(['EPERM', 'EBUSY', 'EACCES']);
const RETRY_MS = [10, 30, 60, 120, 250];
const sleepSync = (ms: number) => { Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, ms); };

export interface AtomicDeps {
  platform?: string;
  rename?: (from: string, to: string) => void;
  sleep?: (ms: number) => void;
}

/** 先写同目录临时文件再 rename（win32 被占用时短暂重试）；失败时清掉临时文件并把原错误抛出（保留 code：EACCES / EBUSY 等）。 */
export function atomicWrite(path: string, content: string, { platform = process.platform, rename = renameSync, sleep = sleepSync }: AtomicDeps = {}): void {
  const tmp = `${path}.tmp-${process.pid}`;
  try {
    writeFileSync(tmp, content, 'utf8');
    for (let i = 0; ; i++) {
      try {
        rename(tmp, path);
        return;
      } catch (e) {
        if (platform !== 'win32' || i >= RETRY_MS.length || !BUSY.has((e as NodeJS.ErrnoException).code ?? '')) throw e;
        sleep(RETRY_MS[i]);
      }
    }
  } catch (e) {
    try { rmSync(tmp, { force: true }); } catch { /* 清理失败不影响报错 */ }
    throw e;
  }
}
