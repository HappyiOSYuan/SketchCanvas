/**
 * 拼图自动切框（纯函数，不依赖 DOM）：背景色 → 墨迹 → 递归 XY 切缝 → 外接框 → 页面 / 说明分类 → 说明挂页。
 * 缝 = 墨迹占比 ≤ 1% 的连续行 / 列；箭头、虚线斜穿缝只占零星几个像素，靠这个容忍不被连住（不用连通域）。
 */
export interface SheetImage { width: number; height: number; data: Uint8ClampedArray }
export type BoxKind = 'page' | 'note';
export interface SheetBox { x: number; y: number; w: number; h: number; kind: BoxKind; attachTo?: number | null }
/** connectors：W×H，1 = 框与框之间的连线（箭头、虚线）像素，裁图时涂成 bg；bg = 底色 RGB */
export interface SplitResult { boxes: SheetBox[]; connectors?: Uint8Array; bg?: [number, number, number] }

const INK_DIFF = 60;
const SEAM_RATIO = 0.01;
/** 找缝时带颜色的墨迹只算 0.15 个像素：陡斜的蓝箭头一列能占十来个像素，按 1% 会把相邻两列连住；整块彩色的页面仍然远超 1%。 */
/** 非彩色墨迹里连续这么长的竖 / 横线算「框线」：有框线穿过的行 / 列在框内，不是框与框之间的缝（框内的行距、空白列不会被切开） */
const WALL_RUN = 30;
const SAT_WEIGHT = 0.15;
const MAX_DEPTH = 4;
const MIN_AREA_RATIO = 0.005;
const MIN_SIDE = 60;

interface Rect { x0: number; y0: number; x1: number; y1: number } // 右 / 下开区间

/** 彩色墨迹横、纵两个方向的连续长度都 > 这个值才算「整块」（顶栏、按钮底色）；否则是细线（箭头杆、虚线、细字） */
const STROKE = 6;
/** 虚线一段段之间的空隙：同色细线隔着这么远也算同一条线（实测点划线的空隙有 7px） */
const DASH_GAP = 10;
/** 连线外扩：吃掉抗锯齿的淡边（不碰灰黑墨迹）；擦掉的地方会按周围补色，多扩一点不伤内容 */
const EDGE = 2;
/** 外扩之后再顺着「带色调的淡像素」（抗锯齿残影）长这么多圈；纯灰（浅灰底色）和深色墨迹不碰 */
const GROW = 4;
/** 隔着内容跳虚线空隙时，下一段和线芯允许的色差 */
const DASH_SAME = 30;
/** 长斜直线：至少这么长（像素，且 ≥ 图长边的 1%）、和横竖轴夹角 ≥ 10°、垂直方向散布（标准差）≤ 2.5 → 也当连线（从页面边上画起、不经过缝的箭头） */
const DIAG_MIN = 40;
/** 连线出发点要够「浓」（max−min），淡的抗锯齿边不当出发点 */
const CORE_CHROMA = 60;
/** 沿线走时和出发点颜色允许的色差 */
const LINE_DIFF = 70;
/** 同一段彩色里允许的色差（RGB 绝对差之和） */
const SAME_COLOR = 40;
/** 补色时沿一个方向最多找这么远的未擦像素 */
const FILL_REACH = 24;
/** 箭头头部：贴着连线、不超过这个面积、且不像实心矩形（填充率 ≤ 0.75）的整块彩色 */
const HEAD_MAX = 1600;
/** 贴着连线的小实心块（箭头尖两翼交汇处）不超过这个面积就不按「实心矩形」排除 */
const TIP_MAX = 60;
/** 三角形收到尖端时的横断面宽度上限 */
const POINT_MAX = 3;
/** 箭头头部的平均色和连线颜色允许的色差 */
const HEAD_DIFF = 50;

/** 非零元素的下标（升序）。大片为零的地方一次跳 4 个，后面只遍历这些候选像素 */
function nonZero(a: Uint8Array): Int32Array {
  const out = new Int32Array(a.length);
  const words = a.byteOffset % 4 === 0 ? new Uint32Array(a.buffer, a.byteOffset, a.length >>> 2) : null;
  let n = 0;
  for (let p = 0; p < a.length;) {
    if (words && (p & 3) === 0 && words[p >>> 2] === 0) { p += 4; continue; }
    if (a[p]) out[n++] = p;
    p++;
  }
  return out.subarray(0, n);
}

/** 逐像素分类（结果只取决于 RGBA）：一段连续同色的像素（大片底色）只算一次，0 不用写 */
function classify({ width, height, data }: SheetImage, of: (r: number, g: number, b: number, a: number) => number): Uint8Array {
  const N = width * height;
  const aligned = data.byteOffset % 4 === 0 ? data : data.slice();
  const pixels = new Uint32Array(aligned.buffer, aligned.byteOffset, N);
  const out = new Uint8Array(N);
  for (let p = 0; p < N;) {
    const c = pixels[p];
    let e = p + 1;
    while (e < N && pixels[e] === c) e++;
    const v = of(data[p * 4], data[p * 4 + 1], data[p * 4 + 2], data[p * 4 + 3]);
    if (v) for (let k = p; k < e; k++) out[k] = v;
    p = e;
  }
  return out;
}

function backgroundOf(img: SheetImage): [number, number, number] {
  const { width: W, height: H, data } = img;
  const bins = new Map<number, { n: number; r: number; g: number; b: number }>();
  const add = (x: number, y: number) => {
    const i = (y * W + x) * 4;
    const r = data[i], g = data[i + 1], b = data[i + 2];
    const k = ((r >> 4) << 8) | ((g >> 4) << 4) | (b >> 4);
    const e = bins.get(k);
    if (e) { e.n++; e.r += r; e.g += g; e.b += b; } else bins.set(k, { n: 1, r, g, b });
  };
  for (let x = 0; x < W; x++) { add(x, 0); add(x, H - 1); }
  for (let y = 1; y < H - 1; y++) { add(0, y); add(W - 1, y); }
  let best: { n: number; r: number; g: number; b: number } | null = null;
  for (const e of bins.values()) if (!best || e.n > best.n) best = e;
  return best ? [best.r / best.n, best.g / best.n, best.b / best.n] : [255, 255, 255];
}

/** 带颜色（非灰）：箭头、橙色虚线是这类颜色；抗锯齿的浅蓝边也算，所以饱和度门槛比分类时低。 */
const isColored = (r: number, g: number, b: number) => {
  const mx = Math.max(r, g, b);
  return mx >= 80 && (mx - Math.min(r, g, b)) / mx > 0.15;
};

/**
 * ink：真实墨迹（1 灰黑、2 彩色；表格网格线已去掉）；solid：找缝、框边界用的墨迹 = ink + 网格里的「空洞」（页面）。
 * 墙（wallV / wallH）按 solid 算。
 */
interface Mask { ink: Uint8Array; solid: Uint8Array; wallV: Uint8Array; wallH: Uint8Array; /** 缝至少多宽；表格网格图按行距定（页面之间常只隔一格） */ seamMin?: number }

/** 中性灰（表格网格线：低分辨率是浅灰，高倍渲染的细线是深灰，深浅不限） */
const isGridGray = (r: number, g: number, b: number) => Math.max(r, g, b) - Math.min(r, g, b) <= 10 && Math.max(r, g, b) <= 235;
/** 网格线：中性灰、沿线方向连续 ≥ GRID_RUN、垂直方向粗 ≤ 2；还要整体等间距（见 tableGrid） */
const GRID_RUN = 10;
/**
 * 真表格整张图上下、左右都有几十个格。只看「等间距」时，2–3 行 / 列的同尺寸黑框页也满足（那时「行距」其实是页高），
 * 所以还要求 图高 / 行距、图宽 / 列距 都不小于这个数。
 */
const GRID_MIN_CELLS = 12;

/**
 * 表格导出的图（WPS / Excel 转 PDF）：空白处铺满 1px 浅灰网格线，页面是盖住网格的白底单元格、没有边框。
 * 找出网格线像素；网格线够多时，每一列上下两条横网格线隔得远（> 3 倍行距）的那一段就是页面，标成实心。
 * 返回 null = 不是这种图。
 */
export function tableGrid(img: SheetImage): { grid: Uint8Array; fill: Uint8Array; pitch: number } | null {
  const { width: W, height: H } = img;
  const N = W * H;
  const gray = classify(img, (r, g, b) => (isGridGray(r, g, b) ? 1 : 0));
  const hr = new Uint16Array(N);
  const vr = new Uint16Array(N);
  for (let y = 0; y < H; y++) for (let x = 0; x < W;) {
    if (!gray[y * W + x]) { x++; continue; }
    let e = x; while (e < W && gray[y * W + e]) e++;
    hr.fill(Math.min(e - x, 65535), y * W + x, y * W + e); x = e;
  }
  for (let x = 0; x < W; x++) for (let y = 0; y < H;) {
    if (!gray[y * W + x]) { y++; continue; }
    let e = y; while (e < H && gray[e * W + x]) e++;
    for (let k = y; k < e; k++) vr[k * W + x] = Math.min(e - y, 65535); y = e;
  }
  const grid = new Uint8Array(N);
  let n = 0;
  for (let p = 0; p < N; p++) {
    if (!gray[p]) continue;
    if ((hr[p] >= GRID_RUN && vr[p] <= 2) || (vr[p] >= GRID_RUN && hr[p] <= 2)) { grid[p] = 1; n++; }
  }
  // 行距 / 列距：抽样若干列（行），相邻两条横（竖）网格线的间距取中位数
  const pitchOf = (along: 'col' | 'row'): { pitch: number; count: number; regular: boolean } => {
    const gaps: number[] = [];
    const lines = along === 'col' ? W : H;
    const len = along === 'col' ? H : W;
    for (let a = 0; a < lines; a += Math.max(1, Math.floor(lines / 200))) {
      let last = -1;
      for (let k = 0; k < len; k++) {
        const p = along === 'col' ? k * W + a : a * W + k;
        if (!grid[p] || (along === 'col' ? hr[p] : vr[p]) < GRID_RUN) continue;
        if (last >= 0 && k - last > 2) gaps.push(k - last);
        last = k;
      }
    }
    if (!gaps.length) return { pitch: 0, count: 0, regular: false };
    gaps.sort((x, y) => x - y);
    const pitch = gaps[Math.floor(gaps.length / 2)];
    // 等间距：大多数间距等于中位数（±1）才是表格网格；截图里的页面边框、分隔线间距不齐
    return { pitch, count: gaps.length, regular: gaps.filter((d) => Math.abs(d - pitch) <= 1).length >= gaps.length * 0.6 };
  };
  const py = pitchOf('col');
  const px = pitchOf('row');
  if (n < N * 0.003 || py.count < 200 || !py.regular || px.count < 50 || !px.regular) return null;
  const pitch = py.pitch;
  if (H / pitch < GRID_MIN_CELLS || W / px.pitch < GRID_MIN_CELLS) return null;
  // 页面 = 上下两条横网格线隔得远（> 3 倍行距）且左右两条竖网格线也隔得远（> 3 倍列距）的空洞
  const farY = Math.max(12, py.pitch * 3);
  const farX = Math.max(12, px.pitch * 3);
  const fillV = new Uint8Array(N);
  for (let x = 0; x < W; x++) {
    let last = -1;
    for (let y = 0; y < H; y++) {
      const p = y * W + x;
      if (!grid[p] || hr[p] < GRID_RUN) continue;
      if (last >= 0 && y - last > farY) for (let k = last + 1; k < y; k++) fillV[k * W + x] = 1;
      last = y;
    }
  }
  const fill = new Uint8Array(N);
  for (let y = 0; y < H; y++) {
    let last = -1;
    for (let x = 0; x < W; x++) {
      const p = y * W + x;
      if (!grid[p] || vr[p] < GRID_RUN) continue;
      if (last >= 0 && x - last > farX) for (let k = last + 1; k < x; k++) if (fillV[y * W + k]) fill[y * W + k] = 1;
      last = x;
    }
  }
  return { grid, fill, pitch };
}


function inkMask(img: SheetImage, [br, bg, bb]: [number, number, number]): Mask {
  const { width: W, height: H } = img;
  const ink = classify(img, (r, g, b, a) => {
    if (a < 32 || Math.abs(r - br) + Math.abs(g - bg) + Math.abs(b - bb) <= INK_DIFF) return 0;
    return isColored(r, g, b) ? 2 : 1;
  });
  const g = tableGrid(img);
  let solid = ink;
  if (g) {
    for (let p = 0; p < W * H; p++) if (g.grid[p]) ink[p] = 0;
    solid = new Uint8Array(ink);
    for (let p = 0; p < W * H; p++) if (g.fill[p] && !solid[p]) solid[p] = 1;
  }
  const wallV = new Uint8Array(W * H);
  const wallH = new Uint8Array(W * H);
  for (let y = 0; y < H; y++) {
    for (let x = 0; x < W;) {
      if (solid[y * W + x] !== 1) { x++; continue; }
      let e = x;
      while (e < W && solid[y * W + e] === 1) e++;
      if (e - x >= WALL_RUN) wallH.fill(1, y * W + x, y * W + e);
      x = e;
    }
  }
  for (let x = 0; x < W; x++) {
    for (let y = 0; y < H;) {
      if (solid[y * W + x] !== 1) { y++; continue; }
      let e = y;
      while (e < H && solid[e * W + x] === 1) e++;
      if (e - y >= WALL_RUN) for (let k = y; k < e; k++) wallV[k * W + x] = 1;
      y = e;
    }
  }
  return { ink, solid, wallV, wallH, seamMin: g ? Math.max(4, Math.floor(g.pitch * 0.6)) : undefined };
}

/** 沿一个方向找缝，返回缝之间的非缝带 [起, 止)。 */
function bands(m: Mask, W: number, r: Rect, axis: 'row' | 'col'): [number, number][] {
  const ink = m.solid;
  const wall = axis === 'row' ? m.wallV : m.wallH;
  const rowAxis = axis === 'row';
  const a0 = rowAxis ? r.y0 : r.x0;
  const a1 = rowAxis ? r.y1 : r.x1;
  const cross = rowAxis ? r.x1 - r.x0 : r.y1 - r.y0;
  const len = a1 - a0;
  // 行、列两个方向都按行遍历（内存连续），每行 / 列各自计数；同一行 / 列里的累加顺序不变
  const count = new Float64Array(len);
  const walled = new Uint8Array(len);
  const words = new Uint32Array(ink.buffer, ink.byteOffset, ink.length >>> 2);
  for (let y = r.y0; y < r.y1; y++) {
    for (let q = y * W + r.x0, end = y * W + r.x1; q < end;) {
      if ((q & 3) === 0 && q + 4 <= end && words[q >>> 2] === 0) { q += 4; continue; }
      const v = ink[q];
      if (v) {
        const a = rowAxis ? y - a0 : q - y * W - a0;
        count[a] += v === 1 ? 1 : v === 2 ? SAT_WEIGHT : 0;
        if (wall[q]) walled[a] = 1;
      }
      q++;
    }
  }
  const empty = new Uint8Array(len);
  for (let a = 0; a < len; a++) empty[a] = count[a] <= cross * SEAM_RATIO && !walled[a] ? 1 : 0;
  const minRun = m.seamMin ?? Math.max(6, Math.ceil(len * 0.004));
  const seam = new Uint8Array(len);
  for (let i = 0; i < len;) {
    if (!empty[i]) { i++; continue; }
    let j = i;
    while (j < len && empty[j]) j++;
    if (j - i >= minRun) seam.fill(1, i, j);
    i = j;
  }
  const out: [number, number][] = [];
  for (let i = 0; i < len;) {
    if (seam[i]) { i++; continue; }
    let j = i;
    while (j < len && !seam[j]) j++;
    out.push([a0 + i, a0 + j]);
    i = j;
  }
  return out;
}

function inkBounds(ink: Uint8Array, W: number, r: Rect): Rect | null {
  let x0 = r.x1, y0 = r.y1, x1 = r.x0 - 1, y1 = r.y0 - 1;
  for (let y = r.y0; y < r.y1; y++) {
    const o = y * W;
    let l = r.x0;
    while (l < r.x1 && !ink[o + l]) l++;
    if (l === r.x1) continue; // 空行
    let e = r.x1 - 1;
    while (!ink[o + e]) e--;
    if (l < x0) x0 = l;
    if (e > x1) x1 = e;
    if (y < y0) y0 = y;
    y1 = y;
  }
  return x1 < x0 ? null : { x0, y0, x1: x1 + 1, y1: y1 + 1 };
}

/** 块顶部 15% 内有一条横带，≥ 60% 宽度是同一种饱和色 → 页面（蓝色顶栏）。 */
function hasColorBar(img: SheetImage, b: Rect): boolean {
  const { width: W, data } = img;
  const w = b.x1 - b.x0;
  const top = b.y0 + Math.max(3, Math.round((b.y1 - b.y0) * 0.15));
  let run = 0;
  for (let y = b.y0; y < top; y++) {
    const cnt = new Map<number, number>();
    let best = 0;
    for (let x = b.x0; x < b.x1; x++) {
      const i = (y * W + x) * 4;
      const r = data[i], g = data[i + 1], bl = data[i + 2];
      const mx = Math.max(r, g, bl);
      const mn = Math.min(r, g, bl);
      if (mx < 80 || (mx - mn) / mx <= 0.35) continue;
      const k = ((r >> 5) << 6) | ((g >> 5) << 3) | (bl >> 5);
      const n = (cnt.get(k) ?? 0) + 1;
      cnt.set(k, n);
      if (n > best) best = n;
    }
    if (best >= w * 0.6) { run++; if (run >= 3) return true; } else run = 0;
  }
  return false;
}

/**
 * 白底导航结构：块顶部 15% 内（内缩 4px 跳过外框线）第一条有墨迹的行带，按列投影聚簇（簇间空白 ≥ 块宽 2%）。
 * 居中标题（中心在 0.35–0.65、宽 ≤ 40%）+ 左 / 右 20% 里一个小按钮（宽 ≤ 12%），且没有从左 15% 内开始的宽 > 30% 的簇（说明的长行）。
 */
export function hasNavRow(img: SheetImage, ink: Uint8Array, b: Rect): boolean {
  const W = img.width;
  const w = b.x1 - b.x0;
  const h = b.y1 - b.y0;
  const inset = 4;
  const xa = b.x0 + inset;
  const xb = b.x1 - inset;
  const ya = b.y0 + inset;
  const yb = b.y0 + Math.round(h * 0.15);
  if (xb - xa < 20 || yb <= ya) return false;
  const rowHas = (y: number) => { for (let x = xa; x < xb; x++) if (ink[y * W + x]) return true; return false; };
  let y0 = ya;
  while (y0 < yb && !rowHas(y0)) y0++;
  if (y0 >= yb) return false;
  let y1 = y0;
  while (y1 < b.y1 - inset && rowHas(y1)) y1++;
  const colHas = (x: number) => { for (let y = y0; y < y1; y++) if (ink[y * W + x]) return true; return false; };
  const gap = Math.max(2, Math.ceil(w * 0.02));
  const clusters: { s: number; e: number }[] = [];
  let cur: { s: number; e: number } | null = null;
  for (let x = xa; x < xb; x++) {
    if (!colHas(x)) continue;
    if (cur && x - cur.e <= gap) cur.e = x + 1;
    else { cur = { s: x, e: x + 1 }; clusters.push(cur); }
  }
  const rel = clusters.map((c) => ({ s: (c.s - b.x0) / w, e: (c.e - b.x0) / w }));
  if (rel.some((c) => c.s <= 0.15 && c.e - c.s > 0.3)) return false;
  const title = rel.some((c) => { const m = (c.s + c.e) / 2; return m >= 0.35 && m <= 0.65 && c.e - c.s <= 0.4; });
  const side = rel.some((c) => { const m = (c.s + c.e) / 2; return c.e - c.s <= 0.12 && (m <= 0.2 || m >= 0.8); });
  return title && side;
}

/**
 * OCR 兜底：识别出的行（x 为中心、top / h 为占图高的比例，均归一化；aspect = 图宽 / 图高）里，
 * 顶部 15% 内有居中（x 0.3–0.7）、≤ 12 个字的行，且同一高度带里没有从左 15% 内开始的长行（> 12 字，或按字高估出的宽度 > 30%）→ 页面。
 */
export interface OcrLine { text: string; x: number; top: number; h: number }
export function ocrLooksLikePage(lines: OcrLine[], aspect = 1): boolean {
  const len = (l: OcrLine) => [...l.text.trim()].length;
  const width = (l: OcrLine) => (len(l) * l.h) / aspect; // 每个字约一字高宽
  const startsLeftLong = (l: OcrLine) => l.x - width(l) / 2 <= 0.15 && (len(l) > 12 || width(l) > 0.3);
  const titles = lines.filter((l) => l.top < 0.15 && l.x >= 0.3 && l.x <= 0.7 && len(l) > 0 && len(l) <= 12);
  return titles.some((t) => !lines.some((o) => o !== t && Math.abs(o.top - t.top) < Math.max(t.h, o.h) && startsLeftLong(o)));
}

const overlap1d = (a0: number, a1: number, b0: number, b1: number) => Math.max(0, Math.min(a1, b1) - Math.max(a0, b0));
const gap1d = (a0: number, a1: number, b0: number, b1: number) => Math.max(0, Math.max(a0, b0) - Math.min(a1, b1));

/** 说明挂到哪页：与说明框水平重叠最多的页面里，垂直距离最近的；没有水平重叠就取中心距离最近的；没有页面 = null。 */
export function attachNote(note: SheetBox, pages: { i: number; box: SheetBox }[]): number | null {
  if (!pages.length) return null;
  const ov = pages.map((p) => ({ ...p, ov: overlap1d(note.x, note.x + note.w, p.box.x, p.box.x + p.box.w) }));
  const maxOv = Math.max(...ov.map((p) => p.ov));
  if (maxOv > 0) {
    const cand = ov.filter((p) => p.ov >= maxOv * 0.5);
    cand.sort((a, b) => gap1d(note.y, note.y + note.h, a.box.y, a.box.y + a.box.h) - gap1d(note.y, note.y + note.h, b.box.y, b.box.y + b.box.h) || b.ov - a.ov);
    return cand[0].i;
  }
  const cx = note.x + note.w / 2;
  const cy = note.y + note.h / 2;
  const d = (p: SheetBox) => Math.hypot(p.x + p.w / 2 - cx, p.y + p.h / 2 - cy);
  return [...pages].sort((a, b) => d(a.box) - d(b.box))[0].i;
}

/** 重算所有说明框的挂靠（页面框下标 → attachTo）。 */
export function attachAll(boxes: SheetBox[]): void {
  const pages = boxes.flatMap((box, i) => (box.kind === 'page' ? [{ i, box }] : []));
  for (const b of boxes) {
    if (b.kind === 'note') b.attachTo = attachNote(b, pages);
    else delete b.attachTo;
  }
}

/** 一维聚类：排序后相邻差 > tol 就另起一组；返回每个输入值所在组的序号（0 起）。 */
export function clusterIndex(values: number[], tol: number): number[] {
  const order = values.map((v, i) => ({ v, i })).sort((a, b) => a.v - b.v);
  const out = new Array<number>(values.length).fill(0);
  let g = 0;
  order.forEach((o, k) => {
    if (k > 0 && o.v - order[k - 1].v > tol) g++;
    out[o.i] = g;
  });
  return out;
}

const median = (xs: number[]) => { const s = [...xs].sort((a, b) => a - b); return s.length ? s[Math.floor(s.length / 2)] : 0; };

/** 每个框所在的行 / 列（中心 y 聚成行、中心 x 聚成列；容差 = 框高 / 宽中位数的一半）。 */
export function gridOf(boxes: { x: number; y: number; w: number; h: number }[]): { row: number; col: number }[] {
  if (!boxes.length) return [];
  const rows = clusterIndex(boxes.map((b) => b.y + b.h / 2), median(boxes.map((b) => b.h)) * 0.5);
  const cols = clusterIndex(boxes.map((b) => b.x + b.w / 2), median(boxes.map((b) => b.w)) * 0.5);
  return boxes.map((_, i) => ({ row: rows[i], col: cols[i] }));
}

/** 按行再按列排序，返回新顺序（原下标列表）。 */
export function readingOrder(boxes: { x: number; y: number; w: number; h: number }[]): number[] {
  const g = gridOf(boxes);
  return boxes.map((_, i) => i).sort((a, b) => g[a].row - g[b].row || boxes[a].x + boxes[a].w / 2 - (boxes[b].x + boxes[b].w / 2));
}

const hueBin = (r: number, g: number, b: number) => {
  const mx = Math.max(r, g, b), mn = Math.min(r, g, b), d = mx - mn || 1;
  const h = mx === r ? ((g - b) / d + 6) % 6 : mx === g ? (b - r) / d + 2 : (r - g) / d + 4;
  return Math.floor(h * 2) % 12; // 12 档，每档 30°
};

/**
 * 连线：从框外（缝里）的彩色细线出发，沿同色细线（允许隔 DASH_GAP 的虚线空隙）走进各框里的那部分，
 * 加上贴着它的箭头头部，再外扩 1px 吃掉抗锯齿边（不碰灰黑墨迹）。框里的顶栏、按钮这类整块彩色不会被算进来。
 */
export function connectorMask(img: SheetImage, ink: Uint8Array, leaves: Rect[], background = backgroundOf(img)): Uint8Array {
  const { width: W, height: H, data } = img;
  const N = W * H;
  const out = new Uint8Array(N);
  // 同色连续长度：颜色和这一段起点差得多就另起一段，压在顶栏上的另一种蓝线因此是细线，顶栏本身仍是整块
  const cdiff = (a: number, b: number) => Math.abs(data[a * 4] - data[b * 4]) + Math.abs(data[a * 4 + 1] - data[b * 4 + 1]) + Math.abs(data[a * 4 + 2] - data[b * 4 + 2]);
  const near = (a: number, b: number) => cdiff(a, b) <= SAME_COLOR;
  const inked = nonZero(ink);
  const colored = inked.filter((p) => ink[p] === 2);
  /** 细线：彩色且横或纵方向的同色连续长度 ≤ STROKE */
  const isThin = new Uint8Array(N);
  for (let i = 0; i < colored.length;) {
    const s0 = colored[i], rowEnd = s0 - (s0 % W) + W;
    let j = i + 1;
    while (j < colored.length && colored[j] === colored[j - 1] + 1 && colored[j] < rowEnd && near(s0, colored[j])) j++;
    if (j - i <= STROKE) for (let k = i; k < j; k++) isThin[colored[k]] = 1;
    i = j;
  }
  // 纵向同样的分段，按行遍历、每列记当前段的起点和末端
  const from = new Int32Array(W).fill(-1);
  const to = new Int32Array(W);
  const endColumn = (x: number) => { if ((to[x] - from[x]) / W < STROKE) for (let k = from[x]; k <= to[x]; k += W) isThin[k] = 1; };
  for (const p of colored) {
    const x = p % W;
    if (from[x] >= 0) {
      if (to[x] === p - W && near(from[x], p)) { to[x] = p; continue; }
      endColumn(x);
    }
    from[x] = to[x] = p;
  }
  for (let x = 0; x < W; x++) if (from[x] >= 0) endColumn(x);
  const thin = (p: number) => isThin[p] === 1;
  /** 细线像素的下标，和每一行在其中的起点 */
  const thins = colored.filter(thin);
  const rowStart = new Int32Array(H + 1);
  for (const p of thins) rowStart[((p / W) | 0) + 1]++;
  for (let y = 0; y < H; y++) rowStart[y + 1] += rowStart[y];
  /** 整块彩色（顶栏、按钮底色）：外扩、淡边生长都不进去，被线切开的地方交给补色 */
  const solid = (p: number) => ink[p] === 2 && !thin(p);
  /** 浅色的「灰」：线边的淡蓝 / 淡橙抗锯齿饱和度低，被归成灰墨迹；深色的字和边框不算 */
  const lightGray = (p: number) => Math.min(data[p * 4], data[p * 4 + 1], data[p * 4 + 2]) >= 170;
  const hue = (p: number) => hueBin(data[p * 4], data[p * 4 + 1], data[p * 4 + 2]);
  const sameHue = (a: number, b: number) => { const d = Math.abs(a - b); return d <= 1 || d >= 11; };

  const [br, bgG, bb] = background;
  // 和底色几乎一样的像素（白底、顶栏里的白字和图标）不用擦
  const isBg = (q: number) => Math.abs(data[q * 4] - br) + Math.abs(data[q * 4 + 1] - bgG) + Math.abs(data[q * 4 + 2] - bb) <= 3;
  const inLeaf = new Uint8Array(N);
  for (const l of leaves) for (let y = l.y0; y < l.y1; y++) inLeaf.fill(1, y * W + l.x0, y * W + l.x1);

  // 沿线走：每一步都和出发点（缝里的线芯像素）的颜色比，色差 ≤ LINE_DIFF，或者是同色调更淡的边；
  // 不和上一步比，免得经过抗锯齿的过渡色一路走进压在下面的顶栏
  const chroma = (q: number) => Math.max(data[q * 4], data[q * 4 + 1], data[q * 4 + 2]) - Math.min(data[q * 4], data[q * 4 + 1], data[q * 4 + 2]);
  /** 两点之间（不含两端）没有彩色内容（底色、黑灰字和表格线都行）：虚线一段段之间的空隙；容 2 个彩色像素（线从顶栏边缘穿出来的那一下）。隔着顶栏这类彩色块不跳 */
  const gapIsBlank = (x0: number, y0: number, x1: number, y1: number) => {
    const n = Math.max(Math.abs(x1 - x0), Math.abs(y1 - y0));
    let other = 0;
    for (let k = 1; k < n; k++) {
      const q = Math.round(y0 + ((y1 - y0) * k) / n) * W + Math.round(x0 + ((x1 - x0) * k) / n);
      if (ink[q] === 2 && !out[q] && ++other > 2) return false;
    }
    return true;
  };
  /** 两点之间（不含两端）全是底色或已标的连线 */
  const gapIsEmpty = (x0: number, y0: number, x1: number, y1: number) => {
    const n = Math.max(Math.abs(x1 - x0), Math.abs(y1 - y0));
    for (let k = 1; k < n; k++) {
      const q = Math.round(y0 + ((y1 - y0) * k) / n) * W + Math.round(x0 + ((x1 - x0) * k) / n);
      if (ink[q] && !out[q]) return false;
    }
    return true;
  };
  /** p 附近已认出的线（半径 gapR+4）的走向；(dx,dy) 与它夹角 ≤ 20° 才算顺着线。附近的线太少（< 6 点）不判方向，算顺着。 */
  const dirCache = new Map<number, [number, number] | null>();
  const alongLine = (p: number, dx: number, dy: number) => {
    let d = dirCache.get(p);
    if (d === undefined) {
      const R = gapR + 4, px0 = p % W, py0 = (p - px0) / W;
      let n = 0, sx = 0, sy = 0, sxx = 0, syy = 0, sxy = 0;
      for (let y = Math.max(0, py0 - R); y <= Math.min(H - 1, py0 + R); y++) for (let x = Math.max(0, px0 - R); x <= Math.min(W - 1, px0 + R); x++) {
        if (out[y * W + x] !== 1) continue;
        n++; sx += x; sy += y; sxx += x * x; syy += y * y; sxy += x * y;
      }
      if (n < 6) d = null;
      else {
        const cxx = sxx / n - (sx / n) ** 2, cyy = syy / n - (sy / n) ** 2, cxy = sxy / n - (sx / n) * (sy / n);
        const a = Math.atan2(2 * cxy, cxx - cyy) / 2;
        d = [Math.cos(a), Math.sin(a)];
      }
      dirCache.set(p, d);
    }
    if (!d) return true;
    return Math.abs(dx * d[0] + dy * d[1]) / Math.hypot(dx, dy) >= Math.cos((20 * Math.PI) / 180);
  };
  const refOf = new Int32Array(N);
  // 大图（PDF 高清渲染）里虚线空隙按比例更宽（4800px 宽的图里点划线空隙实测 14–15px）
  const gapR = Math.max(DASH_GAP, Math.round(Math.max(W, H) / 250));
  const stack: number[] = [];
  for (const p of thins) {
    if (inLeaf[p]) continue;
    out[p] = 1;
    if (chroma(p) >= CORE_CHROMA) { refOf[p] = p; stack.push(p); }
  }
  // 长斜直线：同色细线连通块，又长又直又斜 → 整块当出发点
  {
    const seen = new Uint8Array(N);
    const minLen = Math.max(DIAG_MIN, Math.max(W, H) * 0.01);
    const comp: number[] = [];
    for (const p0 of thins) {
      if (seen[p0] || out[p0] || chroma(p0) < CORE_CHROMA) continue;
      comp.length = 0;
      const q0: number[] = [p0];
      seen[p0] = 1;
      while (q0.length) {
        const q = q0.pop()!;
        comp.push(q);
        const qx = q % W, qy = (q - qx) / W;
        for (let dy = -1; dy <= 1; dy++) for (let dx = -1; dx <= 1; dx++) {
          const x = qx + dx, y = qy + dy;
          if (x < 0 || y < 0 || x >= W || y >= H) continue;
          const r = y * W + x;
          if (seen[r] || !thin(r) || cdiff(r, p0) > LINE_DIFF) continue;
          seen[r] = 1;
          q0.push(r);
        }
      }
      if (comp.length < minLen) continue;
      let sx = 0, sy = 0;
      for (const q of comp) { sx += q % W; sy += Math.floor(q / W); }
      const mx = sx / comp.length, my = sy / comp.length;
      let cxx = 0, cyy = 0, cxy = 0;
      for (const q of comp) { const dx = (q % W) - mx, dy = Math.floor(q / W) - my; cxx += dx * dx; cyy += dy * dy; cxy += dx * dy; }
      cxx /= comp.length; cyy /= comp.length; cxy /= comp.length;
      const tr = cxx + cyy, det = cxx * cyy - cxy * cxy;
      const l1 = tr / 2 + Math.sqrt(Math.max(0, (tr * tr) / 4 - det)), l2 = Math.max(0, tr - l1);
      const len = Math.sqrt(12 * l1); // 均匀分布线段：方差 = L²/12
      const ang = Math.abs(Math.atan2(2 * cxy, cxx - cyy) / 2) * (180 / Math.PI); // 主方向与 x 轴夹角 0–90
      if (len < minLen || Math.sqrt(l2) > 2.5 || ang < 10 || ang > 80) continue;
      for (const q of comp) { out[q] = 1; refOf[q] = p0; stack.push(q); }
    }
  }
  if (!stack.length) return out;
  while (stack.length) {
    const p = stack.pop()!;
    const ref = refOf[p];
    const px = p % W, py = (p - px) / W, h0 = hue(ref), c0 = chroma(ref);
    for (let dy = -gapR; dy <= gapR; dy++) {
      const y = py + dy;
      if (y < 0 || y >= H) continue;
      // 只看这一行里 px ± gapR 范围内的细线像素（二分找到第一个）
      const first = y * W + Math.max(0, px - gapR), last = y * W + Math.min(W - 1, px + gapR);
      let k = rowStart[y];
      for (let hi = rowStart[y + 1]; k < hi;) { const mid = (k + hi) >> 1; if (thins[mid] < first) k = mid + 1; else hi = mid; }
      for (; k < rowStart[y + 1] && thins[k] <= last; k++) {
        const q = thins[k];
        if (out[q]) continue;
        const x = q - y * W, dx = x - px;
        if (!sameHue(h0, hue(q))) continue;
        const paler = chroma(q) < c0;
        if (cdiff(q, ref) > LINE_DIFF && !paler) continue;
        const near = Math.abs(dx) <= 1 && Math.abs(dy) <= 1;
        // 隔空只跳到线芯色；点划线里偏淡的小点（同色调、浓度 ≥ 线芯 40%）只在中间全是底色时才跳
        if (!near && paler && cdiff(q, ref) > LINE_DIFF && (chroma(q) < c0 * 0.4 || !gapIsEmpty(px, py, x, y))) continue;
        // 隔空只顺着线的走向跳（±20°）：点划线的下一段在延长线上，旁边的同色文字不在
        if (!near && !alongLine(p, dx, dy)) continue;
        // 虚线的空隙一般是底色；压在文字、表格上时，只跳到和线芯几乎同色的下一段（不会跳上顶栏里图标的过渡色边）
        if (!near && !gapIsBlank(px, py, x, y) && cdiff(q, ref) > DASH_SAME) continue;
        out[q] = 1;
        refOf[q] = ref;
        stack.push(q);
      }
    }
  }

  /**
   * 三角形（箭头头部）：沿某个方向，同色横断面从底边起只收窄、按直线收到尖。
   * 量的是原图的同色像素（含细边和已标的），所以被连线切出来的顶栏碎角量到的仍是整条顶栏；矩形、圆角按钮收不到尖，圆点先变宽或不按直线收。
   */
  const pointed = (comp: number[]) => [[1, W], [W, 1]].some(([along, across]) => [1, -1].some((sign) => {
    const pos = (q: number) => sign * (along === 1 ? q % W : (q / W) | 0);
    const offset = (q: number) => (along === 1 ? (q / W) | 0 : q % W);
    const limit = along === 1 ? H : W; // 横断面方向的长度
    let start = comp[0];
    for (const q of comp) if (pos(q) < pos(start)) start = q;
    const same = (q: number) => ink[q] === 2 && cdiff(q, start) <= LINE_DIFF;
    const widths: number[] = [];
    let at = start;
    let lo = offset(start), hi = lo;
    for (let room = along === 1 ? (sign > 0 ? W - 1 - (start % W) : start % W) : sign > 0 ? H - 1 - ((start / W) | 0) : (start / W) | 0; ; room--) {
      // 这一层里和上一层相接的那一段
      let o = lo;
      while (o <= hi && !same(at + (o - offset(at)) * across)) o++;
      if (o > hi) break;
      let a = o, b = o;
      while (a > 0 && same(at + (a - 1 - offset(at)) * across)) a--;
      while (b < limit - 1 && same(at + (b + 1 - offset(at)) * across)) b++;
      const w = b - a + 1;
      if (widths.length && w > widths[widths.length - 1] + 1) return false;
      widths.push(w);
      if (room === 0 || widths.length > HEAD_MAX) break;
      at += sign * along;
      lo = a; hi = b;
    }
    const n = widths.length, first = widths[0], last = widths[n - 1];
    if (n < 2 || last > POINT_MAX || first <= 2 * POINT_MAX) return false;
    const slack = Math.max(2, first * 0.12);
    return widths.every((w, i) => Math.abs(w - (first + ((last - first) * i) / (n - 1))) <= slack);
  }));

  // 箭头头部：彩色整块的连通域，贴着连线、面积小、不是实心矩形
  const seen = new Uint8Array(N);
  for (const p of colored) {
    if (seen[p] || out[p] || thin(p)) continue;
    const comp: number[] = [];
    let touches = false;
    let headRef = 0;
    let x0 = W, y0 = H, x1 = 0, y1 = 0;
    seen[p] = 1;
    stack.push(p);
    while (stack.length) {
      const q = stack.pop()!;
      comp.push(q);
      const qx = q % W, qy = (q - qx) / W;
      if (qx < x0) x0 = qx; if (qx > x1) x1 = qx; if (qy < y0) y0 = qy; if (qy > y1) y1 = qy;
      for (let dy = -1; dy <= 1; dy++) for (let dx = -1; dx <= 1; dx++) {
        const x = qx + dx, y = qy + dy;
        if (x < 0 || y < 0 || x >= W || y >= H) continue;
        const r = y * W + x;
        if (out[r] === 1 && !touches) { touches = true; headRef = refOf[r] || r; }
        if (seen[r] || ink[r] !== 2 || out[r] || thin(r)) continue;
        seen[r] = 1;
        stack.push(r);
      }
    }
    if (!touches || comp.length > HEAD_MAX) continue;
    // 头和杆同色：整块的平均色要贴近连线颜色；顶栏被线切开的一角颜色不同，不算
    const avg = [0, 1, 2].map((k) => comp.reduce((t, q) => t + data[q * 4 + k], 0) / comp.length);
    if (Math.abs(avg[0] - data[headRef * 4]) + Math.abs(avg[1] - data[headRef * 4 + 1]) + Math.abs(avg[2] - data[headRef * 4 + 2]) > HEAD_DIFF) continue;
    // 实心矩形不算头（三角形的内部块也可能很满，另按轮廓认）；但箭头尖、两翼交汇处会有几像素的小实心块，贴着线时一并擦
    if (comp.length > TIP_MAX && comp.length / ((x1 - x0 + 1) * (y1 - y0 + 1)) > 0.75 && !pointed(comp)) continue;
    for (const q of comp) out[q] = 1;
  }
  // 外扩 EDGE px：箭头尖、头和杆接缝处、抗锯齿淡边
  for (const p of nonZero(out)) {
    if (out[p] !== 1) continue;
    const px = p % W, py = (p - px) / W, h0 = hue(refOf[p] || p);
    for (let dy = -EDGE; dy <= EDGE; dy++) for (let dx = -EDGE; dx <= EDGE; dx++) {
      const x = px + dx, y = py + dy;
      if (x < 0 || y < 0 || x >= W || y >= H) continue;
      const q = y * W + x;
      // 紧贴线的一圈连整块彩色也擦（线和顶栏之间的过渡色），外面一圈不进整块彩色
      // 只擦和线同色调、或几乎无色的（抗锯齿过渡）；旁边别的颜色的图标不碰
      if (!out[q] && (ink[q] !== 1 || lightGray(q)) && !isBg(q) && (!solid(q) || (Math.abs(dx) <= 1 && Math.abs(dy) <= 1)) && (chroma(q) < 40 || sameHue(h0, hue(q)))) out[q] = 2;
    }
  }
  const tinted = (q: number) => {
    const i = q * 4, r = data[i], g = data[i + 1], b = data[i + 2];
    const mx = Math.max(r, g, b), mn = Math.min(r, g, b);
    return mx >= 80 && mx - mn >= 6 && (mx - mn) / mx > 0.04;
  };
  let front: number[] = Array.from(nonZero(out));
  for (let step = 0; step < GROW && front.length; step++) {
    const next: number[] = [];
    for (const p of front) {
      const px = p % W, py = (p - px) / W;
      for (let dy = -1; dy <= 1; dy++) for (let dx = -1; dx <= 1; dx++) {
        const x = px + dx, y = py + dy;
        if (x < 0 || y < 0 || x >= W || y >= H) continue;
        const q = y * W + x;
        if (out[q] || (ink[q] === 1 && !lightGray(q)) || solid(q) || !tinted(q) || !sameHue(hue(p), hue(q))) continue;
        out[q] = 2;
        next.push(q);
      }
    }
    front = next;
  }
  // 线芯里夹着的深色像素（被归成灰黑墨迹）：八邻里 ≥ 6 个已标，就一并标掉
  for (let pass = 0; pass < 2; pass++) {
    const add: number[] = [];
    for (const p of inked) {
      const x = p % W, y = (p - x) / W;
      if (out[p] || x < 1 || y < 1 || x >= W - 1 || y >= H - 1) continue;
      const u = p - W, d = p + W; // 八邻里已标的个数
      const n = +!!out[u - 1] + +!!out[u] + +!!out[u + 1] + +!!out[p - 1] + +!!out[p + 1] + +!!out[d - 1] + +!!out[d] + +!!out[d + 1];
      if (n >= 6) add.push(p);
    }
    for (const p of add) out[p] = 2;
  }
  return out;
}

/**
 * 把 mask 标出的像素按周围补色，返回新的 RGBA（不改原图）。
 * 每个像素沿横、竖、两条斜线往两边找最近的未擦像素：两端颜色相近的方向才算数；
 * 横、竖方向两端都是墨迹（边框、顶栏、表格线）的优先，把被连线切断的线接回去；其次跨度最短；都不成就用最近的一端。
 */
export function inpaint(img: SheetImage, mask: Uint8Array, bg?: [number, number, number]): Uint8ClampedArray {
  const { width: W, height: H, data } = img;
  const out = new Uint8ClampedArray(data);
  const [br, bgG, bb] = bg ?? backgroundOf(img);
  const dirs = [[1, 0], [0, 1], [1, 1], [1, -1]];
  const colorAt = (x: number, y: number) => { const i = (y * W + x) * 4; return [data[i], data[i + 1], data[i + 2]]; };
  const walk = (x: number, y: number, dx: number, dy: number) => {
    for (let d = 1; d <= FILL_REACH; d++) {
      const nx = x + dx * d, ny = y + dy * d;
      if (nx < 0 || ny < 0 || nx >= W || ny >= H) return null;
      if (!mask[ny * W + nx]) return { d, c: colorAt(nx, ny) };
    }
    return null;
  };
  const diff = (a: number[], b: number[]) => Math.abs(a[0] - b[0]) + Math.abs(a[1] - b[1]) + Math.abs(a[2] - b[2]);
  const isInk = (c: number[]) => Math.abs(c[0] - br) + Math.abs(c[1] - bgG) + Math.abs(c[2] - bb) > INK_DIFF;
  for (const p of nonZero(mask.subarray(0, W * H))) {
    const x = p % W, y = (p - x) / W;
    let best: { score: number; c: number[] } | null = null;
    let near: { d: number; c: number[] } | null = null;
    for (const [dx, dy] of dirs) {
      const a = walk(x, y, dx, dy);
      const b = walk(x, y, -dx, -dy);
      for (const e of [a, b]) if (e && (!near || e.d < near.d)) near = e;
      if (!a || !b || diff(a.c, b.c) > INK_DIFF) continue;
      const t = a.d / (a.d + b.d);
      const c = [0, 1, 2].map((k) => a.c[k] * (1 - t) + b.c[k] * t);
      // 只有横、竖方向的墨迹两端才优先接（边框、顶栏、表格线都是横平竖直的）；斜向接墨迹会在角上补出黑三角
      const score = a.d + b.d - ((dx === 0 || dy === 0) && isInk(a.c) && isInk(b.c) ? 1000 : 0);
      if (!best || score < best.score) best = { score, c };
    }
    const c = best?.c ?? near?.c ?? [br, bgG, bb];
    const i = p * 4;
    out[i] = c[0]; out[i + 1] = c[1]; out[i + 2] = c[2]; out[i + 3] = 255;
  }
  return out;
}

export function splitSheet(img: SheetImage): SplitResult {
  const { width: W, height: H } = img;
  if (W <= 0 || H <= 0) return { boxes: [] };
  const bg = backgroundOf(img);
  const mask = inkMask(img, bg);
  const ink = mask.ink;
  const leaves: Rect[] = [];
  const walk = (r: Rect, axis: 'row' | 'col', depth: number, stalled: boolean) => {
    const other = axis === 'row' ? 'col' : 'row';
    const segs = depth >= MAX_DEPTH ? [] : bands(mask, W, r, axis);
    if (depth >= MAX_DEPTH || segs.length === 0) { leaves.push(r); return; }
    const rects = segs.map(([a, b]): Rect => (axis === 'row' ? { x0: r.x0, y0: a, x1: r.x1, y1: b } : { x0: a, y0: r.y0, x1: b, y1: r.y1 }));
    if (rects.length === 1) {
      if (stalled) leaves.push(rects[0]);
      else walk(rects[0], other, depth, true);
      return;
    }
    for (const s of rects) walk(s, other, depth + 1, false);
  };
  walk({ x0: 0, y0: 0, x1: W, y1: H }, 'row', 0, false);

  const connectors = connectorMask(img, ink, leaves, bg);
  const erased = nonZero(connectors);
  const erase = (m: Uint8Array) => { const c = m.slice(); for (const p of erased) c[p] = 0; return c; };
  const clean = erase(ink);
  const cleanSolid = mask.solid === ink ? clean : erase(mask.solid);
  const rects: Rect[] = [];
  for (const l of leaves) {
    const b = inkBounds(cleanSolid, W, l);
    if (!b) continue;
    const w = b.x1 - b.x0;
    const h = b.y1 - b.y0;
    if (w * h < W * H * MIN_AREA_RATIO || Math.min(w, h) < MIN_SIDE) continue;
    rects.push(b);
  }
  const raw = rects.map((b) => ({ x: b.x0, y: b.y0, w: b.x1 - b.x0, h: b.y1 - b.y0 }));
  const boxes: SheetBox[] = readingOrder(raw).map((i) => {
    const b = rects[i];
    return { ...raw[i], kind: hasColorBar(img, b) || hasNavRow(img, clean, b) ? 'page' : 'note' };
  });
  attachAll(boxes);
  return { boxes, connectors, bg };
}
