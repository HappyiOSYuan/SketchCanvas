import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import { inpaint, readingOrder, splitSheet } from '../src/renderer/src/lib/splitSheet';
import type { SheetImage } from '../src/renderer/src/lib/splitSheet';

const SEED = 20261222;
type Rgb = [number, number, number];
const WHITE: Rgb = [255, 255, 255], BLACK: Rgb = [0, 0, 0], BLUE: Rgb = [0, 102, 204], ORANGE: Rgb = [237, 125, 49], GRAY: Rgb = [194, 194, 194];

function canvas(width: number, height: number, bg: Rgb = WHITE) {
  const data = new Uint8ClampedArray(width * height * 4);
  const words = new Uint32Array(data.buffer); // 整个像素一次写（小端：ABGR）
  const pack = ([r, g, b]: Rgb) => ((255 << 24) | (b << 16) | (g << 8) | r) >>> 0;
  words.fill(pack(bg));
  const img: SheetImage = { width, height, data };
  const fill = (x: number, y: number, w: number, h: number, c: Rgb) => {
    const x0 = Math.max(0, x), x1 = Math.min(width, x + w);
    if (x1 > x0) for (let j = Math.max(0, y), v = pack(c); j < Math.min(height, y + h); j++) words.fill(v, j * width + x0, j * width + x1);
  };
  return { img, fill };
}

const color = fc.constantFrom<Rgb>(WHITE, BLACK, BLUE, ORANGE, GRAY, [60, 60, 60], [220, 235, 250]);
const rect = fc.record({ x: fc.integer({ min: -20, max: 300 }), y: fc.integer({ min: -20, max: 300 }), w: fc.integer({ min: 1, max: 260 }), h: fc.integer({ min: 1, max: 260 }) });
const shape = fc.oneof(
  { weight: 3, arbitrary: fc.record({ t: fc.constant('frame' as const), r: rect, c: color }) },
  { weight: 2, arbitrary: fc.record({ t: fc.constant('block' as const), r: rect, c: color }) },
  { weight: 3, arbitrary: fc.record({ t: fc.constant('line' as const), r: rect, c: color, th: fc.integer({ min: 1, max: 4 }), on: fc.integer({ min: 1, max: 40 }), off: fc.integer({ min: 0, max: 12 }) }) },
);
const sheet = fc.record({
  w: fc.integer({ min: 1, max: 360 }), h: fc.integer({ min: 1, max: 360 }), bg: fc.constantFrom<Rgb>(WHITE, WHITE, WHITE, [30, 30, 30], BLUE),
  shapes: fc.array(shape, { maxLength: 9 }),
}, { noNullPrototype: true }).map(({ w, h, bg, shapes }) => {
  const { img, fill } = canvas(w, h, bg);
  for (const s of shapes) {
    const { x, y } = s.r;
    if (s.t === 'block') fill(x, y, s.r.w, s.r.h, s.c);
    else if (s.t === 'frame') { fill(x, y, s.r.w, 2, s.c); fill(x, y + s.r.h - 2, s.r.w, 2, s.c); fill(x, y, 2, s.r.h, s.c); fill(x + s.r.w - 2, y, 2, s.r.h, s.c); }
    else { // 斜线 / 虚线：起点 (x,y)，终点偏移 (w - 130, h - 130)
      const dx = s.r.w - 130, dy = s.r.h - 130, n = Math.max(Math.abs(dx), Math.abs(dy), 1);
      for (let k = 0; k <= n; k++) if (k % (s.on + s.off) < s.on) fill(x + Math.round((dx * k) / n), y + Math.round((dy * k) / n), s.th, s.th, s.c);
    }
  }
  return img;
});

describe('splitSheet：任意图', () => {
  it('不抛异常；框在图内、面积为正；说明挂到某个页面或 null', () => {
    fc.assert(fc.property(sheet, (img) => {
      const { boxes } = splitSheet(img);
      for (const b of boxes) {
        expect(b.x >= 0 && b.y >= 0 && b.w > 0 && b.h > 0 && b.x + b.w <= img.width && b.y + b.h <= img.height).toBe(true);
        if (b.kind === 'page') expect(b.attachTo).toBeUndefined();
        else if (b.attachTo !== null) expect(boxes[b.attachTo!]?.kind).toBe('page');
        else expect(boxes.some((o) => o.kind === 'page')).toBe(false);
      }
    }), { seed: SEED, numRuns: 120 });
  });

  it('readingOrder 是下标的排列', () => {
    const box = fc.record({ x: fc.integer({ min: 0, max: 2000 }), y: fc.integer({ min: 0, max: 2000 }), w: fc.integer({ min: 1, max: 600 }), h: fc.integer({ min: 1, max: 600 }) });
    fc.assert(fc.property(fc.array(box, { maxLength: 30 }), (boxes) => {
      expect([...readingOrder(boxes)].sort((a, b) => a - b)).toEqual(boxes.map((_, i) => i));
    }), { seed: SEED, numRuns: 300 });
  });

  it('inpaint：不改原图和遮罩，遮罩外的像素逐字节不变', () => {
    fc.assert(fc.property(sheet, fc.array(rect, { maxLength: 6 }), (img, holes) => {
      const mask = new Uint8Array(img.width * img.height);
      for (const r of holes) {
        for (let y = Math.max(0, r.y); y < Math.min(img.height, r.y + r.h); y++) mask.fill(1, y * img.width + Math.max(0, r.x), y * img.width + Math.max(0, Math.min(img.width, r.x + r.w)));
      }
      const before = img.data.slice(), maskBefore = mask.slice();
      const out = inpaint(img, mask);
      expect(Buffer.from(img.data).equals(Buffer.from(before))).toBe(true);
      expect(Buffer.from(mask).equals(Buffer.from(maskBefore))).toBe(true);
      let changed = 0;
      for (let i = 0; i < out.length; i++) if (!mask[i >> 2] && out[i] !== before[i]) changed++;
      expect(changed).toBe(0);
    }), { seed: SEED, numRuns: 120 });
  });
});

/** 上下两页（黑框 + 顶栏），一条点划线从上页穿过缝走到下页 */
describe('连线擦除（修过的 bug）', () => {
  it('点划线：空隙随图放大也整条擦掉；页面边框和顶栏不擦', () => {
    // 虚线空隙按图的长边放大；画布做成窄长条，长边够长而像素不多
    const arb = fc.record({
      H: fc.integer({ min: 1000, max: 4200 }), slack: fc.integer({ min: 0, max: 3 }), deg: fc.integer({ min: 12, max: 17 }),
      on: fc.integer({ min: 24, max: 36 }), ink: fc.constantFrom<Rgb>(ORANGE, BLUE), bar: fc.constantFrom<Rgb>(ORANGE, BLUE),
    }, { noNullPrototype: true });
    fc.assert(fc.property(arb, ({ H, slack, deg, on, ink, bar }) => {
      const W = 240, left = 20;
      const { img, fill } = canvas(W, H);
      for (const y of [20, 380]) {
        fill(left, y, 200, 300, BLACK); fill(left + 2, y + 2, 196, 296, WHITE); fill(left + 2, y + 2, 196, 30, bar);
      }
      const gap = Math.max(8, Math.round(H / 250) - slack);
      const rad = (deg * Math.PI) / 180, period = on + gap + 4 + gap;
      const dots: [number, number][] = [];
      for (let t = 0; t < 460; t++) {
        const m = t % period;
        if (m < on || (m >= on + gap && m < on + gap + 4)) {
          const y = 200 + Math.round(t * Math.cos(rad)), x = left + 150 - Math.round(t * Math.sin(rad));
          fill(x, y, 4, 4, ink);
          // 和顶栏同色时：压上顶栏起分不出哪是线哪是栏，线也不隔着彩色块往下接，只要求顶栏之前的部分
          if (ink !== bar || y + 1 < 380) dots.push([x + 1, y + 1]);
        }
      }
      const { connectors } = splitSheet(img);
      expect(dots.filter(([x, y]) => !connectors![y * W + x])).toEqual([]);
      for (const y of [20, 380]) {
        expect(connectors![(y + 10) * W + left + 20]).toBeFalsy(); // 顶栏
        expect(connectors![(y + 150) * W + left]).toBeFalsy(); // 边框
      }
    }), { seed: SEED, numRuns: 100 });
  });

  /** 两页沿连线方向排开（dir：右 / 左 / 下 / 上）；(u, v) 的 u 朝箭头前进方向 */
  function twoPages(dir: number) {
    const vertical = dir >= 2, back = dir % 2 === 1;
    const { img, fill } = canvas(vertical ? 340 : 560, vertical ? 560 : 340);
    for (const u of [20, 320]) {
      const [x, y, w, h] = vertical ? [20, u, 300, 200] : [u, 20, 200, 300];
      fill(x, y, w, h, BLACK); fill(x + 2, y + 2, w - 4, h - 4, WHITE);
      // 上下排时不画顶栏：朝上的线会穿过下页顶栏，线不隔着彩色块往下接
      if (!vertical) fill(x + 2, y + 2, w - 4, 30, BLUE);
    }
    const marked: number[] = [];
    const put = (u: number, v: number, du: number, dv: number, c: Rgb) => {
      const along = back ? 540 - u - du : u; // 540 = 两页首尾之和，镜像后页面位置不变
      const [x, y, w, h] = vertical ? [v, along, dv, du] : [along, v, du, dv];
      fill(x, y, w, h, c);
      for (let j = y; j < y + h; j++) for (let i = x; i < x + w; i++) marked.push(j * img.width + i);
    };
    return { img, put, marked };
  }

  it('实心三角箭头（头长 8–30px、四个方向、实线或虚线杆）：杆、头、尖一起擦掉', () => {
    const arb = fc.record({ dir: fc.integer({ min: 0, max: 3 }), dash: fc.integer({ min: 4, max: 16 }), gap: fc.integer({ min: 0, max: 8 }), len: fc.integer({ min: 8, max: 30 }), v: fc.integer({ min: 80, max: 280 }), ink: fc.constantFrom<Rgb>(ORANGE, BLUE) }, { noNullPrototype: true });
    fc.assert(fc.property(arb, ({ dir, dash, gap, len, v, ink }) => {
      const { img, put, marked } = twoPages(dir);
      const tip = 312;
      for (let u = 130; u < tip - len; u += dash + gap) put(u, v, Math.min(dash, tip - len - u), 2, ink);
      for (let k = 0; k < len; k++) { const half = Math.ceil((len - k) / 2); put(tip - len + k, v + 1 - half, 1, half * 2, ink); }
      const { connectors } = splitSheet(img);
      expect(marked.filter((p) => !connectors![p])).toEqual([]);
    }), { seed: SEED, numRuns: 150 });
  });

  // 已知反例（改造前就有）：短边 < 16px 的圆角块、圆点接在线端时会被当成箭头头部擦掉一部分（小的大半）
  it('连线末端的实心矩形、圆角按钮、圆形图标不被擦（线贴边 2px 内的外扩除外）', () => {
    const size = fc.integer({ min: 8, max: 40 });
    const icon = fc.oneof(
      fc.record({ kind: fc.constant('rect' as const), w: size, h: size }),
      fc.record({ kind: fc.constant('round' as const), w: fc.integer({ min: 16, max: 40 }), h: fc.integer({ min: 16, max: 40 }), r: fc.integer({ min: 2, max: 20 }) }),
      fc.integer({ min: 16, max: 40 }).map((d) => ({ kind: 'circle' as const, w: d, h: d })),
    ).filter((i) => i.w * i.h >= 60 && i.w * i.h <= 1600);
    const arb = fc.record({ icon, dir: fc.integer({ min: 0, max: 3 }), at: fc.double({ min: 0, max: 1, noNaN: true }), dash: fc.integer({ min: 4, max: 14 }), gap: fc.integer({ min: 0, max: 8 }), ink: fc.constantFrom<Rgb>(ORANGE, BLUE) }, { noNullPrototype: true });
    fc.assert(fc.property(arb, ({ icon, dir, at, dash, gap, ink }) => {
      const { img, put } = twoPages(dir);
      // u 方向长 du、v 方向宽 dv
      const [du, dv] = dir >= 2 ? [icon.h, icon.w] : [icon.w, icon.h];
      const u0 = 360, v0 = 160, v = v0 + Math.round(at * (dv - 2));
      const radius = 'r' in icon ? Math.min(icon.r, du >> 1, dv >> 1) : 0;
      const inside = (i: number, j: number) => {
        if (icon.kind === 'circle') return (i + 0.5 - du / 2) ** 2 + (j + 0.5 - dv / 2) ** 2 <= (du / 2) ** 2;
        const dx = Math.max(radius - i - 0.5, i + 0.5 - (du - radius), 0), dy = Math.max(radius - j - 0.5, j + 0.5 - (dv - radius), 0);
        return dx * dx + dy * dy <= radius * radius;
      };
      const body: { p: number; nearLine: boolean }[] = [];
      for (let i = 0; i < du; i++) {
        for (let j = 0; j < dv; j++) {
          if (!inside(i, j)) continue;
          const along = dir % 2 ? 539 - u0 - i : u0 + i;
          body.push({ p: dir >= 2 ? along * img.width + v0 + j : (v0 + j) * img.width + along, nearLine: i <= 2 && v0 + j >= v - 2 && v0 + j <= v + 3 });
          put(u0 + i, v0 + j, 1, 1, ink);
        }
      }
      for (let u = 130; u < u0; u += dash + gap) put(u, v, Math.min(dash, u0 - u), 2, ink);
      const { connectors } = splitSheet(img);
      const set = new Set(body.map((b) => b.p));
      const run = (p: number, step: number) => { let n = 1; for (let k = step; set.has(p + k); k += step) n++; for (let k = step; set.has(p - k); k += step) n++; return n; };
      // 实心部分 = 横竖都连续超过细线宽度的像素；圆弧的细边会随连线外扩掉几个，圆角 / 圆形放宽到 10%
      const core = body.filter((b) => run(b.p, 1) > 6 && run(b.p, img.width) > 6);
      const erased = core.filter((b) => connectors![b.p] && !b.nearLine).length;
      expect(erased).toBeLessThanOrEqual(core.length * (icon.kind === 'rect' ? 0 : 0.1));
    }), { seed: SEED, numRuns: 200 });
  });
});

describe('黑细框页面不当成表格网格（修过的 bug）', () => {
  it('同尺寸页框（1–5 行 × 1–5 列，偶尔一边 13–15 页）：切出 行×列 块，每块和原框差 ≤ 2px', () => {
    const style = {
      gx: fc.integer({ min: 24, max: 50 }), gy: fc.integer({ min: 24, max: 50 }), t: fc.integer({ min: 1, max: 3 }), lines: fc.integer({ min: 0, max: 6 }),
      border: fc.constantFrom<Rgb>(BLACK, BLACK, GRAY, [120, 120, 120]),
    };
    const few = fc.integer({ min: 1, max: 5 });
    const normal = fc.record({ rows: few, cols: few, pw: fc.integer({ min: 120, max: 180 }), ph: fc.integer({ min: 120, max: 200 }), ...style }, { noNullPrototype: true });
    // 一个方向排很多页：只有另一个方向的格数能说明它不是表格
    const long = fc.record({ n: fc.integer({ min: 13, max: 15 }), m: fc.integer({ min: 2, max: 3 }), tall: fc.boolean(), side: fc.integer({ min: 70, max: 80 }), ...style }, { noNullPrototype: true })
      // 页距和页面差不多大时，那个方向的线也是等间距的
      .map(({ n, m, tall, side, ...rest }) => ({ rows: tall ? n : m, cols: tall ? m : n, pw: side, ph: side, ...rest, gx: side - 1, gy: side - 1, lines: Math.min(rest.lines, 2) }));
    const arb = fc.oneof({ weight: 8, arbitrary: normal }, { weight: 1, arbitrary: long });
    fc.assert(fc.property(arb, ({ rows, cols, pw, ph, gx, gy, t, lines, border }) => {
      const m = 12;
      const { img, fill } = canvas(2 * m + cols * pw + (cols - 1) * gx, 2 * m + rows * ph + (rows - 1) * gy);
      const want: number[][] = [];
      for (let r = 0; r < rows; r++) {
        for (let c = 0; c < cols; c++) {
          const x = m + c * (pw + gx), y = m + r * (ph + gy);
          want.push([x, y, pw, ph]);
          fill(x, y, pw, t, border); fill(x, y + ph - t, pw, t, border); fill(x, y, t, ph, border); fill(x + pw - t, y, t, ph, border);
          for (let n = 0; n < lines; n++) fill(x + 12, y + 16 + n * 16, pw - 30 - ((n * 17 + c * 11) % 50), 6, BLACK);
        }
      }
      const got = splitSheet(img).boxes.map((b) => [b.x, b.y, b.w, b.h]);
      expect(got).toHaveLength(rows * cols);
      expect(got.flatMap((b, i) => b.map((v, k) => Math.abs(v - want[i][k]))).filter((d) => d > 2)).toEqual([]);
    }), { seed: SEED, numRuns: 120 });
  });
});
