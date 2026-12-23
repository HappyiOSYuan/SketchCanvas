import { t } from './i18n';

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

export interface DecodedSheet { bitmap: ImageBitmap; width: number; height: number; data: Uint8ClampedArray }

/** PNG 字节 → 位图 + RGBA 像素（给拆图用）。 */
export async function decodeSheet(png: Uint8Array): Promise<DecodedSheet> {
  const bitmap = await createImageBitmap(new Blob([png as BlobPart], { type: 'image/png' }));
  const canvas = document.createElement('canvas');
  canvas.width = bitmap.width;
  canvas.height = bitmap.height;
  const ctx = canvas.getContext('2d', { willReadFrequently: true })!;
  ctx.drawImage(bitmap, 0, 0);
  return { bitmap, width: bitmap.width, height: bitmap.height, data: ctx.getImageData(0, 0, bitmap.width, bitmap.height).data };
}

/** 从位图裁出一块，存成 PNG 字节。 */
export async function cropPng(bitmap: ImageBitmap, box: { x: number; y: number; w: number; h: number }): Promise<Uint8Array> {
  const x = Math.max(0, Math.round(box.x));
  const y = Math.max(0, Math.round(box.y));
  const w = Math.max(1, Math.min(bitmap.width - x, Math.round(box.w)));
  const h = Math.max(1, Math.min(bitmap.height - y, Math.round(box.h)));
  const canvas = document.createElement('canvas');
  canvas.width = w;
  canvas.height = h;
  canvas.getContext('2d')!.drawImage(bitmap, x, y, w, h, 0, 0, w, h);
  const blob = await new Promise<Blob | null>((r) => canvas.toBlob(r, 'image/png'));
  if (!blob) throw new Error(t('裁图失败'));
  return new Uint8Array(await blob.arrayBuffer());
}

/** RGBA 像素 → 位图（拆图时去掉连线后的整张图，裁页面用）。 */
export function bitmapFrom(data: Uint8ClampedArray, width: number, height: number): Promise<ImageBitmap> {
  return createImageBitmap(new ImageData(new Uint8ClampedArray(data), width, height));
}
