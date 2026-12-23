export type Side = 'left' | 'right' | 'top' | 'bottom';
export interface Pt { x: number; y: number }

/** 与 Vue Flow 的 bezier 控制点规则一致，用来在曲线上取标签位置。 */
export function ctrl(side: Side, x: number, y: number, dist: number): Pt {
  const off = dist >= 0 ? 0.5 * dist : 0.25 * 25 * Math.sqrt(-dist);
  if (side === 'left') return { x: x - off, y };
  if (side === 'right') return { x: x + off, y };
  if (side === 'top') return { x, y: y - off };
  return { x, y: y + off };
}

export interface Curve { p0: Pt; c1: Pt; c2: Pt; p3: Pt }

/**
 * bend：曲线中点沿两端点连线法向（朝 (dy, -dx) 方向为正）的偏移，单位画布像素；
 * 两个控制点各平移 bend / 0.75，三次贝塞尔的中点恰好平移 bend。端点不动。
 */
export function curve(s: Pt, sSide: Side, t: Pt, tSide: Side, bend = 0): Curve {
  const sd = sSide === 'right' ? t.x - s.x : sSide === 'left' ? s.x - t.x : 0;
  const td = tSide === 'left' ? t.x - s.x : tSide === 'right' ? s.x - t.x : 0;
  const c1 = ctrl(sSide, s.x, s.y, sd);
  const c2 = ctrl(tSide, t.x, t.y, td);
  if (bend) {
    const dx = t.x - s.x;
    const dy = t.y - s.y;
    const len = Math.hypot(dx, dy) || 1;
    const k = bend / 0.75;
    const ox = (dy / len) * k;
    const oy = (-dx / len) * k;
    return { p0: s, c1: { x: c1.x + ox, y: c1.y + oy }, c2: { x: c2.x + ox, y: c2.y + oy }, p3: t };
  }
  return { p0: s, c1, c2, p3: t };
}

export function pointAt(c: Curve, t: number): Pt {
  const u = 1 - t;
  return {
    x: u ** 3 * c.p0.x + 3 * u * u * t * c.c1.x + 3 * u * t * t * c.c2.x + t ** 3 * c.p3.x,
    y: u ** 3 * c.p0.y + 3 * u * u * t * c.c1.y + 3 * u * t * t * c.c2.y + t ** 3 * c.p3.y,
  };
}

export const pathOf = (c: Curve) => `M${c.p0.x},${c.p0.y} C${c.c1.x},${c.c1.y} ${c.c2.x},${c.c2.y} ${c.p3.x},${c.p3.y}`;

/** 标签估宽：中文约 11px / 字，其余约 6.3px / 字，再加左右内边距与边框。 */
export function labelWidth(text: string): number {
  let w = 16;
  for (const ch of text) w += ch.charCodeAt(0) > 255 ? 11 : 6.3;
  return Math.min(w, 320);
}
export const LABEL_H = 20;

export interface RectLike { x: number; y: number; w: number; h: number }
export const rectsOverlap = (a: RectLike, b: RectLike, gap = 0): boolean =>
  a.x < b.x + b.w + gap && b.x < a.x + a.w + gap && a.y < b.y + b.h + gap && b.y < a.y + a.h + gap;

/** 曲线在 t 处的单位法线，朝上（y 为负）；线完全竖直时朝左。 */
export function normalAt(c: Curve, t: number): Pt {
  const u = 1 - t;
  const dx = 3 * u * u * (c.c1.x - c.p0.x) + 6 * u * t * (c.c2.x - c.c1.x) + 3 * t * t * (c.p3.x - c.c2.x);
  const dy = 3 * u * u * (c.c1.y - c.p0.y) + 6 * u * t * (c.c2.y - c.c1.y) + 3 * t * t * (c.p3.y - c.c2.y);
  const len = Math.hypot(dx, dy) || 1;
  let n = { x: dy / len, y: -dx / len };
  if (n.y > 0 || (n.y === 0 && n.x > 0)) n = { x: -n.x, y: -n.y };
  return n;
}

/**
 * 标签压住障碍（页面卡）时，沿法线往上挪，最多 2 次、每次一个标签高度。
 * 返回挪后的矩形与偏移；挪完仍相交则 ok = false（调用方改显示小圆点）。
 */
export function nudgeLabel(rect: RectLike, normal: Pt, obstacles: RectLike[], gap = 3): { rect: RectLike; off: Pt; ok: boolean } {
  let off = { x: 0, y: 0 };
  let r = rect;
  for (let i = 0; i <= 2; i++) {
    if (!obstacles.some((o) => rectsOverlap(r, o, gap))) return { rect: r, off, ok: true };
    if (i === 2) break;
    off = { x: off.x + normal.x * LABEL_H, y: off.y + normal.y * LABEL_H };
    r = { ...rect, x: rect.x + off.x, y: rect.y + off.y };
  }
  return { rect, off: { x: 0, y: 0 }, ok: false };
}
