/**
 * PDF → 每页 PNG（PDFium wasm）。行为逐条对应 native/pdfpages.swift：
 * cropBox、白底、1 倍下找内容范围、四周留 1% 白边、2–12 倍、长边 ≤6000、最多 maxPages 页。
 * 页面大小取显示出来的大小（已计入旋转）。只渲染内容所在区域。
 */
import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import type { WrappedPdfiumModule } from '@embedpdf/pdfium';
import { fontCandidates, fontDirs, fontTable } from './fonts';
import { encodePng } from './png';
import type { Note } from './protocol';

export interface Area { x: number; y: number; w: number; h: number }

/** RGBA 位图里非白内容的像素范围（三通道和 <735），全白返回 null。 */
export function inkBounds(rgba: Uint8Array, w: number, h: number): { x0: number; y0: number; x1: number; y1: number } | null {
  let x0 = w, x1 = -1, y0 = h, y1 = -1;
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const i = (y * w + x) * 4;
      if (rgba[i] + rgba[i + 1] + rgba[i + 2] < 735) {
        if (x < x0) x0 = x;
        if (x > x1) x1 = x;
        if (y < y0) y0 = y;
        if (y > y1) y1 = y;
      }
    }
  }
  return x1 < 0 ? null : { x0, y0, x1, y1 };
}

/** 内容范围 + 1% 白边，限制在页面内（页面坐标，单位 pt，原点左上）。 */
export function contentArea(ink: { x0: number; y0: number; x1: number; y1: number }, pageW: number, pageH: number): Area {
  const m = Math.max(pageW, pageH) * 0.01;
  const x = Math.max(0, ink.x0 - m), y = Math.max(0, ink.y0 - m);
  return { x, y, w: Math.min(pageW, ink.x1 + 1 + m) - x, h: Math.min(pageH, ink.y1 + 1 + m) - y };
}

/** 让长边约 4800px（2–12 倍），长边不超过 6000px。 */
export function renderScale(w: number, h: number): number {
  const long = Math.max(w, h);
  const scale = Math.min(12, Math.max(2, 4800 / long));
  return long * scale > 6000 ? 6000 / long : scale;
}

export interface PdfEngine { render(pdf: Uint8Array, maxPages: number, note?: Note): { pages: Uint8Array[]; total: number } | null }

const BGRA_FORMAT = 4;
const FLAG_ANNOT = 0x01;
const FLAG_RGBA = 0x10; // FPDF_REVERSE_BYTE_ORDER

export async function loadPdfEngine(): Promise<PdfEngine> {
  const { init } = await import('@embedpdf/pdfium');
  const wasm = readFileSync(require.resolve('@embedpdf/pdfium/pdfium.wasm'));
  // thisProgram 默认取 process.argv[1]（安装路径）并写进 wasm 的环境变量，含中文会触发断言崩溃，这里固定为 ASCII
  const overrides = { wasmBinary: wasm.buffer.slice(wasm.byteOffset, wasm.byteOffset + wasm.byteLength) as ArrayBuffer, thisProgram: 'pdfium' };
  const m = await init(overrides);
  m.PDFiumExt_Init();
  let note: Note = () => {};
  installSystemFonts(m, (text) => note(text));
  const em = emscripten(m);
  const mem = em.wasmExports as unknown as { malloc(n: number): number; free(p: number): void };

  const alloc = (n: number) => {
    const p = mem.malloc(n);
    if (!p) throw new Error('pdfium: out of memory');
    return p;
  };

  /** 把页面里从 (ox, oy)pt 起的区域按 scale 渲染成 w×h 的 RGBA（白底） */
  function raster(page: number, ox: number, oy: number, scale: number, w: number, h: number): Uint8Array {
    const buf = alloc(w * h * 4);
    const extra = alloc(40); // FS_MATRIX（6 个 float）+ FS_RECTF（4 个 float）
    try {
      const bmp = m.FPDFBitmap_CreateEx(w, h, BGRA_FORMAT, buf, w * 4);
      if (!bmp) throw new Error('pdfium: bitmap');
      m.FPDFBitmap_FillRect(bmp, 0, 0, w, h, 0xffffffff);
      new Float32Array(em.HEAPU8.buffer, extra, 10).set([scale, 0, 0, scale, -ox * scale, -oy * scale, 0, 0, w, h]);
      m.FPDF_RenderPageBitmapWithMatrix(bmp, page, extra, extra + 24, FLAG_ANNOT | FLAG_RGBA);
      m.FPDFBitmap_Destroy(bmp);
      return em.HEAPU8.slice(buf, buf + w * h * 4);
    } finally {
      mem.free(extra);
      mem.free(buf);
    }
  }

  return {
    render(pdf, maxPages, report = () => {}) {
      note = report;
      note(`pdf input: ${pdf.length} bytes, head ${JSON.stringify(Buffer.from(pdf.subarray(0, 8)).toString('latin1'))}`);
      const data = alloc(pdf.length || 1);
      let doc = 0;
      try {
        em.HEAPU8.set(pdf, data);
        doc = m.FPDF_LoadMemDocument(data, pdf.length, '');
        if (!doc) {
          note(`FPDF_LoadMemDocument failed: error ${m.FPDF_GetLastError()}`); // 加密、损坏、不是 PDF
          return null;
        }
        const total = m.FPDF_GetPageCount(doc);
        const pages: Uint8Array[] = [];
        for (let i = 0; i < Math.min(total, maxPages); i++) {
          const page = m.FPDF_LoadPage(doc, i);
          if (!page) {
            note(`page ${i + 1}: FPDF_LoadPage failed`);
            continue;
          }
          try {
            const pw = m.FPDF_GetPageWidthF(page), ph = m.FPDF_GetPageHeightF(page);
            const w1 = Math.round(pw), h1 = Math.round(ph);
            note(`page ${i + 1}: ${pw}x${ph}pt`);
            if (w1 <= 0 || h1 <= 0) continue;
            const ink = inkBounds(raster(page, 0, 0, 1, w1, h1), w1, h1);
            const area = ink ? contentArea(ink, pw, ph) : { x: 0, y: 0, w: pw, h: ph };
            const scale = renderScale(area.w, area.h);
            const w = Math.round(area.w * scale), h = Math.round(area.h * scale);
            if (w <= 0 || h <= 0) continue;
            pages.push(encodePng(w, h, raster(page, area.x, area.y, scale, w, h)));
            note(`page ${i + 1}: rendered ${w}x${h}${ink ? '' : ' (blank)'}`);
          } finally {
            m.FPDF_ClosePage(page);
          }
        }
        return { pages, total };
      } finally {
        if (doc) m.FPDF_CloseDocument(doc);
        mem.free(data);
      }
    },
  };
}

/** 运行时有 HEAPU8（内存增长后会换新的），包里的类型没声明 */
const emscripten = (m: WrappedPdfiumModule) => m.pdfium as WrappedPdfiumModule['pdfium'] & { HEAPU8: Uint8Array };

/** 装一个 FPDF_SYSFONTINFO：PDFium 找不到嵌入字体时回调这里读系统字体文件。 */
function installSystemFonts(m: WrappedPdfiumModule, note: Note): void {
  const em = emscripten(m);
  const mem = em.wasmExports as unknown as { malloc(n: number): number };
  const fonts: { name: string; data: Uint8Array; charset: number }[] = []; // 句柄 = 下标 + 1
  const files = new Map<string, Uint8Array | null>();
  const read = (name: string) => {
    let d = files.get(name);
    if (d === undefined) {
      d = null;
      for (const dir of fontDirs()) {
        const p = join(dir, name);
        if (!existsSync(p)) continue;
        try { d = readFileSync(p); break; } catch (e) { note(`font read failed: ${String(e)}`); }
      }
      files.set(name, d);
    }
    return d;
  };
  const open = (face: string, charset: number, bold: boolean, serif: boolean): number => {
    for (const name of fontCandidates(face, charset, bold, serif)) {
      const data = read(name);
      if (data) {
        note(`font "${face}" (charset ${charset}) -> ${name}, ${data.length} bytes`);
        return fonts.push({ name, data, charset });
      }
    }
    note(`font "${face}" (charset ${charset}) -> builtin`);
    return 0;
  };
  // 回调里抛异常会把 wasm 调用栈打断，一律吞掉当作没有
  const safe = <A extends number[]>(fn: (...a: A) => number) => (...a: A) => { try { return fn(...a); } catch (e) { note(`font callback error: ${String(e)}`); return 0; } };

  const callbacks: [((...a: number[]) => unknown) | null, string][] = [
    [null, ''], // Release
    [null, ''], // EnumFonts
    [safe((_t: number, weight: number, _italic: number, charset: number, pitch: number, face: number) => open(em.UTF8ToString(face), charset, weight >= 600, (pitch & 0x10) !== 0)), 'iiiiiiii'], // MapFont
    [safe((_t: number, face: number) => open(em.UTF8ToString(face), 0, false, false)), 'iii'], // GetFont
    [safe((_t: number, h: number, table: number, buffer: number, size: number) => {
      const t = fonts[h - 1] && fontTable(fonts[h - 1].data, table >>> 0);
      if (!t) return 0;
      if (buffer && size >= t.length) em.HEAPU8.set(t, buffer);
      return t.length;
    }), 'iiiiii'], // GetFontData
    [safe((_t: number, h: number, buffer: number, size: number) => {
      const name = fonts[h - 1]?.name.replace(/^.*\//, '').replace(/\.\w+$/, '');
      if (!name) return 0;
      const bytes = Buffer.from(name + '\0');
      if (buffer && size >= bytes.length) em.HEAPU8.set(bytes, buffer);
      return bytes.length;
    }), 'iiiii'], // GetFaceName
    [safe((_t: number, h: number) => fonts[h - 1]?.charset ?? 1), 'iii'], // GetFontCharset
    [() => {}, 'vii'], // DeleteFont：句柄数很少，跟进程一起回收
  ];
  // struct { int version; 8 个函数指针 }，version=1
  const info = mem.malloc(36);
  const view = new Int32Array(em.HEAPU8.buffer, info, 9);
  const ptrs = callbacks.map(([fn, sig]) => (fn ? em.addFunction(fn as (...a: number[]) => number, sig) : 0));
  view.set([1, ...ptrs]);
  m.FPDF_SetSystemFontInfo(info);
}
