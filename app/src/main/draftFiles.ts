import { existsSync, mkdirSync, renameSync, writeFileSync } from 'node:fs';
import { dirname, extname, resolve, sep } from 'node:path';

const IMAGE_EXT = new Set(['.png', '.jpg', '.jpeg', '.webp', '.gif']);

/** drafts/ 下的相对路径 → 包内绝对路径；不在 drafts/ 下、含 ..、不是图片扩展名都返回 null。 */
export function draftAbs(pkgDir: string, rel: string): string | null {
  if (!rel || rel.includes('\0') || rel.startsWith('/') || rel.startsWith('~')) return null;
  const root = resolve(pkgDir);
  const abs = resolve(root, rel);
  const drafts = resolve(root, 'drafts');
  if (!abs.startsWith(drafts + sep)) return null;
  if (!IMAGE_EXT.has(extname(abs).toLowerCase())) return null;
  return abs;
}

export function writeDraftFile(pkgDir: string, rel: string, data: Uint8Array): boolean {
  const abs = draftAbs(pkgDir, rel);
  if (!abs) return false;
  try {
    mkdirSync(dirname(abs), { recursive: true });
    writeFileSync(abs, data);
    return true;
  } catch {
    return false;
  }
}

/** 改名：目标已存在 / 源不存在 / 路径不合法都返回 false（不覆盖）。 */
export function renameDraftFile(pkgDir: string, from: string, to: string): boolean {
  const a = draftAbs(pkgDir, from);
  const b = draftAbs(pkgDir, to);
  if (!a || !b || !existsSync(a) || existsSync(b)) return false;
  try {
    mkdirSync(dirname(b), { recursive: true });
    renameSync(a, b);
    return true;
  } catch {
    return false;
  }
}
