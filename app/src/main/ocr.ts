import { execFile } from 'node:child_process';
import { existsSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

/** 解析 navtitle 的 JSON 输出；识别不出（空串 / 报错 / 坏 JSON）返回 null。 */
export function parseNavTitle(stdout: string): string | null {
  try {
    const o = JSON.parse(stdout) as { title?: unknown; error?: unknown };
    if (o.error || typeof o.title !== 'string') return null;
    const t = o.title.trim();
    return t === '' ? null : t;
  } catch {
    return null;
  }
}

/** navtitle 二进制：打包后在 process.resourcesPath，开发时在 app/resources/。 */
export function navtitleBinary(dev: { appPath: string; packaged: boolean; resourcesPath: string }): string {
  return dev.packaged ? join(dev.resourcesPath, 'navtitle') : join(dev.appPath, 'resources', 'navtitle');
}

export type OcrDeps = { binary: string };

/** 调 Vision 识别导航标题。图可以是文件路径或 PNG 字节；二进制不存在 / 超时 / 失败都返回 null。 */
export function ocrNavTitle(image: string | Uint8Array, deps: OcrDeps): Promise<string | null> {
  if (!existsSync(deps.binary)) return Promise.resolve(null);
  let file: string;
  let tmp: string | null = null;
  if (typeof image === 'string') file = image;
  else {
    try {
      tmp = mkdtempSync(join(tmpdir(), 'sa-ocr-'));
      file = join(tmp, 'in.png');
      writeFileSync(file, image);
    } catch { return Promise.resolve(null); }
  }
  return new Promise((resolve) => {
    execFile(deps.binary, [file], { timeout: 5000, maxBuffer: 8 * 1024 * 1024 }, (err, stdout) => {
      if (tmp) rmSync(tmp, { recursive: true, force: true });
      resolve(err ? null : parseNavTitle(stdout));
    });
  });
}
