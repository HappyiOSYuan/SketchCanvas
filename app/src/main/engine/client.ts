/** 主进程这一侧：按需启动引擎进程，请求排队逐个发；超时或进程崩了返回 null，下次请求重新启动。 */
import type { UtilityProcess } from 'electron';
import { join } from 'node:path';
import type { EngineReply, EngineRequest, EngineResult } from './protocol';

/** 闲置这么久就结束进程，把模型和 wasm 占的内存还回去 */
const IDLE_MS = 180_000;

let child: UtilityProcess | null = null;
let pending: { id: number; done: (r: unknown) => void } | null = null;
let queue: Promise<unknown> = Promise.resolve();
let seq = 0;
let idle: NodeJS.Timeout | undefined;
let hooked = false;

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
  const c = utilityProcess.fork(join(__dirname, 'engine-worker.js'), [], { serviceName: 'Sketch Canvas Engine' });
  c.on('message', (m: EngineReply) => { if (pending?.id === m.id) pending.done(m.result); });
  c.on('exit', () => {
    if (child !== c) return;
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
      const timer = setTimeout(() => stop(), timeoutMs);
      pending = { id, done: (r) => { clearTimeout(timer); pending = null; resolve(r); } };
      c.postMessage({ id, req });
    });
    idle = setTimeout(stop, IDLE_MS);
    idle.unref?.();
    return result as EngineResult<R> | null;
  }).catch(() => null);
  queue = next;
  return next;
}
