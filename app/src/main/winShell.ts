import type { ClipboardFileImage } from '../shared/api';
import { winImageFileKind } from '../shared/paths';
/** Windows 外壳用到的纯函数（不引 electron，单元测试直接跑）。 */

/** 剪贴板 FileNameW：UTF-16LE、NUL 结尾的一个文件路径；没有返回 []。 */
export function parseFileNameW(buf: Uint8Array): string[] {
  const text = Buffer.from(buf.buffer, buf.byteOffset, buf.byteLength - (buf.byteLength % 2)).toString('utf16le');
  const end = text.indexOf('\0');
  const path = end < 0 ? text : text.slice(0, end);
  return path ? [path] : [];
}

/** 界面按哪个平台画：截图模式可以用 --platform=win32 在 mac 上出 Windows 布局的图。 */
export function uiPlatformOf(argv: readonly string[], isShot: boolean, platform: string): string {
  const arg = isShot ? argv.find((a) => a.startsWith('--platform=')) : undefined;
  return arg ? arg.slice('--platform='.length) : platform;
}

/** nativeImage 解不开的图片文件：Chromium 能解的（webp / gif / bmp）把字节交给界面转 PNG，其余让界面提示换格式。 */
export function foreignImage(file: string, read: () => Uint8Array): ClipboardFileImage {
  const kind = winImageFileKind(file);
  if (kind !== 'decode') return { kind: kind === 'unsupported' ? 'unsupported' : 'unreadable' };
  try {
    return { kind: 'encoded', bytes: new Uint8Array(read()), mime: `image/${file.slice(file.lastIndexOf('.') + 1).toLowerCase()}` };
  } catch { return { kind: 'unreadable' }; }
}
