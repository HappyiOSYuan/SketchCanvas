import { mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  COLD_TIMEOUT_MS, isOcrWarming, ocrLines, ocrNavTitle, planWarmup, READY_TIMEOUT_MS, resetWarmup, startWarmup, stopWarmup, WARMUP_TIMEOUT_MS,
} from '../src/main/ocr';
import type { RunBinary } from '../src/main/ocr';

vi.mock('../src/main/engine/select', () => ({ useJsEngine: () => false }));

const binary = join(mkdtempSync(join(tmpdir(), 'sa-warm-')), 'navtitle');
writeFileSync(binary, '');
const OK = JSON.stringify({ title: '标题', lines: [{ text: '字', x: 0.5, top: 0.1, h: 0.1 }] });
const png = new Uint8Array([1, 2, 3]);
const flush = () => new Promise((r) => setTimeout(r, 0));

function fake() {
  const calls: { timeout: number; file: string; finish: (out: string | null) => void; kill: ReturnType<typeof vi.fn> }[] = [];
  const run: RunBinary = (_b, file, timeout) => {
    let finish: (out: string | null) => void = () => {};
    const done = new Promise<string | null>((r) => { finish = r; });
    const kill = vi.fn(() => finish(null));
    calls.push({ timeout, file, finish, kill });
    return { done, kill };
  };
  return { calls, run };
}

describe('识别预热', () => {
  afterEach(() => resetWarmup());

  it('预热中来的识别排队，不另起进程；成功后用 10 秒超时', async () => {
    const { calls, run } = fake();
    planWarmup(binary, run);
    expect(isOcrWarming()).toBe(true);
    void startWarmup();
    const a = ocrLines(png, { binary });
    const b = ocrNavTitle(png, { binary });
    await flush();
    expect(calls.map((c) => c.timeout)).toEqual([WARMUP_TIMEOUT_MS]);
    calls[0].finish(OK);
    await flush();
    expect(isOcrWarming()).toBe(false);
    expect(calls.slice(1).map((c) => c.timeout)).toEqual([READY_TIMEOUT_MS, READY_TIMEOUT_MS]);
    calls[1].finish(OK);
    calls[2].finish(OK);
    expect(await a).toHaveLength(1);
    expect(await b).toBe('标题');
  });

  it('还没到启动时间就有识别：当场开始预热并等它', async () => {
    const { calls, run } = fake();
    planWarmup(binary, run);
    void ocrLines(png, { binary });
    await flush();
    expect(calls.map((c) => c.timeout)).toEqual([WARMUP_TIMEOUT_MS]);
    void startWarmup();
    expect(calls).toHaveLength(1);
  });

  it('预热失败：照常识别，超时 30 秒', async () => {
    const { calls, run } = fake();
    planWarmup(binary, run);
    const a = ocrLines(png, { binary });
    await flush();
    calls[0].finish(null);
    await flush();
    expect(isOcrWarming()).toBe(false);
    expect(calls[1].timeout).toBe(COLD_TIMEOUT_MS);
    calls[1].finish(null);
    expect(await a).toBeNull();
  });

  it('超时值；退出时结束预热进程', async () => {
    expect([WARMUP_TIMEOUT_MS, READY_TIMEOUT_MS, COLD_TIMEOUT_MS]).toEqual([180_000, 10_000, 30_000]);
    const { calls, run } = fake();
    planWarmup(binary, run);
    const p = startWarmup();
    stopWarmup();
    expect(calls[0].kill).toHaveBeenCalled();
    await p;
  });
});
