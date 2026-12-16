import { existsSync, realpathSync } from 'node:fs';
import { extname, resolve, sep } from 'node:path';

const IMAGE_EXT = new Set(['.png', '.jpg', '.jpeg', '.webp', '.gif']);

/**
 * 把 sa-draft:// 的路径解析成需求包内的图片文件；越出包目录 / 不是图片 / 不存在都返回 null。
 * urlPath 形如 "/drafts/A.png"（已 URL 编码或未编码都行）。
 */
export function resolveDraftPath(pkgDir: string | null, urlPath: string): string | null {
  if (!pkgDir) return null;
  let rel: string;
  try { rel = decodeURIComponent(urlPath); } catch { return null; }
  if (rel.includes('\0')) return null;
  rel = rel.replace(/^\/+/, '');
  if (!rel) return null;
  const root = resolve(pkgDir);
  const abs = resolve(root, rel);
  if (abs !== root && !abs.startsWith(root + sep)) return null;
  if (!IMAGE_EXT.has(extname(abs).toLowerCase())) return null;
  if (!existsSync(abs)) return null;
  let real: string;
  let realRoot: string;
  try { real = realpathSync(abs); realRoot = realpathSync(root); } catch { return null; }
  if (!real.startsWith(realRoot + sep)) return null;
  return real;
}
