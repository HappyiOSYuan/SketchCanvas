/** 智能对齐：拖动 / 自动生成时的参考线与吸附（纯函数，画布坐标）。 */
/** 画布网格间距，和背景点阵一致 */
export const GRID = 24;
export interface Box { x: number; y: number; w: number; h: number }
export interface VGuide { x: number; y0: number; y1: number }
export interface HGuide { y: number; x0: number; x1: number }
export interface Guides { v: VGuide[]; h: HGuide[] }
export interface SnapResult { x: number; y: number; guides: Guides }

const EPS = 0.5;
const lines = (a: number, size: number) => [a, a + size / 2, a + size];

/** 一个轴上找最近的对齐偏移；没命中返回 null。 */
function bestDelta(start: number, size: number, others: { a: number; size: number }[], threshold: number): number | null {
  let best: number | null = null;
  for (const mine of lines(start, size)) {
    for (const o of others) {
      for (const t of lines(o.a, o.size)) {
        const d = t - mine;
        if (Math.abs(d) <= threshold && (best === null || Math.abs(d) < Math.abs(best))) best = d;
      }
    }
  }
  return best;
}

/**
 * 把 box 吸附到其它盒子的 左/中/右、上/中/下；某轴没命中就按 grid 取整（grid<=0 不取整）。
 * guides：吸附后 box 与其它盒子重合的线，竖线 / 横线各按位置去重，跨度覆盖所有相关盒子。
 */
export function alignSnap(box: Box, others: Box[], threshold: number, grid: number): SnapResult {
  const dx = bestDelta(box.x, box.w, others.map((o) => ({ a: o.x, size: o.w })), threshold);
  const dy = bestDelta(box.y, box.h, others.map((o) => ({ a: o.y, size: o.h })), threshold);
  const round = (v: number) => (grid > 0 ? Math.round(v / grid) * grid : v);
  const x = dx === null ? round(box.x) : box.x + dx;
  const y = dy === null ? round(box.y) : box.y + dy;
  const fin = { x, y, w: box.w, h: box.h };
  const guides: Guides = { v: [], h: [] };
  if (dx !== null) {
    for (const lx of lines(fin.x, fin.w)) {
      const hit = others.filter((o) => lines(o.x, o.w).some((t) => Math.abs(t - lx) < EPS));
      if (!hit.length || guides.v.some((g) => Math.abs(g.x - lx) < EPS)) continue;
      guides.v.push({ x: lx, y0: Math.min(fin.y, ...hit.map((o) => o.y)), y1: Math.max(fin.y + fin.h, ...hit.map((o) => o.y + o.h)) });
    }
  }
  if (dy !== null) {
    for (const ly of lines(fin.y, fin.h)) {
      const hit = others.filter((o) => lines(o.y, o.h).some((t) => Math.abs(t - ly) < EPS));
      if (!hit.length || guides.h.some((g) => Math.abs(g.y - ly) < EPS)) continue;
      guides.h.push({ y: ly, x0: Math.min(fin.x, ...hit.map((o) => o.x)), x1: Math.max(fin.x + fin.w, ...hit.map((o) => o.x + o.w)) });
    }
  }
  return { x, y, guides };
}

/** 分行：按中心 y 排，和行首的中心差 < 较矮者一半高算同一行；返回每行的下标 */
export function groupRows(boxes: { y: number; h: number }[]): number[][] {
  const cy = (i: number) => boxes[i].y + boxes[i].h / 2;
  const rows: number[][] = [];
  for (const i of boxes.map((_, i) => i).sort((a, b) => cy(a) - cy(b))) {
    const last = rows[rows.length - 1];
    const ref = last?.[0];
    if (last && Math.abs(cy(i) - cy(ref)) < Math.min(boxes[i].h, boxes[ref].h) / 2) last.push(i);
    else rows.push([i]);
  }
  return rows;
}

/**
 * 给一批新页面排行：y 接近的（中心差 < 较矮者一半高）算一行；同一行顶边取该行最小 y 并按 grid 取整，
 * 行内按 x 排序、水平间距至少 gap（不够就往右推）。返回与输入同序的位置。
 */
export function alignRows(boxes: Box[], grid: number, gap: number): { x: number; y: number }[] {
  const round = (v: number) => (grid > 0 ? Math.round(v / grid) * grid : v);
  const rows = groupRows(boxes);
  const out = boxes.map((b) => ({ x: round(b.x), y: round(b.y) }));
  for (const row of rows) {
    const top = round(Math.min(...row.map((i) => boxes[i].y)));
    let edge = -Infinity;
    for (const i of [...row].sort((a, b) => boxes[a].x - boxes[b].x)) {
      const x = Math.max(round(boxes[i].x), edge === -Infinity ? -Infinity : edge + gap);
      out[i] = { x: round(x) < x ? round(x) + grid : round(x), y: top };
      edge = out[i].x + boxes[i].w;
    }
  }
  return out;
}

export interface FlowCard { id: string; x: number; y: number; w: number; h: number }
/**
 * 去重叠：卡变高后，x 区间重叠的卡从上往下检查，某卡顶边 < 上方卡底边 + gap 就把它下移到刚好够（按 grid 向上取整），
 * 它下方同列的卡因为也按新位置检查，会跟着整体下移。不左右挪，没重叠的卡不动。返回有变化的卡的新 y。
 */
export function resolveOverlaps(cards: FlowCard[], gap = 24, grid = GRID): Record<string, number> {
  const sorted = [...cards].sort((a, b) => a.y - b.y || a.x - b.x);
  const placed: FlowCard[] = [];
  const moved: Record<string, number> = {};
  for (const c of sorted) {
    let need = -Infinity;
    for (const o of placed) {
      if (o.x < c.x + c.w && c.x < o.x + o.w) need = Math.max(need, o.y + o.h + gap);
    }
    let y = c.y;
    if (y < need) { y = grid > 0 ? Math.ceil(need / grid) * grid : need; moved[c.id] = y; }
    placed.push({ ...c, y });
  }
  return moved;
}
