/** PP-OCR 的预处理、DB 后处理、CTC 解码和结果整理：全部是纯函数。参数取自模型自带的 inference.yml。 */
import type { Rect } from './image';

export const DET_MEAN = [0.485, 0.456, 0.406] as const;
export const DET_STD = [0.229, 0.224, 0.225] as const;
export const REC_MEAN = [0.5, 0.5, 0.5] as const;
export const REC_STD = [0.5, 0.5, 0.5] as const;
export const DB = { thresh: 0.2, boxThresh: 0.45, unclipRatio: 1.4, minSide: 3 } as const;

/** 长边不超过它就整图检测，否则切块 */
export const DET_WHOLE_MAX = 1280;
export const TILE = 960;
export const TILE_OVERLAP = 256;

export const REC_HEIGHT = 48;
export const REC_MIN_WIDTH = 320;
export const REC_MAX_WIDTH = 3200;

/** 一个方向的切块起点：块与块重叠 overlap，最后一块贴边。 */
export function tileStarts(len: number, tile: number, overlap: number): number[] {
  if (len <= tile) return [0];
  const out: number[] = [];
  for (let s = 0; ; s += tile - overlap) {
    if (s + tile >= len) { out.push(len - tile); return out; }
    out.push(s);
  }
}

export interface DetTile { rect: Rect; dw: number; dh: number }

/** 检测要跑哪些块、各缩放到多大（两边都是 32 的倍数）。 */
export function detPlan(width: number, height: number): DetTile[] {
  const whole = Math.max(width, height) <= DET_WHOLE_MAX;
  const xs = whole ? [0] : tileStarts(width, TILE, TILE_OVERLAP);
  const ys = whole ? [0] : tileStarts(height, TILE, TILE_OVERLAP);
  const round32 = (v: number) => Math.max(32, Math.round(v / 32) * 32);
  const out: DetTile[] = [];
  for (const y of ys) {
    for (const x of xs) {
      const w = whole ? width : Math.min(TILE, width);
      const h = whole ? height : Math.min(TILE, height);
      out.push({ rect: { x, y, w, h }, dw: round32(w), dh: round32(h) });
    }
  }
  return out;
}

/**
 * DB 后处理：概率图二值化 → 连通块 → 取外接矩形（界面文字是横排的，不求旋转框）→ 按 unclip 比例外扩。
 * 返回概率图坐标下的框。
 */
export function dbBoxes(prob: ArrayLike<number>, w: number, h: number, opts: { thresh: number; boxThresh: number; unclipRatio: number; minSide: number } = DB): Rect[] {
  const seen = new Uint8Array(w * h);
  const stack: number[] = [];
  const out: Rect[] = [];
  for (let start = 0; start < w * h; start++) {
    if (seen[start] || !(prob[start] > opts.thresh)) continue;
    let x0 = w, x1 = 0, y0 = h, y1 = 0, sum = 0, n = 0;
    seen[start] = 1;
    stack.push(start);
    while (stack.length) {
      const p = stack.pop()!;
      const x = p % w, y = (p - x) / w;
      if (x < x0) x0 = x;
      if (x > x1) x1 = x;
      if (y < y0) y0 = y;
      if (y > y1) y1 = y;
      sum += prob[p];
      n++;
      for (let dy = -1; dy <= 1; dy++) {
        for (let dx = -1; dx <= 1; dx++) {
          const nx = x + dx, ny = y + dy;
          if (nx < 0 || ny < 0 || nx >= w || ny >= h) continue;
          const q = ny * w + nx;
          if (!seen[q] && prob[q] > opts.thresh) { seen[q] = 1; stack.push(q); }
        }
      }
    }
    const bw = x1 - x0 + 1, bh = y1 - y0 + 1;
    if (Math.min(bw, bh) < opts.minSide || sum / n < opts.boxThresh) continue;
    const d = (bw * bh * opts.unclipRatio) / (2 * (bw + bh));
    const left = Math.max(0, x0 - d), top = Math.max(0, y0 - d);
    out.push({ x: left, y: top, w: Math.min(w, x1 + 1 + d) - left, h: Math.min(h, y1 + 1 + d) - top });
  }
  return out;
}

/**
 * 贴着切块内侧边、且比重叠区小的框是被切断的半截：相邻块里有它的完整版，丢掉。box / tile 都是原图坐标。
 */
export function cutByTile(box: Rect, tile: Rect, width: number, height: number): boolean {
  const cut = (lo: number, size: number, from: number, len: number, total: number) =>
    size < TILE_OVERLAP / 2 && ((from > 0 && lo <= from + 1) || (from + len < total && lo + size >= from + len - 1));
  return cut(box.x, box.w, tile.x, tile.w, width) || cut(box.y, box.h, tile.y, tile.h, height);
}

/** 切块重叠处同一行会被检出两次或被切成两半：同一行且横向相交的框合成一个。 */
export function mergeBoxes(boxes: Rect[]): Rect[] {
  const out = boxes.map((b) => ({ ...b }));
  for (let merged = true; merged; ) {
    merged = false;
    for (let i = 0; i < out.length; i++) {
      for (let j = i + 1; j < out.length; j++) {
        const a = out[i], b = out[j];
        const ov = Math.min(a.y + a.h, b.y + b.h) - Math.max(a.y, b.y);
        const oh = Math.min(a.x + a.w, b.x + b.w) - Math.max(a.x, b.x);
        if (ov < 0.6 * Math.min(a.h, b.h) || oh <= 0) continue;
        const x = Math.min(a.x, b.x), y = Math.min(a.y, b.y);
        out[i] = { x, y, w: Math.max(a.x + a.w, b.x + b.w) - x, h: Math.max(a.y + a.h, b.y + b.h) - y };
        out.splice(j, 1);
        merged = true;
        j--;
      }
    }
  }
  return out;
}

/** 识别输入宽度：高缩到 48，宽按比例（上限 3200）。 */
export const recWidth = (box: Rect) => Math.min(REC_MAX_WIDTH, Math.max(8, Math.ceil((REC_HEIGHT * box.w) / box.h)));

/** CTC 贪心解码。chars[0] 是空白符位置；data 为 steps×classes 的 softmax 输出。 */
export function ctcDecode(data: ArrayLike<number>, steps: number, classes: number, chars: readonly string[], offset = 0): { text: string; conf: number } {
  let text = '', sum = 0, n = 0, prev = 0;
  for (let t = 0; t < steps; t++) {
    const base = offset + t * classes;
    let best = 0, p = data[base];
    for (let c = 1; c < classes; c++) if (data[base + c] > p) { p = data[base + c]; best = c; }
    if (best !== 0 && best !== prev) { text += chars[best] ?? ''; sum += p; n++; }
    prev = best;
  }
  return { text: text.trim(), conf: n ? sum / n : 0 };
}

/** inference.yml 的 character_dict → 类别表：空白符 + 字典 + 空格。 */
export const ctcChars = (dict: readonly string[]) => ['', ...dict, ' '];

/** 与 navtitle 的输出同形（归一化，原点左上；x=框中心，top=框上边）。 */
export interface EngineLine { text: string; conf: number; x: number; top: number; h: number }

/** 框高不另做校准：同一批图对照 Vision，框高比值的中位数约 1.03。 */
export function toLine(box: Rect, text: string, conf: number, width: number, height: number): EngineLine {
  return { text, conf, x: (box.x + box.w / 2) / width, top: box.y / height, h: box.h / height };
}

/** 阅读顺序：从上到下，同一行从左到右。 */
export function readingOrder(lines: EngineLine[]): EngineLine[] {
  const rows: EngineLine[][] = [];
  for (const l of [...lines].sort((a, b) => a.top + a.h / 2 - (b.top + b.h / 2))) {
    const row = rows[rows.length - 1];
    if (row && l.top + l.h / 2 - (row[0].top + row[0].h / 2) < row[0].h / 2) row.push(l);
    else rows.push([l]);
  }
  return rows.flatMap((r) => r.sort((a, b) => a.x - b.x));
}

/** 导航标题：与 navtitle.swift 同一条规则（顶部 15% 内、水平居中 0.3–0.7、字最大的一行）。 */
export function titleOf(lines: readonly EngineLine[]): string {
  const c = lines.filter((l) => l.top < 0.15 && Math.abs(l.x - 0.5) < 0.2).sort((a, b) => b.h - a.h);
  return c[0]?.text ?? '';
}
