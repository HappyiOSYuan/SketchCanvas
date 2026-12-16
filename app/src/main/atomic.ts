import { renameSync, rmSync, writeFileSync } from 'node:fs';

/** 先写同目录临时文件再 rename；失败时清掉临时文件并把原错误抛出（保留 code：EACCES / EBUSY 等）。 */
export function atomicWrite(path: string, content: string): void {
  const tmp = `${path}.tmp-${process.pid}`;
  try {
    writeFileSync(tmp, content, 'utf8');
    renameSync(tmp, path);
  } catch (e) {
    try { rmSync(tmp, { force: true }); } catch { /* 清理失败不影响报错 */ }
    throw e;
  }
}
