/**
 * 渲染端的平台：主进程建窗口时用 query 带过来。这里只放和 Windows 外壳有关的东西：
 * 登记平台、给 <html> 打 data-platform、系统按钮区跟着页面变色、触控板缩放。mac 上什么都不改。
 */
import { setTextPlatform } from '../../../shared/i18n';
import { setPlatform, titleBarOverlayFor } from '../../../shared/platform';
import type { ChromeMode, ChromeShade } from '../../../shared/platform';

const query = typeof location === 'undefined' ? null : new URLSearchParams(location.search);
const fromQuery = query?.get('platform');
if (fromQuery) {
  setPlatform(fromQuery);
  setTextPlatform(fromQuery);
}
export const isWin = fromQuery === 'win32';

let mode: ChromeMode = 'default';
let shade: ChromeShade | undefined;
let stub: HTMLElement | null = null;

function paint() {
  void window.sa.setTrafficLights(mode, shade);
  if (!stub) return;
  const o = titleBarOverlayFor(mode, shade);
  Object.assign(stub.style, { background: o.color, color: o.symbolColor, height: `${o.height}px` });
}

/** 画布 / 开始页切换时调：mac 挪红绿灯，Windows 改右上角按钮区 */
export function setChrome(next: ChromeMode): void {
  mode = next;
  paint();
}

/** 现在盖在页面最上面的整屏层（决定系统按钮区的颜色） */
function currentShade(): ChromeShade | undefined {
  if (document.querySelector('.splash')) return 'splash';
  if (document.querySelector('.split-mask, .viewer-mask, .pi-zoom')) return 'dark';
  if (document.querySelector('.modal-mask, .bigwin-mask')) return 'dim';
  return document.querySelector('.err-wrap') ? 'page' : undefined;
}

export function installChrome(): void {
  if (!isWin) return;
  document.documentElement.dataset['platform'] = 'win32';
  // 在非 Windows 上出图时的占位按钮
  if (query?.get('captionStub') === '1') {
    stub = document.createElement('div');
    stub.id = 'caption-stub';
    for (const glyph of ['\u2500', '\u25A1', '\u2715']) stub.appendChild(document.createElement('span')).textContent = glyph;
    document.body.appendChild(stub);
  }
  const update = () => {
    const next = currentShade();
    if (next === shade) return;
    shade = next;
    paint();
  };
  new MutationObserver(update).observe(document.body, { childList: true, subtree: true });
  update();
}

/**
 * Ctrl + 滚轮的缩放倍数。Windows 触控板捏合发来的是带 ctrlKey 的小增量滚轮事件，
 * Vue Flow 只在 mac 上把它当缩放，这里补上；鼠标滚轮（增量大）保持 Vue Flow 原来的步子。
 */
export function wheelZoomFactor(deltaY: number, deltaMode: number): number {
  const d = deltaY * (deltaMode === 1 ? 0.05 : deltaMode ? 1 : 0.002);
  return 2 ** (-d * (deltaMode === 0 && Math.abs(deltaY) < 50 ? 10 : 1));
}
