/**
 * 平台判断和窗口标题栏的尺寸 / 颜色。主进程、渲染进程、单元测试都能用（不引 electron / node）。
 * 主进程直接读 process.platform；渲染进程（沙箱里没有 process）由 lib/platform.ts 用 query 带来的值登记。
 */
export type Platform = string;

let registered: Platform | null = null;
export function setPlatform(p: Platform): void { registered = p; }
export function currentPlatform(): Platform {
  return registered ?? (globalThis as { process?: { platform?: string } }).process?.platform ?? 'darwin';
}

/** canvas = 画布（顶栏浮岛）；default = 开始页 / 错误页 */
export type ChromeMode = 'canvas' | 'default';
/** 页面上盖着整屏层时系统按钮区跟着变色：page = 没有白色通栏、直接露出画布底色的页（解析失败页），dim = 半透明遮罩，dark = 拆图 / 看图，splash = 开场动画 */
export type ChromeShade = 'page' | 'dim' | 'dark' | 'splash';
export interface TitleBarOverlayStyle { color: string; symbolColor: string; height: number }

/** 画布里要把浮岛（top 12、高 38）整个让开；开始页顶栏高 48，留出 1px 下边线 */
const OVERLAY_HEIGHT: Record<ChromeMode, number> = { canvas: 50, default: 47 };
const OVERLAY_COLOR: Record<ChromeMode, { plain: string; dim: string }> = {
  canvas: { plain: '#F7F7F5', dim: '#C6C6C6' },
  default: { plain: '#FFFFFF', dim: '#C7C8C8' },
};

/** Windows 右上角系统按钮区（titleBarOverlay）的样式 */
export function titleBarOverlayFor(mode: ChromeMode, shade?: ChromeShade): TitleBarOverlayStyle {
  const height = OVERLAY_HEIGHT[mode];
  if (shade === 'dark') return { color: '#1B1D21', symbolColor: '#FFFFFF', height };
  if (shade === 'splash') return { color: '#156AD8', symbolColor: '#FFFFFF', height };
  if (shade === 'page') return { color: OVERLAY_COLOR.canvas.plain, symbolColor: '#1B1D21', height };
  return { color: OVERLAY_COLOR[mode][shade === 'dim' ? 'dim' : 'plain'], symbolColor: '#1B1D21', height };
}
