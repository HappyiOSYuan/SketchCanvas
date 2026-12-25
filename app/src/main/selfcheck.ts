/**
 * `--shot --selfcheck=<out.json>`：用应用自己的识别 / PDF 入口跑一遍引擎，结果写成 JSON。
 * 给 CI 验证安装后的程序用；图和 PDF 现场画，不读任何用户文件。
 *
 * 三份 PDF 分开跑，失败时能看出是哪一层：
 *   plain   手写的西文 PDF（用内置字体）——引擎本身能不能在引擎进程里跑
 *   cjk     引用未嵌入的 SimSun——系统字体回退，渲染结果不能是空白
 *   printed Electron printToPDF 打出的两页
 */
import { app, BrowserWindow, nativeImage } from 'electron';
import { writeFileSync } from 'node:fs';
import { takeEngineDiagnostics } from './engine/client';
import { navtitleBinary, ocrNavTitle } from './ocr';
import { pdfpagesBinary, renderPdf } from './pdf';

export const SELFCHECK_TITLE = '我的便签';
const PAGES = 2;

const page = (html: string) => `data:text/html;charset=utf-8,${encodeURIComponent(`<!doctype html><meta charset="utf-8">${html}`)}`;

/** 一张手机页面图：导航栏居中标题 + 几行正文 */
const DRAW = `(() => {
  const c = document.createElement('canvas');
  c.width = 750; c.height = 1334;
  const g = c.getContext('2d');
  g.fillStyle = '#fff'; g.fillRect(0, 0, c.width, c.height);
  g.fillStyle = '#000'; g.textAlign = 'center'; g.textBaseline = 'middle';
  g.font = '600 40px "Microsoft YaHei", "PingFang SC", sans-serif';
  g.fillText(${JSON.stringify(SELFCHECK_TITLE)}, 375, 110);
  g.font = '28px "Microsoft YaHei", "PingFang SC", sans-serif';
  ['今天的会议记录', '周末采购清单', '读书笔记'].forEach((s, i) => g.fillText(s, 375, 320 + i * 120));
  return c.toDataURL('image/png').split(',')[1];
})()`;

/** 单页 300×200pt 的最小 PDF。objs 里 1、2 是目录和页树，3 是页面，4 是内容流，5 起是字体。 */
function tinyPdf(content: string, fonts: string[]): Uint8Array {
  const objs = [
    '<< /Type /Catalog /Pages 2 0 R >>',
    '<< /Type /Pages /Kids [3 0 R] /Count 1 >>',
    '<< /Type /Page /Parent 2 0 R /MediaBox [0 0 300 200] /Resources << /Font << /F1 5 0 R >> >> /Contents 4 0 R >>',
    `<< /Length ${content.length} >>\nstream\n${content}\nendstream`,
    ...fonts,
  ];
  let out = '%PDF-1.5\n';
  const offs = objs.map((o, i) => { const at = out.length; out += `${i + 1} 0 obj\n${o}\nendobj\n`; return at; });
  const xref = out.length;
  out += `xref\n0 ${objs.length + 1}\n0000000000 65535 f \n${offs.map((o) => `${String(o).padStart(10, '0')} 00000 n \n`).join('')}`;
  out += `trailer\n<< /Size ${objs.length + 1} /Root 1 0 R >>\nstartxref\n${xref}\n%%EOF\n`;
  return new TextEncoder().encode(out);
}

const PLAIN = () => tinyPdf('BT /F1 24 Tf 60 100 Td (Self check) Tj ET', ['<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>']);

/** 字体只有名字和字符集，没有字形数据 */
const CJK = () => {
  const text = [...SELFCHECK_TITLE].map((c) => c.charCodeAt(0).toString(16).padStart(4, '0')).join('');
  return tinyPdf(`BT /F1 32 Tf 60 100 Td <${text}> Tj ET`, [
    '<< /Type /Font /Subtype /Type0 /BaseFont /SimSun /Encoding /UniGB-UCS2-H /DescendantFonts [6 0 R] >>',
    '<< /Type /Font /Subtype /CIDFontType2 /BaseFont /SimSun /CIDSystemInfo << /Registry (Adobe) /Ordering (GB1) /Supplement 4 >> /FontDescriptor 7 0 R /DW 1000 >>',
    '<< /Type /FontDescriptor /FontName /SimSun /Flags 6 /FontBBox [0 -140 1000 860] /ItalicAngle 0 /Ascent 860 /Descent -140 /CapHeight 680 /StemV 80 >>',
  ]);
};

/** 渲染出的页面上有没有深色像素 */
function hasInk(png: Uint8Array): boolean {
  const data = nativeImage.createFromBuffer(Buffer.from(png)).toBitmap();
  for (let i = 0; i < data.length; i += 4) if (data[i] + data[i + 1] + data[i + 2] < 384) return true;
  return false;
}

interface PdfCheck {
  ok: boolean;
  bytes: number;
  pages: number;
  total: number;
  ink: boolean;
  error?: string;
  /** 引擎的记录；原生引擎下为空 */
  log: string[];
  /** 只在失败时带上输入，便于在别的机器上复现 */
  input?: string;
}

export async function runSelfCheck(out: string): Promise<boolean> {
  const result: { ok: boolean; title: string | null; expected: string; pages: number; total: number; error?: string; ocrLog?: string[]; pdf: Record<string, PdfCheck> } =
    { ok: false, title: null, expected: SELFCHECK_TITLE, pages: 0, total: 0, pdf: {} };
  const win = new BrowserWindow({ show: false, width: 400, height: 600 });
  const where = { appPath: app.getAppPath(), packaged: app.isPackaged, resourcesPath: process.resourcesPath };

  const check = async (name: string, pages: number, make: () => Uint8Array | Promise<Uint8Array>) => {
    const c: PdfCheck = { ok: false, bytes: 0, pages: 0, total: 0, ink: false, log: [] };
    result.pdf[name] = c;
    let input: Uint8Array | null = null;
    try {
      takeEngineDiagnostics();
      input = await make();
      c.bytes = input.length;
      const r = await renderPdf(input, { binary: pdfpagesBinary(where) });
      c.pages = r?.pages.filter((p) => p.length > 0).length ?? 0;
      c.total = r?.total ?? 0;
      c.ink = !!r && r.pages.length > 0 && r.pages.every(hasInk);
      c.ok = c.pages === pages && c.total === pages && c.ink;
    } catch (e) {
      c.error = String(e);
    }
    c.log = takeEngineDiagnostics();
    if (!c.ok && input && input.length < 200_000) c.input = Buffer.from(input).toString('base64');
  };

  try {
    await win.loadURL(page(''));
    const png = new Uint8Array(Buffer.from(await win.webContents.executeJavaScript(DRAW) as string, 'base64'));
    result.title = await ocrNavTitle(png, { binary: navtitleBinary(where) });
    const ocrLog = takeEngineDiagnostics();
    if (result.title?.replace(/\s/g, '') !== SELFCHECK_TITLE) result.ocrLog = ocrLog;

    await check('plain', 1, PLAIN);
    await check('cjk', 1, CJK);
    await check('printed', PAGES, async () => {
      await win.loadURL(page(`<h1>第 1 页</h1><div style="page-break-before:always"><h1>第 2 页</h1></div>`));
      return new Uint8Array(await win.webContents.printToPDF({}));
    });
    result.pages = result.pdf['printed'].pages;
    result.total = result.pdf['printed'].total;
    result.ok = result.title?.replace(/\s/g, '') === SELFCHECK_TITLE && Object.values(result.pdf).every((c) => c.ok);
  } catch (e) {
    result.error = String(e);
  }
  win.destroy();
  writeFileSync(out, JSON.stringify(result, null, 2));
  return result.ok;
}
