import { join } from 'node:path';

/**
 * 是否走跨平台引擎（PP-OCR + PDFium wasm）。win32 一律走；其他平台只有未打包时设 SKETCHCANVAS_ENGINE=js 才走（和原生引擎对比用）。
 * darwin 默认仍是 Vision / PDFKit 小工具。
 */
export function useJsEngine(
  platform: NodeJS.Platform = process.platform,
  env: NodeJS.ProcessEnv = process.env,
  packaged: boolean = isPackagedElectron(),
): boolean {
  return platform === 'win32' || (!packaged && env.SKETCHCANVAS_ENGINE === 'js');
}

/** Electron 里用 `electron <目录>` 启动时 process.defaultApp 为 true；打包后的应用没有它。不在 Electron 里（单元测试）算未打包。 */
function isPackagedElectron(): boolean {
  return !!process.versions.electron && !(process as { defaultApp?: boolean }).defaultApp;
}

/** 模型目录：打包后 resources/ocr，开发时 app/resources/ocr。 */
export function ocrModelDir(dev: { appPath: string; packaged: boolean; resourcesPath: string }): string {
  return dev.packaged ? join(dev.resourcesPath, 'ocr') : join(dev.appPath, 'resources', 'ocr');
}
