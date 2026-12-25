/**
 * 绝对路径的跨平台处理（主进程和渲染进程共用，纯文本运算）。
 * win32：认 \ 和 /、盘符、UNC，比较不分大小写；其他平台只认 /，行为和原来一样。
 * 需求包内的相对路径和写进 spec.yaml 的路径一律用 /。
 */
import { currentPlatform } from './platform';
import type { Platform } from './platform';

/** win32 下把 \ 换成 /；其他平台 \ 是合法的文件名字符，原样返回 */
export function toSlash(p: string, platform: Platform = currentPlatform()): string {
  return platform === 'win32' ? p.replace(/\\/g, '/') : p;
}

export function splitPath(p: string, platform: Platform = currentPlatform()): string[] {
  return toSlash(p, platform).split('/').filter(Boolean);
}

/** 最后一段；取不到就原样返回 */
export function baseName(p: string, platform: Platform = currentPlatform()): string {
  return splitPath(p, platform).pop() ?? p;
}

/** 比较路径用的形式：win32 统一 /、小写 */
export function foldPath(p: string, platform: Platform = currentPlatform()): string {
  return platform === 'win32' ? toSlash(p, platform).toLowerCase() : p;
}

/** 家目录下的路径写成 ~/…；win32 下输出一律用 /（不在家目录下的也是） */
export function tildePath(p: string, home: string, platform: Platform = currentPlatform()): string {
  const s = toSlash(p, platform);
  const h = toSlash(home, platform).replace(/\/+$/, '');
  if (!h) return s;
  const a = foldPath(s, platform);
  const b = foldPath(h, platform);
  if (a === b) return '~';
  return a.startsWith(`${b}/`) ? `~/${s.slice(h.length + 1)}` : s;
}

/** Windows 上的盘符路径（含 C:x 这种盘符相对写法）、UNC、根开头的路径 */
export function isWin32Rooted(p: string): boolean {
  return /^([A-Za-z]:|[\\/])/.test(p);
}

const WIN_BAD_CHARS = /[<>:"|?*\x00-\x1f]/;
const WIN_RESERVED = /^(con|prn|aux|nul|com[1-9¹²³]|lpt[1-9¹²³])( *\..*)?$/i;

/**
 * 单个文件 / 文件夹名在 Windows 上建不出来（两个平台都按这条拒绝新名字，包要能跨机器用）。
 * 路径分隔符由调用方另行检查。
 */
export function badFileName(name: string): boolean {
  return WIN_BAD_CHARS.test(name) || WIN_RESERVED.test(name) || /[. ]$/.test(name);
}

/** Windows 上按扩展名分图片文件：native = nativeImage 能解；decode = 只有 Chromium 能解；unsupported = 都解不开。不是图片返回 null。 */
export function winImageFileKind(path: string): 'native' | 'decode' | 'unsupported' | null {
  if (/\.(png|jpe?g)$/i.test(path)) return 'native';
  if (/\.(webp|gif|bmp)$/i.test(path)) return 'decode';
  return /\.(hei[cf]|tiff?)$/i.test(path) ? 'unsupported' : null;
}
