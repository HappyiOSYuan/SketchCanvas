/** utilityProcess 入口：推理和 PDF 渲染都在这里，不占主进程。首次用到才加载，加载失败下次重试。 */
import type { Ocr } from './ocrRun';
import type { PdfEngine } from './pdfRender';
import type { EngineReply, EngineRequest } from './protocol';

let ocr: Promise<Ocr> | null = null;
let pdf: Promise<PdfEngine> | null = null;

async function handle(req: EngineRequest): Promise<unknown> {
  if (req.kind === 'ocr') {
    ocr ??= import('./ocrRun').then((m) => m.loadOcr(req.modelDir)).catch((e) => { ocr = null; throw e; });
    return (await ocr).lines(req.image);
  }
  pdf ??= import('./pdfRender').then((m) => m.loadPdfEngine()).catch((e) => { pdf = null; throw e; });
  try {
    return (await pdf).render(req.data, req.maxPages);
  } catch (e) {
    pdf = null; // wasm 出错后状态不可信，下次重建
    throw e;
  }
}

process.parentPort.on('message', (e) => {
  const { id, req } = e.data as { id: number; req: EngineRequest };
  void handle(req)
    .catch((err: unknown) => { console.error('[engine]', err); return null; })
    .then((result) => process.parentPort.postMessage({ id, result } satisfies EngineReply));
});
