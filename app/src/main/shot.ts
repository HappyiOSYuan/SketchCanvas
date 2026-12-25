import { cpSync, existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { app, nativeImage } from 'electron';
import type { BrowserWindow } from 'electron';
import { parseDocument } from 'yaml';
import { createPackage } from './create';
import { openPackage } from './project';
import { addRecent } from './recent';

type CreateWindow = (o: { width?: number; height?: number; show?: boolean; query?: Record<string, string> }) => BrowserWindow;

const DEFAULT_OUT = join(tmpdir(), 'sketch-canvas-shots');
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

interface Shot {
  file: string;
  w: number;
  h: number;
  /** 要打开的需求包目录 */
  open?: string;
  /** 在渲染进程里依次执行的脚本（window.__sa 钩子），每步之间等一下 */
  steps?: string[];
  query?: Record<string, string>;
}

/**
 * 无界面截图（只用仓库里的虚构示例包 examples/demo）。examples/ 里的包只读打开，绝不写文件；
 * 要编辑的场景都先复制到输出目录的 shot-bundles/ 再操作。渲染进程的钩子（window.__sa）只在 ?shot=1 时存在。
 * 输出目录：环境变量 SA_SHOT_DIR，缺省 = 系统临时目录下的 sketch-canvas-shots。
 */
export async function runShots(deps: { createWindow: CreateWindow; recentFile: string }): Promise<void> {
  const outDir = process.env['SA_SHOT_DIR'] ?? DEFAULT_OUT;
  mkdirSync(outDir, { recursive: true });
  const bundles = join(outDir, 'shot-bundles');
  rmSync(bundles, { recursive: true, force: true });
  mkdirSync(bundles, { recursive: true });
  // 安装版里没有 examples：冒烟测试用 SA_SHOT_EXAMPLE 指到仓库里的示例包
  const example = process.env['SA_SHOT_EXAMPLE'] ?? join(app.getAppPath(), '..', 'examples', 'demo');
  const r = openPackage(example, true);
  if (r.ok) {
    const pages = Array.isArray(r.data.spec.screens) ? r.data.spec.screens.length : 0;
    addRecent(deps.recentFile, {
      path: r.data.dir,
      name: r.data.spec.module?.name ?? '便签',
      pages,
      designErrors: r.data.checks.design.filter((f) => f.level === 'error').length,
      designWarns: r.data.checks.design.filter((f) => f.level === 'warn').length,
      openedAt: Date.now(),
    });
  }

  // 03：空包 + 模拟粘贴 NoteList.png（带 / 不带文字识别）
  const repo03 = join(bundles, 'repo-03');
  mkdirSync(repo03, { recursive: true });
  const c03 = createPackage({ repo: repo03, name: '便签', prefix: 'Memo', dir: 'Modules/便签' });
  const repo03b = join(bundles, 'repo-03-ocr');
  mkdirSync(repo03b, { recursive: true });
  const c03b = createPackage({ repo: repo03b, name: '便签', prefix: 'Memo', dir: 'Modules/便签' });
  const png03 = readFileSync(join(example, 'drafts', 'NoteList.png')).toString('base64');

  // 可写副本
  const copy = (name: string) => {
    const dst = join(bundles, name);
    cpSync(example, dst, { recursive: true });
    return dst;
  };
  const w05 = copy('demo-05');
  const w16 = copy('demo-16');
  const w18 = copy('demo-18');
  const w18b = copy('demo-18b');
  const w06 = copy('demo-06');
  const w07 = copy('demo-day0');
  writeFileSync(join(w07, 'spec.yaml'), stripApis(readFileSync(join(example, 'spec.yaml'), 'utf8')));
  const w09 = copy('demo-09');
  const w10 = copy('demo-10');
  const w11a = build11a(bundles, example);
  const w11b = build11b(bundles, example);
  const w12 = build12(bundles, example);
  const w13a = copy('demo-13a');
  const w13b = copy('demo-13b');
  const w13c = copy('demo-13c');
  const w15 = build15(bundles, example);
  const w19 = build19(bundles, example, 'demo-19', true);
  const w19b = build19(bundles, example, 'demo-19b', false);
  const w20 = build20(bundles, example);
  const w21 = build21(bundles, example);
  const w22 = build22(bundles, example);
  const w24 = build24(bundles, example);
  const w25 = build25(bundles, example);
  const openSplit = `return await window.__sa.openSplit('${sheetBase64(example)}')`;

  const shots: Shot[] = [
    ...[500, 850, 1450].map((at, i) => ({ file: `app-shot-00-splash-${'abc'[i]}.png`, w: 1440, h: 900, query: { splashAt: String(at) } }) satisfies Shot),
    { file: 'app-shot-01.png', w: 1440, h: 900 },
    { file: 'app-shot-01s.png', w: 1280, h: 720 },
    { file: 'app-shot-01m-recent-menu.png', w: 1440, h: 900, steps: [`document.querySelector('.more-btn')?.click()`] },
    { file: 'app-shot-01t-trash-confirm.png', w: 1440, h: 900, steps: [`document.querySelector('.more-btn')?.click()`, `document.querySelector('[role=menuitem].danger')?.click()`] },
    { file: 'app-shot-04.png', w: 1440, h: 900, open: example },
    { file: 'app-shot-04s.png', w: 1280, h: 800, open: example },
    ...(c03.ok ? [{
      file: 'app-shot-03.png', w: 1440, h: 900, open: c03.dir,
      steps: [`window.__sa.paste('${png03}')`, 'window.__sa.finishRename()', 'window.__sa.fit()'],
    } satisfies Shot] : []),
    ...(c03b.ok ? [{
      file: 'app-shot-03-ocr.png', w: 1440, h: 900, open: c03b.dir,
      steps: [`window.__sa.paste('${png03}')`, 'await new Promise((r) => setTimeout(r, 2500))', 'window.__sa.finishRename()', 'window.__sa.fit()'],
    } satisfies Shot] : []),
    { file: 'app-shot-16-align-guides.png', w: 1440, h: 900, open: w16, steps: ['await window.__sa.fit()', 'return `guides: ${window.__sa.showGuides()}`'] },
    {
      // 中间帧：真点一张页面卡，浮卡从卡片长出来；动画停在一半（这一张不加 no-motion）
      file: 'app-shot-17-grow-mid.png', w: 1440, h: 900, open: w05, query: { motion: '1' },
      steps: [`const n = document.querySelector('.vue-flow__node'); n.dispatchEvent(new PointerEvent('pointerdown', { bubbles: true })); n.click(); await new Promise((r) => setTimeout(r, 60)); const as = document.getAnimations().filter((a) => a.effect?.getTiming().duration); as.forEach((a) => { a.pause(); a.currentTime = 70; }); return 'grow animations: ' + as.length`],
    },
    {
      file: 'app-shot-18-blank-page.png', w: 1440, h: 900, open: w18,
      steps: [`document.querySelector('[data-test="add-page"]').click(); await new Promise((r) => setTimeout(r, 400)); window.__sa.finishRename(); window.__sa.openSheet('Page1'); await new Promise((r) => setTimeout(r, 700)); window.__sa.flush(); await new Promise((r) => setTimeout(r, 600)); document.querySelector('[data-test="draft-none-on"]')?.scrollIntoView({ block: 'center' }); return window.__sa.state().screens.join(',')`],
    },
    {
      file: 'app-shot-18b-draft-none.png', w: 1440, h: 900, open: w18b,
      steps: [`document.querySelector('[data-test="add-page"]').click(); await new Promise((r) => setTimeout(r, 400)); window.__sa.finishRename(); window.__sa.openSheet('Page1'); await new Promise((r) => setTimeout(r, 700)); document.querySelector('[data-test="draft-none-on"]').click(); await new Promise((r) => setTimeout(r, 500)); document.querySelector('[data-test="draft-none-note"]')?.scrollIntoView({ block: 'center' }); await new Promise((r) => setTimeout(r, 300)); return 'ok'`],
    },
    { file: 'app-shot-05.png', w: 1440, h: 900, open: w05, steps: [`window.__sa.openSheet('NoteList', 'api')`] },
    {
      // 真点页面卡（动效开着）等动画播完：详情面板必须可见
      file: 'app-shot-17b-click-open.png', w: 1440, h: 900, open: w05, query: { motion: '1' },
      steps: [`await new Promise((r) => setTimeout(r, 2500)); const n0 = [...document.querySelectorAll('.vue-flow__node-page')].find((x) => x.textContent.includes('NoteList')) ?? document.querySelector('.vue-flow__node-page'); const r = n0.getBoundingClientRect(); const cx = r.left + 40, cy = r.top + 60; const n = document.elementFromPoint(cx, cy); const hit = n.closest('.vue-flow__node')?.className + ' / ' + n.className; const o = { bubbles: true, clientX: cx, clientY: cy, button: 0, pointerId: 1, isPrimary: true, view: window }; n.dispatchEvent(new PointerEvent('pointerdown', o)); n.dispatchEvent(new MouseEvent('mousedown', o)); n.dispatchEvent(new PointerEvent('pointerup', o)); n.dispatchEvent(new MouseEvent('mouseup', o)); n.dispatchEvent(new MouseEvent('click', o)); await new Promise((r) => setTimeout(r, 1500)); const sh = document.querySelector('.sheet'); const cs = sh ? getComputedStyle(sh) : null; return 'hit=' + hit + ' sheetId=' + window.__sa.state().sheetId + ' sheet=' + !!sh + ' op=' + (cs && cs.opacity) + ' tf=' + (cs && cs.transform) + ' anims=' + document.getAnimations().length`],
    },
    {
      file: 'app-shot-23-api-multi.png', w: 1440, h: 900, open: w05,
      steps: [`window.__sa.openSheet('NoteList', 'api'); await new Promise((r) => setTimeout(r, 600)); document.querySelector('[data-focus="api-pick"]').click(); await new Promise((r) => setTimeout(r, 500)); const rows = [...document.querySelectorAll('.pk-row:not(:disabled)')]; rows[0]?.click(); rows[1]?.click(); await new Promise((r) => setTimeout(r, 300)); return String(rows.length)`],
    },
    { file: 'app-shot-06.png', w: 1440, h: 900, open: w06, steps: [`window.__sa.openLinkBetween('NoteDetail', 'NoteEdit')`] },
    { file: 'app-shot-07.png', w: 1440, h: 900, open: w07, steps: ['window.__sa.openTodo()', `window.__sa.focusFinding('S02')`] },
    { file: 'app-shot-08.png', w: 1440, h: 900, open: w07, steps: [`window.__sa.openDialog('apis')`] },
    { file: 'app-shot-09.png', w: 1440, h: 900, open: w09, steps: [`window.__sa.openDialog('flows')`] },
    { file: 'app-shot-10.png', w: 1440, h: 900, open: w10, steps: ['await window.__sa.copyKickoff()'] },
    {
      file: 'app-shot-11a.png', w: 1440, h: 900, open: w11a,
      steps: [`window.__sa.hover('link:3')`, `window.__sa.failSave('无法写入 /Volumes/ios/ModuleDocs/Specs/压测（EACCES）：permission denied')`],
    },
    { file: 'app-shot-11b.png', w: 1440, h: 900, open: w11b },
    { file: 'app-shot-12-close-cards.png', w: 1440, h: 900, open: w12 },
    { file: 'app-shot-13a-split.png', w: 1440, h: 900, open: w13a, steps: [openSplit] },
    { file: 'app-shot-13b-split-done.png', w: 1440, h: 900, open: w13b, steps: [openSplit, 'await window.__sa.confirmSplit()', 'await window.__sa.fit()'] },
    {
      file: 'app-shot-13d-overview-zoom.png', w: 1440, h: 900, open: copy('demo-13d'),
      steps: [openSplit, 'await window.__sa.confirmSplit()', 'window.__sa.openOverview(); await new Promise((r) => setTimeout(r, 800))', `const m = document.querySelector('.viewer-mask'); for (let n = 0; n < 8; n++) m?.dispatchEvent(new WheelEvent('wheel', { deltaY: -120, clientX: 720, clientY: 450, bubbles: true, cancelable: true })); await new Promise((r) => setTimeout(r, 200)); return document.querySelector('.viewer-pct')?.textContent ?? 'no viewer'`],
    },
    { file: 'app-shot-15-existing-page.png', w: 1440, h: 900, open: w15, steps: [`window.__sa.openSheet('NoteDetail', 'basic')`] },
    {
      file: 'app-shot-15b-existing-autoname.png', w: 1440, h: 900, open: w15,
      steps: [
        `await window.__sa.rename('NoteDetail', 'Page1'); window.__sa.pickExisting('Page1', 'Modules/便签/Shared/GFNoteSheetVC.swift', 'GFNoteSheetVC'); await new Promise((r) => setTimeout(r, 600)); window.__sa.openSheet('NoteSheet', 'basic'); await new Promise((r) => setTimeout(r, 300)); document.querySelector('[data-test="api-remove"]')?.click(); await new Promise((r) => setTimeout(r, 400)); document.querySelector('[data-test="api-ex-hint"]')?.scrollIntoView(); return window.__sa.state().screens.join(',')`,
      ],
    },
    {
      file: 'app-shot-19-variants.png', w: 1440, h: 900, open: w19,
      steps: [`window.__sa.openSheet('NoteDetailV2', 'basic'); await new Promise((r) => setTimeout(r, 700)); await window.__sa.fit(); return window.__sa.state().screens.join(',')`],
    },
    {
      file: 'app-shot-19b-dup-name.png', w: 1440, h: 900, open: w19b,
      steps: [`window.__sa.openSheet('Page9', 'basic'); await new Promise((r) => setTimeout(r, 700)); const i = document.querySelector('[data-focus="basic-first"]'); i.focus(); i.value = 'NoteDetail'; i.dispatchEvent(new Event('input', { bubbles: true })); i.dispatchEvent(new FocusEvent('blur')); await new Promise((r) => setTimeout(r, 500)); document.querySelector('[data-test="dup-to-variant"]')?.scrollIntoView({ block: 'center' }); return document.querySelector('[data-test="dup-to-variant"]')?.textContent ?? 'no dup button'`],
    },
    ...[['20a-deal-stack', 150], ['20b-deal-mid', 760]].map(([n, at]) => ({ file: `app-shot-${n}.png`, w: 1440, h: 900, open: w20, query: { motion: '1', dealAt: String(at) } }) satisfies Shot),
    { file: 'app-shot-20c-deal-end.png', w: 1440, h: 900, open: w20, query: { motion: '1' }, steps: ['await new Promise((r) => setTimeout(r, 2200)); const cards = [...document.querySelectorAll(".vue-flow__node-page")].map((n) => n.getBoundingClientRect()); const bad = [...document.querySelectorAll(".vue-flow__edge-path")].filter((p) => { const r = p.getBoundingClientRect(); return !cards.some((c) => r.left < c.right + 16 && c.left < r.right + 16 && r.top < c.bottom + 16 && c.top < r.bottom + 16); }).length; const overlap = cards.filter((a, i) => cards.some((b, j) => j > i && a.left < b.right && b.left < a.right && a.top < b.bottom && b.top < a.bottom)).length; return `deal anims: ${document.getAnimations().filter((a) => a.effect?.getTiming().duration > 500).length}; edges misplaced: ${bad}; overlapping cards: ${overlap}`'] },
    { file: 'app-shot-21-link-colors.png', w: 1440, h: 900, open: w21, steps: ['await window.__sa.fit(); return \'ok\''] },
    { file: 'app-shot-22-pop-infer.png', w: 1440, h: 900, open: w22, steps: ['await window.__sa.fit(); return \'ok\''] },
    {
      // 24：NoteList 多一个待文档接口（顶栏徽标 + 待文档卡）
      file: 'app-shot-24-pending-api.png', w: 1440, h: 900, open: w24,
      steps: [`window.__sa.openSheet('NoteList', 'api'); await new Promise((r) => setTimeout(r, 700)); const c = document.querySelector('[data-pending="1"]'); c?.scrollIntoView({ block: 'center' }); await new Promise((r) => setTimeout(r, 300)); return (document.querySelector('[data-test="pending-badge"]')?.textContent ?? 'no badge') + ' / ' + (c ? 'card' : 'no card')`],
    },
    { file: 'app-shot-25-notes.png', w: 1440, h: 900, open: w25, steps: [`window.__sa.openDialog('notes')`] },
    { file: 'app-shot-25b-page-notes.png', w: 1440, h: 900, open: w25, steps: [`window.__sa.openSheet('NoteDetail', 'basic')`] },
    { file: 'app-shot-13c-attachments.png', w: 1440, h: 900, open: w13c, steps: [openSplit, 'await window.__sa.confirmSplit()', 'return `浮卡：${window.__sa.openFirstAttached()}`'] },
  ];

  // SA_PDF=<多页 PDF 路径>：再截开始页的多页 PDF 导入弹窗（网格 / 逐页大图）
  const pdf = process.env['SA_PDF'];
  if (pdf) {
    const open = `await window.__saStart.openPdf(${JSON.stringify(pdf)}); await new Promise((r) => setTimeout(r, 3000))`;
    shots.push(
      { file: 'app-shot-14a-pdf-grid.png', w: 1280, h: 720, steps: [open] },
      { file: 'app-shot-14b-pdf-page.png', w: 1280, h: 720, steps: [open, `document.querySelector('.pdf-import img, .pi-modal img')?.closest('button')?.click()`] },
      {
        file: 'app-shot-14c-pdf-zoom.png', w: 1280, h: 720,
        steps: [open, `document.querySelector('.pdf-import img, .pi-modal img')?.closest('button')?.click(); await new Promise((r) => setTimeout(r, 300))`, `document.querySelector('.pi-big')?.click(); await new Promise((r) => setTimeout(r, 800))`, `const m = document.querySelector('.pi-zoom'); for (let n = 0; n < 6; n++) m?.dispatchEvent(new WheelEvent('wheel', { deltaY: -120, clientX: 640, clientY: 360, bubbles: true, cancelable: true })); await new Promise((r) => setTimeout(r, 200)); return document.querySelector('.pi-zoom-pct')?.textContent ?? 'no zoom'`],
      },
    );
  }

  // SA_SPLASH_FRAMES=1：只导出开场动画逐帧（每 40ms 一帧），用来合成 README 里的动图
  if (process.env['SA_SPLASH_FRAMES']) {
    shots.length = 0;
    for (let at = 0; at <= 1850; at += 40) shots.push({ file: `splash-frame-${String(at).padStart(4, '0')}.png`, w: 960, h: 600, query: { splashAt: String(at) } });
  }
  const only = process.env['SA_SHOT_ONLY'];
  const list = only ? shots.filter((x) => x.file.includes(only)) : shots;
  for (const s of list) {
    const query: Record<string, string> = { shot: '1', ...(s.open ? { open: s.open } : {}), ...(s.query ?? {}) };
    const win = deps.createWindow({ width: s.w, height: s.h, show: false, query });
    win.webContents.on('console-message', (_e, level, message) => {
      if (level >= 2) process.stdout.write(`[渲染进程 ${s.file}] ${message.slice(0, 300)}\n`);
    });
    let ready = false;
    for (let i = 0; i < 80 && !ready; i++) {
      await sleep(250);
      ready = (await win.webContents.executeJavaScript('window.__saReady === true').catch(() => false)) as boolean;
    }
    await sleep(500);
    for (const step of s.steps ?? []) {
      const out = await win.webContents.executeJavaScript(`(async()=>{ ${step}; })()`).catch((e: Error) => process.stdout.write(`步骤失败 ${step.slice(0, 40)}：${e.message}\n`));
      if (typeof out === 'string') process.stdout.write(`${out}\n`);
      await sleep(450);
    }
    if (s.steps?.length) {
      await win.webContents.executeJavaScript('window.__sa && window.__sa.ready()').catch(() => false);
      await sleep(1000);
    } else await sleep(700);
    let img = await win.webContents.capturePage();
    // 屏幕比要出的图小时窗口会被系统缩小，缩放后比例和大小都会走样：写进日志，看图时别当成界面问题
    const [cw, ch] = win.getContentSize();
    if (cw !== s.w || ch !== s.h) process.stdout.write(`窗口被缩小到 ${cw}x${ch}（要 ${s.w}x${s.h}）\n`);
    if (img.getSize().width !== s.w) img = img.resize({ width: s.w, height: s.h, quality: 'best' });
    const out = join(outDir, s.file);
    writeFileSync(out, img.toPNG());
    process.stdout.write(`${ready ? '' : '(未等到 ready) '}${out}\n`);
    win.destroy();
  }
}

/** 拆图验收用的输入图（base64 PNG）：环境变量 SA_SHEET（PNG 路径）有值就用它，否则合成一张。 */
function sheetBase64(example: string): string {
  const env = process.env['SA_SHEET'];
  if (env && existsSync(env)) return readFileSync(env).toString('base64');
  return synthSheet(example);
}

/** 合成拼图：2 行 3 列，下排 demo 的 3 张草稿（缩小，加蓝色顶栏和黑框），上排前两列是画了几行字的白框（说明）。 */
function synthSheet(example: string): string {
  const imgs = ['NoteList', 'NoteDetail', 'NoteEdit'].map((n) => nativeImage.createFromPath(join(example, 'drafts', `${n}.png`)));
  const CW = 240;
  const CH = 426;
  const GX = 40;
  const GY = 34;
  const M = 12;
  const W = M * 2 + 3 * CW + 2 * GX;
  const H = M * 2 + 2 * CH + GY;
  const buf = Buffer.alloc(W * H * 4, 255);
  const put = (x: number, y: number, r: number, g: number, b: number) => {
    if (x < 0 || y < 0 || x >= W || y >= H) return;
    const i = (y * W + x) * 4;
    buf[i] = b; buf[i + 1] = g; buf[i + 2] = r; buf[i + 3] = 255; // BGRA
  };
  const fill = (x: number, y: number, w: number, h: number, c: [number, number, number]) => {
    for (let j = y; j < y + h; j++) for (let i = x; i < x + w; i++) put(i, j, c[0], c[1], c[2]);
  };
  const frame = (x: number, y: number) => {
    fill(x, y, CW, 2, [0, 0, 0]); fill(x, y + CH - 2, CW, 2, [0, 0, 0]);
    fill(x, y, 2, CH, [0, 0, 0]); fill(x + CW - 2, y, 2, CH, [0, 0, 0]);
  };
  const cell = (c: number, r: number) => ({ x: M + c * (CW + GX), y: M + r * (CH + GY) });
  // 下排：三张草稿缩小贴进来 + 蓝色顶栏
  imgs.forEach((img, c) => {
    const { x, y } = cell(c, 1);
    const small = img.resize({ width: CW - 4, height: CH - 4, quality: 'good' }).toBitmap();
    const sw = CW - 4;
    for (let j = 0; j < CH - 4; j++) for (let i = 0; i < sw; i++) {
      const k = (j * sw + i) * 4;
      put(x + 2 + i, y + 2 + j, small[k + 2], small[k + 1], small[k]);
    }
    fill(x + 2, y + 2, CW - 4, 34, [0, 102, 204]);
    frame(x, y);
  });
  // 上排：两块「说明」白框，几行字（用粗线条表示）
  for (let c = 0; c < 2; c++) {
    const { x, y } = cell(c, 0);
    frame(x, y);
    for (let j = y + 16, n = 0; j + 8 < y + CH - 10; j += 22, n++) fill(x + 14, j, CW - 28 - ((n * 37) % 60), 8, [40, 40, 40]);
  }
  return nativeImage.createFromBitmap(buf, { width: W, height: H }).toPNG().toString('base64');
}

/** 去掉每页的 apis 块（模拟「还没选接口」的新包，设计门有待办）。 */
function stripApis(text: string): string {
  const out: string[] = [];
  let skip = false;
  for (const l of text.split('\n')) {
    if (/^ {4}apis:\s*$/.test(l)) { skip = true; continue; }
    if (skip && /^ {4}\S/.test(l)) skip = false;
    if (skip && /^ {6,}/.test(l)) continue;
    if (skip && l.trim() === '') { skip = false; }
    out.push(l);
  }
  return out.join('\n');
}

/** 11a 压测包：一个起点 9 条出线、超长页面名与超长提示文案、草稿图丢失。 */
function build11a(bundles: string, example: string): string {
  const repo = join(bundles, 'repo-11a');
  mkdirSync(repo, { recursive: true });
  const r = createPackage({ repo, name: '压测', prefix: 'Stress', dir: 'Modules/压测' });
  if (!r.ok) return repo;
  const src = join(example, 'drafts');
  const pics = ['NoteList', 'NoteDetail', 'NoteEdit'];
  const longName = 'MemoNoteDetailWithAnExtremelyLongPageNameForTruncationCheckInCanvas';
  const targets = ['Page1', 'Page2', 'Page3', 'Page4', 'Page5', 'Page6', 'Page7', 'Page8', 'Page9'];
  const ids = ['MainInput', ...targets.slice(0, 8), longName];
  ids.forEach((id, i) => { if (i !== 3) cpSync(join(src, `${pics[i % 3]}.png`), join(r.dir, 'drafts', `${id}.png`)); });
  const page = (id: string, extra = '') => `  - id: ${id}\n    kind: form\n    draft: drafts/${id}.png\n    design: direct\n    apis: none\n${extra}`;
  const lines: string[] = [];
  lines.push(`version: 1\n\nmodule:\n  name: 压测\n  repo: ${repo}\n  dir: Modules/压测\n  prefix: Stress\n\nscreens:`);
  lines.push(page('MainInput'));
  for (const t of targets.slice(0, 8)) lines.push(page(t));
  lines.push(page(longName, `    messages:\n      - when: page=AD76 且 passed=false，同时额度未满足、倒计时已过 {deadlineMinutes} 分钟\n        component: top_failed\n        text: "这是一条很长很长的提示文案，用来检查画布上长文案的截断效果。如果仍然不行，请稍后重试，并在 {countdown} 内重新提交，超时后已填写的数据会被清空。"\n`));
  const ex = ids.slice(1).map((id, i) => `  - { from: MainInput, trigger: 选项 ${i + 1}, when: page=P${i + 1}, action: push, to: ${id} }`);
  lines.push(`links:\n${ex.join('\n')}\n`);
  writeFileSync(join(r.dir, 'spec.yaml'), lines.join('\n'));
  // 位置：起点在左，9 个目标排成 3×3，免得整列太长缩得看不清
  const nodes: Record<string, { x: number; y: number }> = { MainInput: { x: 0, y: 230 } };
  ids.slice(1).forEach((id, i) => { nodes[id] = { x: 420 + (i % 3) * 260, y: Math.floor(i / 3) * 230 }; });
  writeFileSync(join(r.dir, 'canvas.json'), JSON.stringify({ nodes }));
  return r.dir;
}

/** 12：两张卡间距 100px，一条「行点击 · push」连线。 */
function build12(bundles: string, example: string): string {
  const repo = join(bundles, 'repo-12');
  mkdirSync(repo, { recursive: true });
  const r = createPackage({ repo, name: '近距', prefix: 'Close', dir: 'Modules/近距' });
  if (!r.ok) return repo;
  const src = join(example, 'drafts');
  const ids = ['NoteList', 'NoteDetail'];
  for (const id of ids) if (existsSync(join(src, `${id}.png`))) cpSync(join(src, `${id}.png`), join(r.dir, 'drafts', `${id}.png`));
  const page = (id: string) => `  - id: ${id}\n    kind: form\n    draft: drafts/${id}.png\n    design: direct\n    apis: none\n`;
  writeFileSync(join(r.dir, 'spec.yaml'), `version: 1\n\nmodule:\n  name: 近距\n  repo: ${repo}\n  dir: Modules/近距\n  prefix: Close\n\nscreens:\n${ids.map(page).join('')}\nlinks:\n  - { from: NoteList, trigger: 行点击, action: push, to: NoteDetail }\n`);
  writeFileSync(join(r.dir, 'canvas.json'), JSON.stringify({ nodes: { NoteList: { x: 0, y: 0 }, NoteDetail: { x: 250, y: 0 } } }));
  return r.dir;
}

/** 15：把 NoteDetail 改成「工程里已有 · 要改」的页面（repo 指向 bundles 里的假工程，里面放一个有两个类的 .swift）。 */
function build15(bundles: string, example: string): string {
  const dst = join(bundles, 'demo-15');
  cpSync(example, dst, { recursive: true });
  const repo = join(bundles, 'repo-15');
  mkdirSync(join(repo, 'Modules', '便签', 'Shared'), { recursive: true });
  writeFileSync(join(repo, 'Modules', '便签', 'Shared', 'GFNoteSheetVC.swift'), 'final class GFNoteSheetVC: UIViewController {}\nstruct GFNoteSheetHeader {}\n');
  const doc = parseDocument(readFileSync(join(dst, 'spec.yaml'), 'utf8'));
  doc.setIn(['module', 'repo'], repo);
  const i = (doc.getIn(['screens']) as { items: { get(k: string): unknown }[] }).items.findIndex((x) => x.get('id') === 'NoteDetail');
  doc.setIn(['screens', i, 'existing'], { file: 'Modules/便签/Shared/GFNoteSheetVC.swift', class: 'GFNoteSheetVC', change: 'modify' });
  doc.setIn(['screens', i, 'note'], '确认按钮点击后多弹一个提示');
  writeFileSync(join(dst, 'spec.yaml'), String(doc));
  return dst;
}

/** 20：demo + 9 张页面（共 12 张、有连线），用来看叠摞→发牌入场。 */
function build20(bundles: string, example: string): string {
  const dst = join(bundles, 'demo-20');
  cpSync(example, dst, { recursive: true });
  const doc = parseDocument(readFileSync(join(dst, 'spec.yaml'), 'utf8'));
  const drafts = ['NoteList', 'NoteDetail', 'NoteEdit'];
  for (let i = 1; i <= 9; i++) doc.addIn(['screens'], doc.createNode({ id: `Extra${i}`, draft: `drafts/${drafts[i % 3]}.png` }));
  doc.addIn(['links'], doc.createNode({ from: 'NoteList', trigger: '点击更多', action: 'push', to: 'Extra1' }));
  doc.addIn(['links'], doc.createNode({ from: 'Extra1', trigger: '点击', action: 'push', to: 'Extra2' }));
  writeFileSync(join(dst, 'spec.yaml'), String(doc));
  return dst;
}

/** 24：NoteList 加一个待文档接口（提交便签，文档还没给）。 */
function build24(bundles: string, example: string): string {
  const dst = join(bundles, 'demo-24');
  cpSync(example, dst, { recursive: true });
  const doc = parseDocument(readFileSync(join(dst, 'spec.yaml'), 'utf8'));
  doc.addIn(['screens', 0, 'apis'], doc.createNode({ pending: '提交便签（文档还没给）', when: '点确定', branches: [{ field: 'status', values: ['ok', 'full'] }] }));
  writeFileSync(join(dst, 'spec.yaml'), String(doc));
  return dst;
}

/** 25：说明条目：识别未确认、编号自动关联、编号对不上、没挂页面、落字段状态。 */
function build25(bundles: string, example: string): string {
  const dst = join(bundles, 'demo-25');
  cpSync(example, dst, { recursive: true });
  const doc = parseDocument(readFileSync(join(dst, 'spec.yaml'), 'utf8'));
  doc.setIn(['screens', 1, 'code'], 'A12');
  doc.setIn(['screens', 1, 'display'], doc.createNode([{ kind: 'default', target: '字数提示', value: '尚未输入', rule: '正文为空时显示', note: '29.6' }]));
  doc.setIn(['module', 'notes'], doc.createNode([
    { id: '29.6', text: '29.6 在 B12 点击过「归档」的数据\n1） 字数需纳入\n——A12 的「字数」需以红色字展示\n2） 字数与条数需在 A12 相应位置以括号内红色字展示', image: 'drafts/notes/n1.png', ocr: true, screens: ['NoteList'] },
    { id: '30.1', text: '30.1 列表按更新时间倒序，近的在上', image: 'drafts/notes/n2.png', ocr: true },
    { id: '30.2', text: '30.2 标题为空时显示「无标题」', manual: '字体按设计稿', screens: ['NoteEdit'] },
  ]));
  mkdirSync(join(dst, 'drafts', 'notes'), { recursive: true });
  for (const n of ['n1', 'n2']) cpSync(join(example, 'drafts', 'NoteList.png'), join(dst, 'drafts', 'notes', `${n}.png`));
  writeFileSync(join(dst, 'spec.yaml'), String(doc));
  return dst;
}

/** 19：NoteDetail 的两种展示页（+ 一条指向展示页的连线）；withNames=false 时只加一张还叫 Page9 的新页，用来演示改名撞名。 */
function build19(bundles: string, example: string, name: string, withNames: boolean): string {
  const dst = join(bundles, name);
  cpSync(example, dst, { recursive: true });
  const doc = parseDocument(readFileSync(join(dst, 'spec.yaml'), 'utf8'));
  if (withNames) {
    doc.addIn(['screens'], doc.createNode({ id: 'NoteDetailV2', variant_of: 'NoteDetail', when: '详情接口返回 deleted=1，显示「便签已删除」', draft: 'drafts/NoteEdit.png' }));
    doc.addIn(['screens'], doc.createNode({ id: 'NoteDetailV3', variant_of: 'NoteDetail', when: '内容为空', draft: 'drafts/NoteList.png', note: '只显示标题，正文区域留白' }));
    doc.addIn(['links'], doc.createNode({ from: 'NoteList', trigger: '点击已删除的便签行', action: 'push', to: 'NoteDetailV2' }));
  } else {
    doc.addIn(['screens'], doc.createNode({ id: 'Page9', kind: 'swiftui', draft: 'drafts/NoteEdit.png', design: 'direct', apis: 'none' }));
  }
  writeFileSync(join(dst, 'spec.yaml'), String(doc));
  return dst;
}

/** 21：NoteList ⇄ NoteDetail 之间三条线（去两条不同触发、回一条 pop），看配色和错开。 */
function build21(bundles: string, example: string): string {
  const dst = join(bundles, 'demo-21');
  cpSync(example, dst, { recursive: true });
  const doc = parseDocument(readFileSync(join(dst, 'spec.yaml'), 'utf8'));
  doc.addIn(['links'], doc.createNode({ from: 'NoteList', trigger: '点击搜索结果', action: 'push', to: 'NoteDetail' }));
  doc.addIn(['links'], doc.createNode({ from: 'NoteDetail', trigger: '导航栏返回', action: 'pop', to: 'NoteList' }));
  writeFileSync(join(dst, 'spec.yaml'), String(doc));
  return dst;
}

/** 22：NoteDetail 一条没写 to 的 pop，画布推断回到 NoteList。 */
function build22(bundles: string, example: string): string {
  const dst = join(bundles, 'demo-22');
  cpSync(example, dst, { recursive: true });
  const doc = parseDocument(readFileSync(join(dst, 'spec.yaml'), 'utf8'));
  doc.addIn(['links'], doc.createNode({ from: 'NoteDetail', trigger: '返回列表', action: 'pop' }));
  writeFileSync(join(dst, 'spec.yaml'), String(doc));
  return dst;
}

/** 11b：spec.yaml 解析失败的包（缩进被破坏）。 */
function build11b(bundles: string, example: string): string {
  const dst = join(bundles, 'demo-11b');
  cpSync(example, dst, { recursive: true });
  const text = readFileSync(join(dst, 'spec.yaml'), 'utf8').split('\n');
  const at = text.findIndex((l) => l.startsWith('  - id: NoteList'));
  const i = at > 0 ? at + 4 : 30;
  text[i] = `${text[i]}\n      bad: [unclosed`;
  writeFileSync(join(dst, 'spec.yaml'), text.join('\n'));
  return dst;
}
