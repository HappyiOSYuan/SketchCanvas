import { copyFileSync, existsSync, mkdirSync, mkdtempSync, readFileSync, watch } from 'node:fs';
import type { FSWatcher } from 'node:fs';
import { homedir, tmpdir } from 'node:os';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { BrowserWindow, Menu, app, clipboard, dialog, ipcMain, nativeImage, net, protocol, shell } from 'electron';
import type { MenuItemConstructorOptions } from 'electron';
import { DRAFT_SCHEME } from '../shared/api';
import type { CanvasFile, CreateArgs, MenuAction, SaveResult } from '../shared/api';
import { writeCanvas } from './canvas';
import { saveCopy } from './copy';
import { createPackage } from './create';
import { repoRoot, skillPathOf } from './skillHome';
import { resolveDraftPath } from './draft';
import { parseDocument } from 'yaml';
import { draftAbs, renameDraftFile, writeDraftFile } from './draftFiles';
import { navtitleBinary, ocrNavTitle } from './ocr';
import { checkText, loadApiDoc, loadTests, openPackage, recheck } from './project';
import { atomicWrite } from './atomic';
import { addRecent, listRecent } from './recent';
import { runShots } from './shot';
import { listTrunkDirs } from './trunkTree';

const isShot = process.argv.includes('--shot');
if (isShot) app.setPath('userData', mkdtempSync(join(tmpdir(), 'sa-shot-')));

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
let dirty = false;
let forceClose = false;
const recentFile = () => join(app.getPath('userData'), 'recent.json');

export function createWindow(opts: { width?: number; height?: number; show?: boolean; query?: Record<string, string> } = {}): BrowserWindow {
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
    titleBarStyle: 'hiddenInset',
    trafficLightPosition: { x: 20, y: 18 },
    webPreferences: {
      preload: join(__dirname, '../preload/index.js'),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
      backgroundThrottling: false,
    },
  });
  const rendererUrl = process.env['ELECTRON_RENDERER_URL'];
  const query = opts.query ?? {};
  if (!app.isPackaged && rendererUrl) {
    const u = new URL(rendererUrl);
    for (const [k, v] of Object.entries(query)) u.searchParams.set(k, v);
    void win.loadURL(u.toString());
  } else {
    void win.loadFile(join(__dirname, '../renderer/index.html'), { query });
  }
  if (!isShot) {
    win.on('close', (e) => {
      if (!dirty || forceClose) return;
      e.preventDefault();
      const r = dialog.showMessageBoxSync(win, {
        type: 'warning',
        message: '画布有未保存的修改',
        detail: '关闭前要保存吗？',
        buttons: ['保存', '不保存', '取消'],
        defaultId: 0,
        cancelId: 2,
      });
      if (r === 0) win.webContents.send('menu', 'save-and-close' satisfies MenuAction);
      else if (r === 1) { forceClose = true; win.close(); }
    });
  }
  return win;
}

function send(action: MenuAction) {
  BrowserWindow.getFocusedWindow()?.webContents.send('menu', action);
}

function buildMenu() {
  const template: MenuItemConstructorOptions[] = [
    { role: 'appMenu' },
    {
      label: '文件',
      submenu: [
        { label: '新建需求包…', accelerator: 'CmdOrCtrl+N', click: () => send('new') },
        { label: '打开文件夹…', accelerator: 'CmdOrCtrl+O', click: () => send('open') },
        { type: 'separator' },
        { label: '保存', accelerator: 'CmdOrCtrl+S', click: () => send('save') },
        { label: '重新检查', accelerator: 'CmdOrCtrl+R', click: () => send('recheck') },
        { type: 'separator' },
        { role: 'close' },
      ],
    },
    {
      label: '编辑',
      submenu: [
        { label: '撤销', accelerator: 'CmdOrCtrl+Z', click: () => send('undo') },
        { label: '重做', accelerator: 'CmdOrCtrl+Shift+Z', click: () => send('redo') },
        { type: 'separator' },
        { role: 'cut' },
        { role: 'copy' },
        {
          label: '粘贴',
          accelerator: 'CmdOrCtrl+V',
          click: (_item, win) => {
            const wc = (win as BrowserWindow | undefined)?.webContents ?? BrowserWindow.getFocusedWindow()?.webContents;
            if (!wc) return;
            // 剪贴板里有图：交给画布新建页面；否则照常粘贴文字
            if (!clipboardImage().isEmpty()) wc.send('menu', 'paste-image' satisfies MenuAction);
            else wc.paste();
          },
        },
        { role: 'selectAll' },
      ],
    },
    {
      label: '视图',
      submenu: [
        // 这些快捷键由画布窗口自己处理（registerAccelerator: false 只在菜单里显示）；点菜单项走同一个动作
        { label: '放大', accelerator: 'CmdOrCtrl+Plus', registerAccelerator: false, click: () => send('zoom-in') },
        { label: '缩小', accelerator: 'CmdOrCtrl+-', registerAccelerator: false, click: () => send('zoom-out') },
        { label: '适应全部', accelerator: 'CmdOrCtrl+0', registerAccelerator: false, click: () => send('zoom-fit') },
        { label: '实际大小（100%）', accelerator: 'CmdOrCtrl+1', registerAccelerator: false, click: () => send('zoom-reset') },
        { type: 'separator' },
        { label: '就绪待办', accelerator: 'CmdOrCtrl+J', registerAccelerator: false, click: () => send('toggle-todo') },
        { label: '接口与清单', accelerator: 'CmdOrCtrl+.', registerAccelerator: false, click: () => send('open-apis') },
        { label: '流程与决策', click: () => send('open-flows') },
        { label: '关闭浮层', accelerator: 'Escape', registerAccelerator: false, click: () => send('close-overlay') },
        { type: 'separator' },
        { label: '复制开工指令', accelerator: 'Shift+CmdOrCtrl+C', registerAccelerator: false, click: () => send('copy-kickoff') },
        { type: 'separator' },
        { role: 'toggleDevTools' },
        { role: 'togglefullscreen' },
      ],
    },
    { role: 'windowMenu' },
  ];
  Menu.setApplicationMenu(Menu.buildFromTemplate(template));
}

function registerIpc() {
  ipcMain.handle('recent:list', () => listRecent(recentFile()));
  ipcMain.handle('dialog:chooseDirectory', async (e, title: string, defaultPath?: string) => {
    const win = BrowserWindow.fromWebContents(e.sender) ?? undefined;
    const opts = { title, defaultPath, properties: ['openDirectory', 'createDirectory'] as ('openDirectory' | 'createDirectory')[] };
    const r = win ? await dialog.showOpenDialog(win, opts) : await dialog.showOpenDialog(opts);
    return r.canceled ? null : r.filePaths[0];
  });
  ipcMain.handle('dialog:chooseFile', async (e, title: string, extensions: string[]) => {
    const win = BrowserWindow.fromWebContents(e.sender) ?? undefined;
    const opts = { title, properties: ['openFile'] as 'openFile'[], filters: [{ name: '文件', extensions }] };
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
        name: r.data.spec.module?.name ?? r.data.dir,
        pages,
        designErrors: r.data.checks.design.filter((f) => f.level === 'error').length,
        designWarns: r.data.checks.design.filter((f) => f.level === 'warn').length,
        openedAt: Date.now(),
      });
    }
    return r;
  });
  ipcMain.handle('pkg:create', (_e, args: CreateArgs) => createPackage(args));
  ipcMain.handle('trunk:listDirs', (_e, repo: string, rel: string) => listTrunkDirs(repo, rel));
  ipcMain.handle('pkg:save', (_e, dir: string, canvas: CanvasFile, specText: string | null): SaveResult => {
    if (isShot) return { ok: false, message: '截图模式只读' };
    try {
      if (specText !== null) {
        if (parseDocument(specText).errors.length) return { ok: false, message: 'spec 内容无法解析，已拒绝写入' };
        atomicWrite(join(dir, 'spec.yaml'), specText);
      }
      writeCanvas(dir, canvas);
    } catch (err) {
      const ex = err as NodeJS.ErrnoException;
      return { ok: false, code: ex.code, message: ex.message };
    }
    return { ok: true, checks: recheck(dir) };
  });
  ipcMain.handle('pkg:saveCopy', (_e, dir: string, dest: string, canvas: CanvasFile, specText: string) => (isShot ? { ok: false, message: '截图模式只读' } : saveCopy(dir, dest, canvas, specText)));
  ipcMain.handle('pkg:checkText', (_e, dir: string, text: string) => {
    try { return checkText(dir, text); } catch { return null; }
  });
  ipcMain.handle('apidoc:load', (_e, dir: string, repo: string, apiDoc: string) => loadApiDoc(dir, repo, apiDoc));
  ipcMain.handle('tests:load', (_e, dir: string, repo: string, tests: string, sections: string[]) => loadTests(dir, repo, tests, sections));
  ipcMain.handle('clipboard:writeText', (_e, text: string) => {
    if (isShot) return true; // 截图模式不动用户的剪贴板
    clipboard.writeText(text);
    return true;
  });
  ipcMain.handle('draft:write', (_e, dir: string, rel: string, data: Uint8Array) => writeDraftFile(dir, rel, data));
  ipcMain.handle('draft:rename', (_e, dir: string, from: string, to: string) => renameDraftFile(dir, from, to));
  ipcMain.handle('draft:ocrNavTitle', (_e, dir: string, rel: string) => {
    const abs = draftAbs(dir, rel);
    if (!abs) return null;
    return ocrNavTitle(abs, { binary: navtitleBinary({ appPath: app.getAppPath(), packaged: app.isPackaged, resourcesPath: process.resourcesPath }) });
  });
  ipcMain.handle('clipboard:readImage', () => {
    const img = clipboardImage();
    return img.isEmpty() ? null : new Uint8Array(img.toPNG());
  });
  ipcMain.handle('pkg:recheck', (_e, dir: string) => {
    try { return recheck(dir); } catch { return null; }
  });
  ipcMain.handle('shell:reveal', (_e, p: string) => shell.showItemInFolder(p));
  ipcMain.handle('shell:openInEditor', (_e, p: string) => shell.openPath(p));
  ipcMain.handle('win:setDirty', (e, d: boolean, title: string) => {
    dirty = d;
    const win = BrowserWindow.fromWebContents(e.sender);
    win?.setTitle(`${d ? '• ' : ''}${title}`);
    win?.setDocumentEdited(d);
  });
  ipcMain.handle('win:closeNow', (e) => {
    forceClose = true;
    BrowserWindow.fromWebContents(e.sender)?.close();
  });
  ipcMain.handle('app:homeDir', () => homedir());
  ipcMain.handle('app:skillPath', () => skillPathOf(repoRoot({ packaged: app.isPackaged, appPath: app.getAppPath(), env: process.env, home: homedir() })));
}

void app.whenReady().then(async () => {
  if (process.platform === 'darwin' && !app.isPackaged) app.dock?.setIcon(join(__dirname, '../../build/icon.png'));
  protocol.handle(DRAFT_SCHEME, (req) => {
    const file = resolveDraftPath(currentPkgDir, new URL(req.url).pathname);
    if (!file) return new Response('forbidden', { status: 403 });
    return net.fetch(pathToFileURL(file).toString());
  });
  registerIpc();
  buildMenu();
  if (isShot) {
    await runShots({ createWindow, recentFile: recentFile() });
    app.quit();
    return;
  }
  createWindow({ query: { splash: '1' } });
  app.on('activate', () => { if (BrowserWindow.getAllWindows().length === 0) createWindow(); });
});

app.on('window-all-closed', () => { if (!isShot && process.platform !== 'darwin') app.quit(); });


/** 剪贴板里的图：截图（图像数据）优先；在 Finder 里拷贝的图片文件（只有文件 URL）也读出来。 */
function clipboardImage(): Electron.NativeImage {
  const img = clipboard.readImage();
  if (!img.isEmpty()) return img;
  const raw = clipboard.read('public.file-url');
  if (!raw) return img;
  try {
    const file = decodeURIComponent(new URL(raw).pathname);
    if (/\.(png|jpe?g|gif|webp|heic|tiff?|bmp)$/i.test(file)) return nativeImage.createFromPath(file);
  } catch { /* 不是文件 URL */ }
  return img;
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
