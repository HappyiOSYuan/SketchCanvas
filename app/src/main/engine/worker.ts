/** utilityProcess 入口：推理和 PDF 渲染都在这里，不占主进程。首次用到才加载，加载失败下次重试。 */
import type { Ocr } from './ocrRun';
import type { PdfEngine } from './pdfRender';
import type { EngineNote, EngineReply, EngineRequest, Note } from './protocol';

let ocr: Promise<Ocr> | null = null;
let pdf: Promise<PdfEngine> | null = null;

async function handle(req: EngineRequest, note: Note): Promise<unknown> {
  note(`${req.kind} start: electron ${process.versions.electron}, node ${process.versions.node}, ${process.platform}-${process.arch}`);
  if (req.kind === 'ocr') {
    ocr ??= import('./ocrRun').then((m) => m.loadOcr(req.modelDir)).catch((e) => { ocr = null; throw e; });
    return (await ocr).lines(req.image);
  }
  pdf ??= import('./pdfRender').then((m) => m.loadPdfEngine()).catch((e) => { pdf = null; throw e; });
  try {
    const engine = await pdf;
    note('pdfium loaded');
    return engine.render(req.data, req.maxPages, note);
  } catch (e) {
    pdf = null; // wasm 出错后状态不可信，下次重建
    throw e;
  }
}

const send = (m: EngineReply | EngineNote) => process.parentPort.postMessage(m);

process.parentPort.on('message', (e) => {
  const { id, req } = e.data as { id: number; req: EngineRequest };
  const note: Note = (text) => send({ id, note: text });
  void handle(req, note)
    .catch((err: unknown) => {
      note(`error: ${err instanceof Error ? err.stack ?? err.message : String(err)}`);
      return null;
    })
    .then((result) => send({ id, result }));
});
