/**
 * `--shot --selfcheck=<out.json>`：用应用自己的识别 / PDF 入口跑一遍引擎，结果写成 JSON。
 * 给 CI 验证安装后的程序用；图和 PDF 现场画，不读任何用户文件。
 */
import { app, BrowserWindow } from 'electron';
import { writeFileSync } from 'node:fs';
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

export async function runSelfCheck(out: string): Promise<boolean> {
  const result: { ok: boolean; title: string | null; expected: string; pages: number; total: number; error?: string } =
    { ok: false, title: null, expected: SELFCHECK_TITLE, pages: 0, total: 0 };
  const win = new BrowserWindow({ show: false, width: 400, height: 600 });
  try {
    const where = { appPath: app.getAppPath(), packaged: app.isPackaged, resourcesPath: process.resourcesPath };
    await win.loadURL(page(''));
    const png = new Uint8Array(Buffer.from(await win.webContents.executeJavaScript(DRAW) as string, 'base64'));
    result.title = await ocrNavTitle(png, { binary: navtitleBinary(where) });
    await win.loadURL(page(`<h1>第 1 页</h1><div style="page-break-before:always"><h1>第 2 页</h1></div>`));
    const pdf = new Uint8Array(await win.webContents.printToPDF({}));
    const r = await renderPdf(pdf, { binary: pdfpagesBinary(where) });
    result.pages = r?.pages.filter((p) => p.length > 0).length ?? 0;
    result.total = r?.total ?? 0;
    result.ok = result.title?.replace(/\s/g, '') === SELFCHECK_TITLE && result.pages === PAGES && result.total === PAGES;
  } catch (e) {
    result.error = String(e);
  }
  win.destroy();
  writeFileSync(out, JSON.stringify(result, null, 2));
  return result.ok;
}
