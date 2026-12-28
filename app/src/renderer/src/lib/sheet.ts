/** 拆图的计算部分：Worker 和主线程退路共用，所以这里不碰界面、不引文案。 */
import { inpaint, splitSheet } from './splitSheet';
import type { SheetBox } from './splitSheet';

export interface DecodedSheet { bitmap: ImageBitmap; width: number; height: number; data: Uint8ClampedArray }

/** clean = 去掉连线后的整张图（裁页面用）；没有连线时就是 bitmap 本身 */
export interface SheetWork { bitmap: ImageBitmap; clean: ImageBitmap; width: number; height: number; boxes: SheetBox[] }

/** PNG 字节 → 位图 + RGBA 像素（给拆图用）。 */
export async function decodeSheet(png: Uint8Array): Promise<DecodedSheet> {
  const bitmap = await createImageBitmap(new Blob([png as BlobPart], { type: 'image/png' }));
  const canvas = typeof document === 'undefined' ? new OffscreenCanvas(bitmap.width, bitmap.height) : document.createElement('canvas');
  canvas.width = bitmap.width;
  canvas.height = bitmap.height;
  const ctx = canvas.getContext('2d', { willReadFrequently: true }) as CanvasRenderingContext2D;
  ctx.drawImage(bitmap, 0, 0);
  return { bitmap, width: bitmap.width, height: bitmap.height, data: ctx.getImageData(0, 0, bitmap.width, bitmap.height).data };
}

/** RGBA 像素 → 位图。 */
export function bitmapFrom(data: Uint8ClampedArray, width: number, height: number): Promise<ImageBitmap> {
  return createImageBitmap(new ImageData(new Uint8ClampedArray(data), width, height));
}

/** 切框 + 擦连线。切出不到 2 块返回 null（照旧建一页），位图在这里就关掉。 */
export async function splitDecoded(sheet: DecodedSheet): Promise<SheetWork | null> {
  const res = splitSheet(sheet);
  if (res.boxes.length < 2) { sheet.bitmap.close(); return null; }
  // 页面之间的连线（箭头、虚线）擦掉并按周围补色，裁出来的页面图里不带线；整张存档仍用原图
  let clean = sheet.bitmap;
  if (res.connectors) { try { clean = await bitmapFrom(inpaint(sheet, res.connectors, res.bg), sheet.width, sheet.height); } catch { clean = sheet.bitmap; } }
  return { bitmap: sheet.bitmap, clean, width: sheet.width, height: sheet.height, boxes: res.boxes };
}
