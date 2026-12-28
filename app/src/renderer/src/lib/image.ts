import { t } from './i18n';
import { cropRect } from './sheetCache';

const PNG_MAGIC = [0x89, 0x50, 0x4e, 0x47];

export const isPng = (b: Uint8Array) => PNG_MAGIC.every((v, i) => b[i] === v);

/** 任意图片文件（粘贴 / 拖入 / 选择）统一存成 PNG 字节，草稿图固定叫 drafts/<id>.png。 */
export async function fileToPng(file: Blob): Promise<Uint8Array> {
  const raw = new Uint8Array(await file.arrayBuffer());
  if (isPng(raw)) return raw;
  const bmp = await createImageBitmap(file);
  const canvas = document.createElement('canvas');
  canvas.width = bmp.width;
  canvas.height = bmp.height;
  canvas.getContext('2d')!.drawImage(bmp, 0, 0);
  const blob = await new Promise<Blob | null>((r) => canvas.toBlob(r, 'image/png'));
  if (!blob) throw new Error(t('图片转 PNG 失败'));
  return new Uint8Array(await blob.arrayBuffer());
}

/** 从位图裁出一块，存成 PNG 字节。 */
export async function cropPng(bitmap: ImageBitmap, box: { x: number; y: number; w: number; h: number }): Promise<Uint8Array> {
  const { x, y, w, h } = cropRect(bitmap, box);
  const canvas = document.createElement('canvas');
  canvas.width = w;
  canvas.height = h;
  canvas.getContext('2d')!.drawImage(bitmap, x, y, w, h, 0, 0, w, h);
  const blob = await new Promise<Blob | null>((r) => canvas.toBlob(r, 'image/png'));
  if (!blob) throw new Error(t('裁图失败'));
  return new Uint8Array(await blob.arrayBuffer());
}
