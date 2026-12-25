/** 主进程这一侧：按需启动引擎进程，请求排队逐个发；超时或进程崩了返回 null，下次请求重新启动。 */
import type { UtilityProcess } from 'electron';
import { join } from 'node:path';
import type { EngineNote, EngineReply, EngineRequest, EngineResult } from './protocol';

/** 闲置这么久就结束进程，把模型和 wasm 占的内存还回去 */
const IDLE_MS = 180_000;

let child: UtilityProcess | null = null;
let pending: { id: number; done: (r: unknown) => void } | null = null;
let queue: Promise<unknown> = Promise.resolve();
let seq = 0;
let idle: NodeJS.Timeout | undefined;
let hooked = false;

/** 最近的引擎记录（进度、错误、引擎进程的 stderr、退出码）。对外仍只返回 null，原因从这里查（自检会写进 JSON）。 */
const diagnostics: string[] = [];
export function noteEngine(text: string) {
  diagnostics.push(text.slice(0, 2000));
  if (diagnostics.length > 60) diagnostics.shift();
}
/** 取走目前为止的记录 */
export const takeEngineDiagnostics = () => diagnostics.splice(0);

function stop() {
  const c = child;
  child = null;
  c?.kill();
  pending?.done(null);
}

async function start(): Promise<UtilityProcess> {
  if (child) return child;
  const { app, utilityProcess } = await import('electron');
  if (!hooked) { hooked = true; app.once('will-quit', stop); }
  const c = utilityProcess.fork(join(__dirname, 'engine-worker.js'), [], { serviceName: 'Sketch Canvas Engine', stdio: ['ignore', 'ignore', 'pipe'] });
  c.stderr?.on('data', (d: Buffer) => noteEngine(`stderr: ${String(d).trim()}`));
  c.on('message', (m: EngineReply | EngineNote) => {
    if ('note' in m) noteEngine(m.note);
    else if (pending?.id === m.id) pending.done(m.result);
  });
  c.on('exit', (code) => {
    if (child !== c) return; // 自己结束的（闲置、超时）
    noteEngine(`engine process exited: code ${code}`);
    child = null;
    pending?.done(null);
  });
  child = c;
  return c;
}

export function runEngine<R extends EngineRequest>(req: R, timeoutMs: number): Promise<EngineResult<R> | null> {
  const next = queue.then(async () => {
    clearTimeout(idle);
    const c = await start();
    const id = ++seq;
    const result = await new Promise<unknown>((resolve) => {
      const timer = setTimeout(() => { noteEngine(`${req.kind} timeout after ${timeoutMs}ms`); stop(); }, timeoutMs);
      pending = { id, done: (r) => { clearTimeout(timer); pending = null; resolve(r); } };
      c.postMessage({ id, req });
    });
    idle = setTimeout(stop, IDLE_MS);
    idle.unref?.();
    return result as EngineResult<R> | null;
  }).catch((e: unknown) => {
    noteEngine(`${req.kind} failed in main: ${String(e)}`);
    return null;
  });
  queue = next;
  return next;
}
