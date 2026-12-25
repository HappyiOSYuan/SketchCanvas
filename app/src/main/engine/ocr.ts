/** 主进程里的 OCR 入口：nativeImage 解码字节（只认 PNG / JPEG），像素交给引擎进程。 */
import { readFile } from 'node:fs/promises';
import { noteEngine, runEngine } from './client';
import type { EngineLine } from './ocrCore';
import { ocrModelDir } from './select';

/** 首次要加载模型，超大拼图要切很多块 */
const TIMEOUT_MS = 60_000;

export async function jsOcr(image: string | Uint8Array): Promise<EngineLine[] | null> {
  try {
    const { app, nativeImage } = await import('electron');
    const bytes = typeof image === 'string' ? await readFile(image) : image;
    const img = nativeImage.createFromBuffer(Buffer.from(bytes.buffer, bytes.byteOffset, bytes.byteLength));
    if (img.isEmpty()) {
      noteEngine(`ocr: cannot decode image (${bytes.length} bytes)`);
      return null;
    }
    const { width, height } = img.getSize();
    const modelDir = ocrModelDir({ appPath: app.getAppPath(), packaged: app.isPackaged, resourcesPath: process.resourcesPath });
    return await runEngine({ kind: 'ocr', modelDir, image: { width, height, data: img.toBitmap() } }, TIMEOUT_MS);
  } catch (e) {
    noteEngine(`ocr failed in main: ${String(e)}`);
    return null;
  }
}
