import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import type { CanvasFile } from '../shared/api';
import { atomicWrite } from './atomic';

export const CANVAS_FILE = 'canvas.json';

const isNum = (v: unknown): v is number => typeof v === 'number' && Number.isFinite(v);

/** 读 <包>/canvas.json；不存在或坏了就当没有（位置由 dagre 重排），不抛错。 */
export function readCanvas(dir: string): { canvas: CanvasFile; exists: boolean } {
  const file = join(dir, CANVAS_FILE);
  if (!existsSync(file)) return { canvas: { nodes: {} }, exists: false };
  try {
    const raw = JSON.parse(readFileSync(file, 'utf8')) as Partial<CanvasFile> | null;
    const nodes: CanvasFile['nodes'] = {};
    for (const [id, p] of Object.entries(raw?.nodes ?? {})) {
      if (p && isNum(p.x) && isNum(p.y)) nodes[id] = { x: p.x, y: p.y };
    }
    const v = raw?.viewport;
    const viewport = v && isNum(v.x) && isNum(v.y) && isNum(v.zoom) ? { x: v.x, y: v.y, zoom: v.zoom } : undefined;
    return { canvas: { nodes, ...(viewport ? { viewport } : {}) }, exists: true };
  } catch {
    return { canvas: { nodes: {} }, exists: false };
  }
}

export function writeCanvas(dir: string, canvas: CanvasFile): void {
  atomicWrite(join(dir, CANVAS_FILE), JSON.stringify(canvas, null, 2) + '\n');
}
