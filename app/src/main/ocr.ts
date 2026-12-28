import { execFile } from 'node:child_process';
import type { ChildProcess } from 'node:child_process';
import { existsSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { jsOcr } from './engine/ocr';
import { titleOf } from './engine/ocrCore';
import { useJsEngine } from './engine/select';
import { WARMUP_PNG } from './ocrWarmImage';

/**
 * 新装 / 更新后 navtitle 第一次运行，系统要编译识别模型（约 15 秒，见过 88 秒），中途杀掉就白编了、下次从头来。
 * 所以启动后先不限短超时地跑一次（预热），别的识别等它做完。
 */
export const WARMUP_TIMEOUT_MS = 180_000;
/** 预热成功后的正常调用 */
export const READY_TIMEOUT_MS = 10_000;
/** 没预热过 / 预热失败 */
export const COLD_TIMEOUT_MS = 30_000;

/** 跑一次识别工具：done 给出 stdout，失败 / 超时给 null */
export type RunBinary = (binary: string, file: string, timeoutMs: number) => { done: Promise<string | null>; kill: () => void };

const runBinary: RunBinary = (binary, file, timeout) => {
  let child: ChildProcess | undefined;
  const done = new Promise<string | null>((resolve) => {
    child = execFile(binary, [file], { timeout, maxBuffer: 8 * 1024 * 1024 }, (err, stdout) => resolve(err ? null : stdout));
  });
  return { done, kill: () => { child?.kill('SIGKILL'); } };
};

let planned: { binary: string; run: RunBinary } | null = null;
let warming: Promise<void> | null = null;
let warm: 'no' | 'running' | 'ok' | 'failed' = 'no';
let stop = () => {};
let quitting = false;

/** 登记要预热（还不跑）：这之后来的识别都会先等预热 */
export function planWarmup(binary: string, run: RunBinary = runBinary): void {
  if (existsSync(binary)) planned = { binary, run };
}

/** 开始预热（只跑一次）；失败静默 */
export function startWarmup(): Promise<void> {
  if (!planned) return Promise.resolve();
  if (warming) return warming;
  const { binary, run } = planned;
  warm = 'running';
  warming = (async () => {
    let tmp = '';
    try {
      tmp = mkdtempSync(join(tmpdir(), 'sa-ocr-'));
      const file = join(tmp, 'warm.png');
      writeFileSync(file, Buffer.from(WARMUP_PNG, 'base64'));
      const job = run(binary, file, WARMUP_TIMEOUT_MS);
      stop = () => { job.kill(); rmSync(tmp, { recursive: true, force: true }); };
      const out = await job.done;
      warm = out !== null && parseOcrLines(out) ? 'ok' : 'failed';
    } catch {
      warm = 'failed';
    } finally {
      stop = () => {};
      if (tmp) rmSync(tmp, { recursive: true, force: true });
    }
  })();
  return warming;
}

/** 预热登记了但还没做完 */
export const isOcrWarming = (): boolean => !!planned && (warm === 'no' || warm === 'running');

/** 应用退出：不留下还在编译的进程 */
export function stopWarmup(): void {
  quitting = true;
  stop();
}

export function resetWarmup(): void {
  planned = null;
  warming = null;
  warm = 'no';
  stop = () => {};
  quitting = false;
}

/** 等预热结束，再按当时的状态给超时 */
async function runWhenReady(binary: string, file: string): Promise<string | null> {
  const run = planned?.run ?? runBinary;
  await startWarmup();
  if (quitting) return null;
  return run(binary, file, warm === 'ok' ? READY_TIMEOUT_MS : COLD_TIMEOUT_MS).done;
}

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

/** 识别导航标题（darwin 用 Vision 小工具，win32 用 engine/）。图可以是文件路径或 PNG 字节；二进制不存在 / 超时 / 失败都返回 null。 */
export function ocrNavTitle(image: string | Uint8Array, deps: OcrDeps): Promise<string | null> {
  if (useJsEngine()) return jsOcr(image).then((lines) => (lines && titleOf(lines).trim()) || null);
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
  return runWhenReady(deps.binary, file).then((out) => {
    if (tmp) rmSync(tmp, { recursive: true, force: true });
    return out === null ? null : parseNavTitle(out);
  });
}

export interface OcrLineOut { text: string; x: number; top: number; h: number }

/** 解析 navtitle 输出里的全部行；坏数据返回 null。 */
export function parseOcrLines(stdout: string): OcrLineOut[] | null {
  try {
    const o = JSON.parse(stdout) as { lines?: unknown };
    if (!Array.isArray(o.lines)) return null;
    const out: OcrLineOut[] = [];
    for (const l of o.lines as Record<string, unknown>[]) {
      if (typeof l.text === 'string' && typeof l.x === 'number' && typeof l.top === 'number' && typeof l.h === 'number') out.push({ text: l.text, x: l.x, top: l.top, h: l.h });
    }
    return out;
  } catch {
    return null;
  }
}

/** 调 Vision 取一张图里识别出的全部文字行；二进制不存在 / 超时 / 失败返回 null。 */
export function ocrLines(image: Uint8Array, deps: OcrDeps): Promise<OcrLineOut[] | null> {
  if (useJsEngine()) return jsOcr(image).then((lines) => lines && lines.map(({ text, x, top, h }) => ({ text, x, top, h })));
  if (!existsSync(deps.binary)) return Promise.resolve(null);
  let tmp: string;
  let file: string;
  try {
    tmp = mkdtempSync(join(tmpdir(), 'sa-ocr-'));
    file = join(tmp, 'in.png');
    writeFileSync(file, image);
  } catch { return Promise.resolve(null); }
  return runWhenReady(deps.binary, file).then((out) => {
    rmSync(tmp, { recursive: true, force: true });
    return out === null ? null : parseOcrLines(out);
  });
}
