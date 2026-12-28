import { spawn } from 'node:child_process';
import { copyFileSync, existsSync, mkdirSync, mkdtempSync, readFileSync, watch } from 'node:fs';
import type { FSWatcher } from 'node:fs';
import { homedir, tmpdir } from 'node:os';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { BrowserWindow, Menu, app, clipboard, dialog, ipcMain, nativeImage, net, protocol, shell } from 'electron';
import type { MenuItemConstructorOptions } from 'electron';
import { DRAFT_SCHEME } from '../shared/api';
import { isLangPref, resolveLocale, setTextPlatform } from '../shared/i18n';
import { foldPath } from '../shared/paths';
import { titleBarOverlayFor } from '../shared/platform';
import type { ChromeMode, ChromeShade } from '../shared/platform';
import type { ClipboardFileImage } from '../shared/api';
import { foreignImage, parseFileNameW, uiPlatformOf } from './winShell';
import type { LangPref, LangState } from '../shared/i18n';
import type { CanvasFile, CreateArgs, KickoffPrep, MenuAction, SaveResult } from '../shared/api';
import { writeCanvas } from './canvas';
import { CloseIntent } from './closeIntent';
import { initUpdater, updaterCancelInstall, updaterRefresh, updaterWillQuit } from './updater';
import { saveCopy } from './copy';
import { checkRepo, createPackage, createPackageWithInbox, peekInbox, readThumb } from './create';
import { repoRoot } from './skillHome';
import { skillIn, writeKickoffFiles } from './kickoffFiles';
import { resolveDraftPath } from './draft';
import { getLocale, setLocale, t } from './i18n';
import { readSettings, writeSettings } from './settings';
import { parseDocument } from 'yaml';
import { draftAbs, renameDraftFile, writeDraftFile } from './draftFiles';
import { isOcrWarming, navtitleBinary, ocrLines, ocrNavTitle, planWarmup, startWarmup, stopWarmup } from './ocr';
import { useJsEngine } from './engine/select';
import { filePathsFromPlist, isPdf, pdfpagesBinary, renderPdf } from './pdf';
import { apiDocAccept, apiDocDiff, checkText, ensureApiDocLock, loadApiDoc, loadTests, openPackage, recheck } from './project';
import { atomicWrite } from './atomic';
import { addRecent, checkTrashable, listRecent, readRecent, removeRecent } from './recent';
import { forgetPending } from './pending';
import { runShots } from './shot';
import { runSelfCheck } from './selfcheck';
import { listTrunkDirs, listTrunkFiles, listTrunkPickDirs, readTrunkClasses } from './trunkTree';

const isShot = process.argv.includes('--shot');
if (isShot) app.setPath('userData', mkdtempSync(join(tmpdir(), 'sa-shot-')));
const isWin = process.platform === 'win32';
const isMac = process.platform === 'darwin';
/** 界面（文字、布局、菜单）按哪个平台；系统调用一律看 process.platform */
const uiPlatform = uiPlatformOf(process.argv, isShot, process.platform);
setTextPlatform(uiPlatform);
if (isWin) app.setAppUserModelId('local.sketchcanvas.app');

protocol.registerSchemesAsPrivileged([
  { scheme: DRAFT_SCHEME, privileges: { standard: true, secure: true, supportFetchAPI: true, stream: true } },
]);

let currentPkgDir: string | null = null;
let specWatcher: FSWatcher | null = null;
let specWatchTimer: ReturnType<typeof setTimeout> | undefined;

/** 盯着 <包>/spec.yaml：外部程序改了就把新内容发给渲染进程（自己保存的也会来，由渲染进程比对内容后忽略）。 */
function watchSpec(dir: string, wc: Electron.WebContents) {
  specWatcher?.close();
  specWatcher = null;
  if (isShot) return;
  try {
    specWatcher = watch(dir, { persistent: false }, (_ev, name) => {
      if (name && name !== 'spec.yaml') return;
      clearTimeout(specWatchTimer);
      specWatchTimer = setTimeout(() => {
        if (wc.isDestroyed()) return;
        let text: string | null = null;
        try { text = readFileSync(join(dir, 'spec.yaml'), 'utf8'); } catch { text = null; }
        wc.send('spec-changed', text);
      }, 200);
    });
    specWatcher.on('error', () => { specWatcher?.close(); specWatcher = null; });
  } catch { specWatcher = null; }
}
import { commitSave, discardAll, discardUnsaved, inboxDoneOf, markInboxDone, renameTracked, writeTracked } from './pending';
let dirty = false;
let forceClose = false;
const closeIntent = new CloseIntent();
/** 存好了或选了不保存：关窗；本来是要退出的就接着退出（macOS 上关窗不等于退出） */
function finishClose(win: BrowserWindow) {
  if (closeIntent.answer(true) === 'quit') win.once('closed', () => setImmediate(() => app.quit()));
  forceClose = true;
  win.close();
}
/** 取消或保存失败：窗口留下，撤销可能挂着的退出和安装请求 */
function stayOpen() {
  closeIntent.answer(false);
  updaterCancelInstall();
}
/** 红绿灯按钮左上角位置（按钮直径约 14）：开始页默认；画布里对齐浮岛中线（12 + 38/2 − 7 = 24） */
const TRAFFIC_DEFAULT = { x: 20, y: 18 };
const TRAFFIC_CANVAS = { x: 20, y: 24 };
/** 拼图缩成宽 320 的 PNG（开始页缩略图） */
const thumbOf = (png: Uint8Array): Uint8Array | null => {
  const img = nativeImage.createFromBuffer(Buffer.from(png));
  if (img.isEmpty()) return null;
  return new Uint8Array(img.resize({ width: Math.min(320, img.getSize().width), quality: 'good' }).toPNG());
};
const recentFile = () => join(app.getPath('userData'), 'recent.json');
const settingsFile = () => join(app.getPath('userData'), 'settings.json');

let langPref: LangPref = 'system';
const langState = (): LangState => ({ pref: langPref, locale: getLocale() });
function applyLang(pref: LangPref) {
  langPref = pref;
  setLocale(resolveLocale(pref, app.getPreferredSystemLanguages()));
}
/** 启动时定语言。截图模式固定中文，`--shot --lang=en` 出英文图。 */
function initLang() {
  if (isShot) { applyLang(process.argv.includes('--lang=en') ? 'en' : 'zh'); return; }
  const saved = readSettings(settingsFile())['lang'];
  applyLang(isLangPref(saved) ? saved : 'system');
}

export function createWindow(opts: { width?: number; height?: number; show?: boolean; query?: Record<string, string> } = {}): BrowserWindow {
  // 上一个窗口关掉后留下的状态清掉，否则新窗口有未保存改动也会直接关
  dirty = false;
  forceClose = false;
  const win = new BrowserWindow({
    width: opts.width ?? 1440,
    height: opts.height ?? 900,
    useContentSize: true,
    minWidth: 960,
    minHeight: 600,
    show: opts.show ?? true,
    title: 'Sketch Canvas',
    ...(app.isPackaged ? {} : { icon: join(__dirname, '../../build/icon.png') }),
    backgroundColor: opts.query?.['splash'] === '1' ? '#0A57C2' : '#F7F7F5',
    ...(isWin
      ? { titleBarStyle: 'hidden' as const, titleBarOverlay: titleBarOverlayFor('default'), ...(app.isPackaged ? {} : { icon: join(__dirname, '../../build/icon.ico') }) }
      : { titleBarStyle: 'hiddenInset' as const, trafficLightPosition: TRAFFIC_DEFAULT }),
    webPreferences: {
      preload: join(__dirname, '../preload/index.js'),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
      backgroundThrottling: false,
    },
  });
  // 页面里的链接（更新说明）一律不在应用里打开：https 交给系统浏览器，其余丢掉
  win.webContents.setWindowOpenHandler(({ url }) => {
    if (url.startsWith('https://')) void shell.openExternal(url);
    return { action: 'deny' };
  });
  win.webContents.on('will-navigate', (e, url) => { if (url !== win.webContents.getURL()) e.preventDefault(); });
  const rendererUrl = process.env['ELECTRON_RENDERER_URL'];
  const query = {
    lang: getLocale(), langPref, platform: uiPlatform,
    // 在非 Windows 上出 win 布局的截图时画一个占位代替系统按钮
    ...(uiPlatform === 'win32' && !isWin ? { captionStub: '1' } : {}),
    ...opts.query,
  };
  if (!app.isPackaged && rendererUrl) {
    const u = new URL(rendererUrl);
    for (const [k, v] of Object.entries(query)) u.searchParams.set(k, v);
    void win.loadURL(u.toString());
  } else {
    void win.loadFile(join(__dirname, '../renderer/index.html'), { query });
  }
  if (!isShot) {
    win.on('close', (e) => {
      // 没有未保存改动：上次保存后新写的图不会被任何已存页面引用，一并清掉
      if (!dirty && !forceClose) discardAll();
      if (!dirty || forceClose) return;
      e.preventDefault();
      const r = dialog.showMessageBoxSync(win, {
        type: 'warning',
        noLink: true,
        message: t('画布有未保存的修改'),
        detail: t('关闭前要保存吗？'),
        buttons: [t('保存'), t('不保存'), t('取消')],
        defaultId: 0,
        cancelId: 2,
      });
      if (r === 0) win.webContents.send('menu', 'save-and-close' satisfies MenuAction);
      // 等这次 close 事件处理完（退出请求被它撤掉了）再关
      else if (r === 1) { discardAll(); setImmediate(() => finishClose(win)); }
      else stayOpen();
    });
  }
  return win;
}

function send(action: MenuAction) {
  // 设置和检查更新在没有窗口时也要能用：先建窗口，页面载入后再送达
  if (action === 'settings' || action === 'check-update') {
    const win = BrowserWindow.getFocusedWindow() ?? BrowserWindow.getAllWindows()[0] ?? createWindow();
    const deliver = () => win.webContents.send('menu', action);
    if (win.webContents.isLoading()) win.webContents.once('did-finish-load', deliver);
    else deliver();
    win.show();
    return;
  }
  BrowserWindow.getFocusedWindow()?.webContents.send('menu', action);
}

function buildMenu() {
  const win32 = uiPlatform === 'win32';
  /** mac 专有的菜单项，Windows 上不放 */
  const macOnly = (...items: MenuItemConstructorOptions[]) => (win32 ? [] : items);
  const template: MenuItemConstructorOptions[] = [
    {
      label: app.name,
      submenu: [
        { label: t('关于 {name}', { name: app.name }), role: 'about' },
        { type: 'separator' },
        { label: t('检查更新…'), click: () => send('check-update') },
        { label: t('设置…'), accelerator: 'CmdOrCtrl+,', click: () => send('settings') },
        { type: 'separator' },
        ...macOnly(
          { label: t('服务'), role: 'services' },
          { type: 'separator' },
          { label: t('隐藏 {name}', { name: app.name }), role: 'hide' },
          { label: t('隐藏其他'), role: 'hideOthers' },
          { label: t('全部显示'), role: 'unhide' },
          { type: 'separator' },
        ),
        { label: t('退出 {name}', { name: app.name }), role: 'quit' },
      ],
    },
    {
      label: t('文件'),
      submenu: [
        { label: t('新建需求包…'), accelerator: 'CmdOrCtrl+N', click: () => send('new') },
        { label: t('打开文件夹…'), accelerator: 'CmdOrCtrl+O', click: () => send('open') },
        { type: 'separator' },
        { label: t('保存'), accelerator: 'CmdOrCtrl+S', click: () => send('save') },
        { label: t('重新检查'), accelerator: 'CmdOrCtrl+R', click: () => send('recheck') },
        { type: 'separator' },
        { label: t('关闭窗口'), role: 'close' },
      ],
    },
    {
      label: t('编辑'),
      submenu: [
        { label: t('撤销'), accelerator: 'CmdOrCtrl+Z', click: () => send('undo') },
        { label: t('重做'), accelerator: 'CmdOrCtrl+Shift+Z', click: () => send('redo') },
        // Windows 习惯的第二个重做键；隐藏项的快捷键照样生效
        ...(win32 ? [{ label: t('重做'), accelerator: 'Ctrl+Y', visible: false, click: () => send('redo') }] : []),
        { type: 'separator' },
        { label: t('剪切'), role: 'cut' },
        { label: t('拷贝'), role: 'copy' },
        {
          label: t('粘贴'),
          accelerator: 'CmdOrCtrl+V',
          click: (_item, win) => {
            const wc = (win as BrowserWindow | undefined)?.webContents ?? BrowserWindow.getFocusedWindow()?.webContents;
            if (!wc) return;
            // 剪贴板里有图：交给画布新建页面；否则照常粘贴文字
            if (clipboardPdf() || hasClipboardImage()) wc.send('menu', 'paste-image' satisfies MenuAction);
            else wc.paste();
          },
        },
        { label: t('全选'), role: 'selectAll' },
      ],
    },
    {
      label: t('视图'),
      submenu: [
        // 这些快捷键由画布窗口自己处理（registerAccelerator: false 只在菜单里显示）；点菜单项走同一个动作
        { label: t('放大'), accelerator: 'CmdOrCtrl+Plus', registerAccelerator: false, click: () => send('zoom-in') },
        { label: t('缩小'), accelerator: 'CmdOrCtrl+-', registerAccelerator: false, click: () => send('zoom-out') },
        { label: t('适应全部'), accelerator: 'CmdOrCtrl+0', registerAccelerator: false, click: () => send('zoom-fit') },
        { label: t('实际大小（100%）'), accelerator: 'CmdOrCtrl+1', registerAccelerator: false, click: () => send('zoom-reset') },
        { type: 'separator' },
        { label: t('就绪待办|菜单'), accelerator: 'CmdOrCtrl+J', registerAccelerator: false, click: () => send('toggle-todo') },
        { label: t('接口与清单'), accelerator: 'CmdOrCtrl+.', registerAccelerator: false, click: () => send('open-apis') },
        { label: t('流程与决策'), click: () => send('open-flows') },
        { label: t('关闭浮层'), accelerator: 'Escape', registerAccelerator: false, click: () => send('close-overlay') },
        { type: 'separator' },
        { label: t('复制开工指令'), accelerator: 'Shift+CmdOrCtrl+C', registerAccelerator: false, click: () => send('copy-kickoff') },
        { type: 'separator' },
        { label: t('开发者工具'), role: 'toggleDevTools' },
        { label: t('切换全屏幕'), role: 'togglefullscreen' },
      ],
    },
    {
      label: t('窗口'),
      ...(win32 ? {} : { role: 'windowMenu' as const }),
      submenu: [
        { label: t('最小化'), role: 'minimize' },
        ...macOnly(
          { label: t('缩放'), role: 'zoom' },
          { type: 'separator' },
          { label: t('前置全部窗口'), role: 'front' },
        ),
      ],
    },
  ];
  Menu.setApplicationMenu(Menu.buildFromTemplate(template));
}

function registerIpc() {
  ipcMain.handle('recent:list', () => listRecent(recentFile()));
  ipcMain.handle('recent:remove', (_e, dir: string) => {
    if (!isShot) removeRecent(recentFile(), dir);
  });
  ipcMain.handle('recent:trash', async (_e, dir: string) => {
    const chk = checkTrashable(dir, readRecent(recentFile()), homedir());
    if (!chk.ok) return chk;
    if (isShot) return { ok: false as const, message: t('截图模式不做实际删除') };
    // Windows 上被监视着的文件夹移不进回收站
    if (isWin && currentPkgDir && foldPath(currentPkgDir) === foldPath(dir)) { specWatcher?.close(); specWatcher = null; }
    try {
      await shell.trashItem(dir);
    } catch (err) {
      return { ok: false as const, message: t('移到废纸篓失败：{reason}', { reason: (err as Error).message }) };
    }
    forgetPending(dir);
    removeRecent(recentFile(), dir);
    return { ok: true as const };
  });
  ipcMain.handle('dialog:chooseDirectory', async (e, title: string, defaultPath?: string) => {
    const win = BrowserWindow.fromWebContents(e.sender) ?? undefined;
    const opts = { title, defaultPath, properties: ['openDirectory', 'createDirectory'] as ('openDirectory' | 'createDirectory')[] };
    const r = win ? await dialog.showOpenDialog(win, opts) : await dialog.showOpenDialog(opts);
    return r.canceled ? null : r.filePaths[0];
  });
  ipcMain.handle('dialog:chooseFile', async (e, title: string, extensions: string[]) => {
    const win = BrowserWindow.fromWebContents(e.sender) ?? undefined;
    const opts = { title, properties: ['openFile'] as 'openFile'[], filters: [{ name: t('文件|过滤器'), extensions }] };
    const r = win ? await dialog.showOpenDialog(win, opts) : await dialog.showOpenDialog(opts);
    return r.canceled ? null : r.filePaths[0];
  });
  ipcMain.handle('pkg:open', (e, dir: string) => {
    const r = openPackage(dir, isShot);
    currentPkgDir = r.ok ? r.data.dir : r.error.dir;
    watchSpec(currentPkgDir, e.sender);
    if (r.ok && !isShot) {
      const pages = Array.isArray(r.data.spec.screens) ? r.data.spec.screens.length : 0;
      addRecent(recentFile(), {
        path: r.data.dir,
        name: r.data.spec.module?.name != null ? String(r.data.spec.module.name) : r.data.dir,
        pages,
        designErrors: r.data.checks.design.filter((f) => f.level === 'error').length,
        designWarns: r.data.checks.design.filter((f) => f.level === 'warn').length,
        openedAt: Date.now(),
      });
    }
    return r;
  });
  ipcMain.handle('pkg:create', (_e, args: CreateArgs) => createPackage(args));
  // 从多页 PDF 新建：建包、页面图放进待导入目录，并加进最近列表（之后从开始页打开）
  ipcMain.handle('pkg:createWithPages', (_e, args: CreateArgs, pngs: Uint8Array[], batch: string, batchPage: number) => {
    const r = createPackageWithInbox(args, pngs, thumbOf);
    if (r.ok && !isShot) addRecent(recentFile(), { path: r.dir, name: args.name.trim(), pages: 0, designErrors: 0, designWarns: 0, openedAt: Date.now(), batch, batchPage });
    return r;
  });
  ipcMain.handle('pkg:peekInbox', (_e, dir: string) => (isShot ? [] : peekInbox(dir).filter((it) => !inboxDoneOf(dir).has(it.file))));
  ipcMain.handle('pkg:clearInboxItem', (_e, dir: string, file: string) => { if (!isShot) markInboxDone(dir, file); });
  ipcMain.handle('pkg:discardUnsaved', (_e, dir: string) => { if (!isShot) discardUnsaved(dir); });
  ipcMain.handle('recent:thumb', (_e, dir: string) => readThumb(dir));
  ipcMain.handle('trunk:check', (_e, repo: string) => checkRepo(repo));
  ipcMain.handle('trunk:listDirs', (_e, repo: string, rel: string) => listTrunkDirs(repo, rel));
  ipcMain.handle('trunk:listPickDirs', (_e, repo: string, rel: string) => listTrunkPickDirs(repo, rel));
  ipcMain.handle('trunk:listFiles', (_e, repo: string, rel: string) => listTrunkFiles(repo, rel));
  ipcMain.handle('trunk:readClasses', (_e, repo: string, rel: string) => readTrunkClasses(repo, rel));
  ipcMain.handle('pkg:save', (_e, dir: string, canvas: CanvasFile, specText: string | null): SaveResult => {
    if (isShot) return { ok: false, message: t('截图模式只读') };
    try {
      if (specText !== null) {
        if (parseDocument(specText).errors.length) return { ok: false, message: t('spec 内容无法解析，已拒绝写入') };
        atomicWrite(join(dir, 'spec.yaml'), specText);
      }
      writeCanvas(dir, canvas);
    } catch (err) {
      const ex = err as NodeJS.ErrnoException;
      return { ok: false, code: ex.code, message: ex.message };
    }
    commitSave(dir);
    return { ok: true, checks: recheck(dir) };
  });
  ipcMain.handle('pkg:saveCopy', (_e, dir: string, dest: string, canvas: CanvasFile, specText: string) => (isShot ? { ok: false, message: t('截图模式只读') } : saveCopy(dir, dest, canvas, specText)));
  ipcMain.handle('pkg:checkText', (_e, dir: string, text: string) => {
    try { return checkText(dir, text); } catch { return null; }
  });
  ipcMain.handle('apidoc:load', (_e, dir: string, repo: string, apiDoc: string) => {
    const r = loadApiDoc(dir, repo, apiDoc);
    // 读到文档而包里还没有锁：记下这一版当基线（之后换版才有得比）；截图模式只读
    if (!isShot && r.state === 'ok') { try { ensureApiDocLock(dir, repo, apiDoc); } catch { /* 包目录只读等：下次再记 */ } }
    return r;
  });
  ipcMain.handle('apidoc:diff', (_e, dir: string, repo: string, specText: string, newSource: string) => apiDocDiff(dir, repo, specText, newSource));
  ipcMain.handle('apidoc:accept', (_e, dir: string, repo: string, source: string) => {
    if (isShot) return false;
    try { return apiDocAccept(dir, repo, source); } catch { return false; }
  });
  ipcMain.handle('tests:load', (_e, dir: string, repo: string, tests: string, sections: string[]) => loadTests(dir, repo, tests, sections));
  ipcMain.handle('clipboard:writeText', (_e, text: string) => {
    if (isShot) return true; // 截图模式不动用户的剪贴板
    clipboard.writeText(text);
    return true;
  });
  ipcMain.handle('draft:write', (_e, dir: string, rel: string, data: Uint8Array) => (isShot ? writeDraftFile(dir, rel, data) : writeTracked(dir, rel, data)));
  ipcMain.handle('draft:rename', (_e, dir: string, from: string, to: string) => (isShot ? renameDraftFile(dir, from, to) : renameTracked(dir, from, to)));
  ipcMain.handle('draft:ocrNavTitle', (_e, dir: string, rel: string) => {
    const abs = draftAbs(dir, rel);
    if (!abs) return null;
    return ocrNavTitle(abs, { binary: navtitleBinary({ appPath: app.getAppPath(), packaged: app.isPackaged, resourcesPath: process.resourcesPath }) });
  });
  ipcMain.handle('ocr:linesOfDraft', (_e, dir: string, rel: string) => {
    const abs = draftAbs(dir, rel);
    if (!abs) return null;
    let bytes: Uint8Array;
    try { bytes = new Uint8Array(readFileSync(abs)); } catch { return null; }
    return ocrLines(bytes, { binary: navtitleBinary({ appPath: app.getAppPath(), packaged: app.isPackaged, resourcesPath: process.resourcesPath }) });
  });
  ipcMain.handle('ocr:warming', () => isOcrWarming());
  ipcMain.handle('ocr:lines', (_e, png: Uint8Array) => ocrLines(png, { binary: navtitleBinary({ appPath: app.getAppPath(), packaged: app.isPackaged, resourcesPath: process.resourcesPath }) }));
  // 剪贴板里的页面图：PDF（Finder 里拷贝的 .pdf 文件，或别的应用拷出的 PDF 数据）每页一张；否则是那张图
  ipcMain.handle('clipboard:readPages', async () => {
    const pdf = clipboardPdf();
    if (pdf) { const r = await renderPdf(pdf, { binary: pdfBinary() }); return r ? { ...r, pdf: true } : { pages: [], total: 0, pdf: true }; }
    const img = clipboardImage();
    if (img && 'kind' in img) return img;
    return img ? { pages: [img.png], total: 1, pdf: false } : null;
  });
  // PDF 字节或文件路径（开始页「从 PDF 新建」选的文件）
  ipcMain.handle('pdf:render', (_e, src: Uint8Array | string) => (typeof src === 'string' ? (/\.pdf$/i.test(src) ? renderPdf(src, { binary: pdfBinary() }) : null) : isPdf(src) ? renderPdf(src, { binary: pdfBinary() }) : null));
  ipcMain.handle('clipboard:readImage', () => {
    const img = clipboardImage();
    if (img && 'kind' in img) return img;
    return img?.png ?? null;
  });
  ipcMain.handle('pkg:recheck', (_e, dir: string) => {
    try { return recheck(dir); } catch { return null; }
  });
  ipcMain.handle('shell:reveal', (_e, p: string) => shell.showItemInFolder(p));
  ipcMain.handle('shell:openInEditor', async (_e, p: string) => {
    const err = await shell.openPath(p);
    // .yaml 在 Windows 上常没有关联程序：退回记事本
    if (err && isWin) spawn('notepad.exe', [p], { detached: true, stdio: 'ignore' }).on('error', () => {}).unref();
  });
  // 系统窗口按钮跟着顶栏走：画布顶栏是浮岛（top 12、高 38，中线 31），开始页顶栏更矮，保持默认。Windows 改右上角按钮区的高度和颜色
  ipcMain.handle('win:setTrafficLights', (e, mode: ChromeMode, shade?: ChromeShade) => {
    const win = BrowserWindow.fromWebContents(e.sender);
    if (isMac) win?.setWindowButtonPosition(mode === 'canvas' ? TRAFFIC_CANVAS : TRAFFIC_DEFAULT);
    else if (isWin) win?.setTitleBarOverlay(titleBarOverlayFor(mode, shade));
  });
  ipcMain.handle('win:setDirty', (e, d: boolean, title: string) => {
    dirty = d;
    const win = BrowserWindow.fromWebContents(e.sender);
    win?.setTitle(`${d ? '• ' : ''}${title}`);
    if (isMac) win?.setDocumentEdited(d);
  });
  ipcMain.handle('win:closeNow', (e) => {
    const win = BrowserWindow.fromWebContents(e.sender);
    if (win) finishClose(win);
  });
  ipcMain.handle('win:closeAborted', () => stayOpen());
  ipcMain.handle('app:homeDir', () => homedir());
  ipcMain.handle('app:getLang', () => langState());
  ipcMain.handle('app:setLang', (_e, pref: unknown) => {
    if (!isLangPref(pref) || isShot) return langState();
    try { writeSettings(settingsFile(), { lang: pref }); } catch { /* 写不进：本次照样切换 */ }
    applyLang(pref);
    buildMenu();
    updaterRefresh();
    for (const w of BrowserWindow.getAllWindows()) w.webContents.send('lang-changed', langState());
    return langState();
  });
  ipcMain.handle('kickoff:prepare', (_e, dir: string): KickoffPrep => {
    const skillPath = skillIn(repoRoot({ packaged: app.isPackaged, appPath: app.getAppPath(), env: process.env, home: homedir() }));
    if (skillPath || isShot) return { ok: true, skillPath }; // 截图模式只读：不写需求包
    try {
      writeKickoffFiles(dir, toolTarget());
    } catch (err) {
      return { ok: false, message: (err as Error).message };
    }
    return { ok: true, skillPath: null };
  });
}

/** Windows 上只开一个实例：升级安装会结束安装目录下的所有进程，第二个实例里没保存的改动会丢。 */
const secondInstance = isWin && !isShot && !app.requestSingleInstanceLock();
if (secondInstance) app.quit();
else if (isWin && !isShot) {
  app.on('second-instance', () => {
    const win = BrowserWindow.getAllWindows()[0];
    if (!win) return;
    if (win.isMinimized()) win.restore();
    win.show();
    win.focus();
  });
}

void app.whenReady().then(async () => {
  if (secondInstance) return;
  if (process.platform === 'darwin' && !app.isPackaged) app.dock?.setIcon(join(__dirname, '../../build/icon.png'));
  protocol.handle(DRAFT_SCHEME, (req) => {
    const file = resolveDraftPath(currentPkgDir, new URL(req.url).pathname);
    if (!file) return new Response('forbidden', { status: 403 });
    return net.fetch(pathToFileURL(file).toString());
  });
  initLang();
  registerIpc();
  initUpdater({ settingsFile: settingsFile(), isShot });
  buildMenu();
  const selfCheckOut = isShot ? process.argv.find((a) => a.startsWith('--selfcheck='))?.slice('--selfcheck='.length) : undefined;
  if (selfCheckOut) {
    // 顺带给 --selfcheck-pkg 指的需求包副本生成 ai/ 和 plan/（CI 用来验证装好的程序里的检查命令）
    const pkg = process.argv.find((a) => a.startsWith('--selfcheck-pkg='))?.slice('--selfcheck-pkg='.length);
    try { if (pkg) writeKickoffFiles(pkg, toolTarget()); } catch (e) { process.stderr.write(`${String(e)}\n`); app.exit(1); return; }
    app.exit((await runSelfCheck(selfCheckOut)) ? 0 : 1);
    return;
  }
  if (isShot) {
    await runShots({ createWindow, recentFile: recentFile() });
    app.quit();
    return;
  }
  // 识别工具预热（只有 mac 原生引擎需要）：先登记，窗口出来、歇一会儿再跑
  if (isMac && !useJsEngine()) planWarmup(navtitleBinary({ appPath: app.getAppPath(), packaged: app.isPackaged, resourcesPath: process.resourcesPath }));
  createWindow({ query: { splash: '1' } }).webContents.once('did-finish-load', () => { setTimeout(() => { void startWarmup(); }, 1500); });
  app.on('activate', () => { if (BrowserWindow.getAllWindows().length === 0) createWindow(); });
});

app.on('before-quit', () => closeIntent.quitRequested());
// will-quit 而不是 before-quit：窗口还可能拒绝关闭，那时不能动应用
app.on('will-quit', () => { stopWarmup(); updaterWillQuit(); });
app.on('window-all-closed', () => { if (!isShot && process.platform !== 'darwin') app.quit(); });


/** 需求包里的检查命令指向的应用和脚本 */
function toolTarget() {
  return { exe: process.execPath, script: join(app.getAppPath(), 'out', 'main', 'spec-tool.js') };
}

const pdfBinary = () => pdfpagesBinary({ appPath: app.getAppPath(), packaged: app.isPackaged, resourcesPath: process.resourcesPath });

/**
 * 剪贴板里拷贝的文件（真实路径）。Finder 写的 public.file-url 常是文件引用（file:///.file/id=…，看不出扩展名），
 * 所以先读 NSFilenamesPboardType（plist 里是真实路径），再退回 file-url。
 */
function clipboardFiles(): string[] {
  // 资源管理器里拷贝的文件（只给得到第一个）
  if (isWin) return parseFileNameW(clipboard.readBuffer('FileNameW'));
  const plist = clipboard.read('NSFilenamesPboardType');
  if (plist) {
    const paths = filePathsFromPlist(plist);
    if (paths.length) return paths;
  }
  const raw = clipboard.read('public.file-url');
  if (!raw) return [];
  try {
    const file = decodeURIComponent(new URL(raw).pathname);
    return file.startsWith('/.file/') ? [] : [file];
  } catch { return []; }
}

/** 剪贴板里的 PDF：拷贝的 .pdf 文件（返回路径；先于图像判断，拷贝文件时剪贴板里还有一张文件图标）或 PDF 数据（返回字节）；没有返回 null。 */
function clipboardPdf(): string | Uint8Array | null {
  const file = clipboardFiles().find((f) => /\.pdf$/i.test(f));
  if (file) return file;
  // Windows 上 Adobe 登记的剪贴板格式名是 Portable Document Format
  const buf = clipboard.readBuffer(isWin ? 'Portable Document Format' : 'com.adobe.pdf');
  return buf.length && isPdf(new Uint8Array(buf)) ? new Uint8Array(buf) : null;
}

/**
 * 剪贴板里的图：拷贝的图片文件优先（否则读到的是文件图标）；其次截图等图像数据。
 * Windows 的 nativeImage 只认 PNG / JPEG：其余格式的文件交给界面解码或提示，不退回剪贴板图像。
 */
function clipboardImage(): { png: Uint8Array } | ClipboardFileImage | null {
  const file = clipboardFiles().find((f) => (isWin ? /\.(png|jpe?g|gif|webp|hei[cf]|tiff?|bmp)$/i : /\.(png|jpe?g|gif|webp|heic|tiff?|bmp)$/i).test(f));
  let img: Electron.NativeImage | null = null;
  if (file) {
    img = nativeImage.createFromPath(file);
    if (img.isEmpty() && isWin) return foreignImage(file, () => readFileSync(file));
  }
  if (!img || img.isEmpty()) img = clipboard.readImage();
  return img.isEmpty() ? null : { png: new Uint8Array(img.toPNG()) };
}

/** 菜单粘贴只要知道有没有图，不转码 */
function hasClipboardImage(): boolean {
  if (!isWin) return clipboardImage() !== null;
  if (clipboardFiles().some((f) => /\.(png|jpe?g|gif|webp|hei[cf]|tiff?|bmp)$/i.test(f))) return true;
  return !clipboard.readImage().isEmpty();
}

/** 改名 SketchAnalysis → Sketch Canvas（2026-12-16）：最近打开列表从旧数据目录搬过来一次。 */
app.setName('Sketch Canvas');
if (!process.argv.includes('--shot')) {
  const now = app.getPath('userData');
  const old = join(app.getPath('appData'), 'sketch-analysis-app', 'recent.json');
  if (!existsSync(join(now, 'recent.json')) && existsSync(old)) {
    try { mkdirSync(now, { recursive: true }); copyFileSync(old, join(now, 'recent.json')); } catch { /* 搬不过来就从空列表开始 */ }
  }
}
