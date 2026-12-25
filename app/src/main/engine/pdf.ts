/** 主进程里的 PDF 入口。 */
import { readFile } from 'node:fs/promises';
import { noteEngine, runEngine } from './client';

const TIMEOUT_MS = 180_000;

export async function jsRenderPdf(pdf: string | Uint8Array, maxPages: number): Promise<{ pages: Uint8Array[]; total: number } | null> {
  try {
    const data = typeof pdf === 'string' ? new Uint8Array(await readFile(pdf)) : pdf;
    return await runEngine({ kind: 'pdf', data, maxPages }, TIMEOUT_MS);
  } catch (e) {
    noteEngine(`pdf failed in main: ${String(e)}`);
    return null;
  }
}
