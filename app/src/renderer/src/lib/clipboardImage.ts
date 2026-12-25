/** 剪贴板取图：主进程解不开的图片文件在这里用 Chromium 转成 PNG；解不开的给出提示文字。 */
import type { ClipboardFileImage } from '../../../shared/api';
import { fileToPng } from './image';
import { t } from './i18n';

export const unsupportedImage = () => t('这种图片（HEIC / TIFF）在 Windows 上打不开，请先转成 PNG 或 JPG');

type Decode = (file: Blob) => Promise<Uint8Array>;

export async function fileImageToPng(f: ClipboardFileImage, decode: Decode = fileToPng): Promise<{ png: Uint8Array } | { error: string }> {
  if (f.kind === 'unsupported') return { error: unsupportedImage() };
  if (f.kind === 'encoded') {
    try { return { png: await decode(new Blob([f.bytes as BlobPart], { type: f.mime })) }; } catch { /* 文件坏了 */ }
  }
  return { error: t('这张图读不出来') };
}

export async function clipboardPng(): Promise<{ png: Uint8Array } | { error: string }> {
  const r = await window.sa.readClipboardImage();
  if (!r) return { error: t('剪贴板里没有图片') };
  return r instanceof Uint8Array ? { png: r } : fileImageToPng(r);
}

/** 整页粘贴用：和 readClipboardPages 同形，图片文件转好后当作一页图 */
export async function clipboardPages(): Promise<{ pages: Uint8Array[]; total: number; pdf: boolean } | { error: string } | null> {
  const r = await window.sa.readClipboardPages();
  if (!r || !('kind' in r)) return r;
  const one = await fileImageToPng(r);
  return 'error' in one ? one : { pages: [one.png], total: 1, pdf: false };
}
