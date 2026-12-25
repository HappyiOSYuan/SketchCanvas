import { execFile } from 'node:child_process';
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { jsRenderPdf } from './engine/pdf';
import { useJsEngine } from './engine/select';

/** 一次最多渲染这么多页（每页都会走一遍拆图浮层） */
export const PDF_MAX_PAGES = 20;

export interface PdfPages { pages: Uint8Array[]; total: number }

/** 解析 pdfpages 的 JSON 输出：{"pages":[路径…],"total":n}；坏数据 / error 返回 null。 */
export function parsePdfPages(stdout: string): { paths: string[]; total: number } | null {
  try {
    const o = JSON.parse(stdout) as { pages?: unknown; total?: unknown; error?: unknown };
    if (o.error || !Array.isArray(o.pages) || typeof o.total !== 'number') return null;
    const paths = o.pages.filter((p): p is string => typeof p === 'string');
    return { paths, total: o.total };
  } catch {
    return null;
  }
}

/** pdfpages 二进制：打包后在 process.resourcesPath，开发时在 app/resources/。 */
export function pdfpagesBinary(dev: { appPath: string; packaged: boolean; resourcesPath: string }): string {
  return dev.packaged ? join(dev.resourcesPath, 'pdfpages') : join(dev.appPath, 'resources', 'pdfpages');
}

/** 看起来是 PDF（文件头 %PDF-） */
export const isPdf = (b: Uint8Array) => b.length > 5 && b[0] === 0x25 && b[1] === 0x50 && b[2] === 0x44 && b[3] === 0x46 && b[4] === 0x2d;

/**
 * 把 PDF（文件路径或字节）每页渲染成 PNG 字节（长边约 4800px，2–8 倍）。工具不存在 / 读不了 / 超时都返回 null。
 * total 是 PDF 总页数，可能大于 pages.length（超过 PDF_MAX_PAGES 的不渲染）。
 */
export function renderPdf(pdf: string | Uint8Array, deps: { binary: string }): Promise<PdfPages | null> {
  if (useJsEngine()) return jsRenderPdf(pdf, PDF_MAX_PAGES);
  if (!existsSync(deps.binary)) return Promise.resolve(null);
  let tmp: string;
  let file: string;
  try {
    tmp = mkdtempSync(join(tmpdir(), 'sa-pdf-'));
    if (typeof pdf === 'string') file = pdf;
    else { file = join(tmp, 'in.pdf'); writeFileSync(file, pdf); }
  } catch { return Promise.resolve(null); }
  return new Promise((resolve) => {
    execFile(deps.binary, [file, tmp, 'auto', String(PDF_MAX_PAGES)], { timeout: 60_000, maxBuffer: 8 * 1024 * 1024 }, (err, stdout) => {
      let out: PdfPages | null = null;
      const parsed = err ? null : parsePdfPages(stdout);
      if (parsed) {
        try { out = { pages: parsed.paths.map((p) => new Uint8Array(readFileSync(p))), total: parsed.total }; } catch { out = null; }
      }
      rmSync(tmp, { recursive: true, force: true });
      resolve(out);
    });
  });
}

/** NSFilenamesPboardType 的 plist 文本 → 路径列表（只取 <string>，解开 XML 转义）。 */
export function filePathsFromPlist(plist: string): string[] {
  const unesc = (t: string) => t.replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&apos;/g, "'").replace(/&amp;/g, '&');
  return [...plist.matchAll(/<string>([^<]*)<\/string>/g)].map((m) => unesc(m[1])).filter((p) => p.startsWith('/'));
}
