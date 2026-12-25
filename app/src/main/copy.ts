import { cpSync, existsSync, mkdirSync, readdirSync } from 'node:fs';
import { join, resolve, sep } from 'node:path';
import type { CanvasFile } from '../shared/api';
import { foldPath } from '../shared/paths';
import { atomicWrite } from './atomic';
import { writeCanvas } from './canvas';
import { t } from './i18n';

export type SaveCopyResult = { ok: true; dir: string } | { ok: false; message: string };

/**
 * 保存失败时的「另存副本」：把整个需求包（含 drafts/）复制到另一个文件夹，再把内存里的 spec.yaml 和画布位置写进去。
 * 目标文件夹不能已经是一个需求包（有 spec.yaml），也不能在原包里面。
 */
export function saveCopy(srcDir: string, destIn: string, canvas: CanvasFile, specText: string): SaveCopyResult {
  const src = resolve(srcDir);
  const dest = resolve(destIn);
  const [from, to] = [foldPath(src), foldPath(dest)];
  if (to === from || to.startsWith(from + foldPath(sep))) return { ok: false, message: t('副本不能放在原来的需求包文件夹里') };
  try {
    if (existsSync(join(dest, 'spec.yaml'))) return { ok: false, message: t('这个文件夹里已经有 spec.yaml，换一个空文件夹') };
    mkdirSync(dest, { recursive: true });
    if (existsSync(src)) {
      for (const name of readdirSync(src)) {
        if (/\.tmp-\d+$/.test(name)) continue;
        cpSync(join(src, name), join(dest, name), { recursive: true });
      }
    }
    atomicWrite(join(dest, 'spec.yaml'), specText);
    writeCanvas(dest, canvas);
  } catch (err) {
    const ex = err as NodeJS.ErrnoException;
    return { ok: false, message: ex.code ? t('（{code}）{reason}', { code: ex.code, reason: ex.message }) : ex.message };
  }
  return { ok: true, dir: dest };
}
