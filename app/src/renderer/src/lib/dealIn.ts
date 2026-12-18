/**
 * 画布页面卡「叠摞 → 发牌进位」入场动效。
 * 动效时序参考 video-shotcraft card-stack / deck-deal-flyin（Apache-2.0），已改写：
 * 原件在 Remotion 里按帧算（30fps），这里换算成毫秒并压缩总时长，用 WAAPI 逐卡播放，不改节点 position、不写 store。
 *
 * 纯函数部分（planDeal / poseAt / sampleCard / readingOrder）可单测；DOM 部分（startDeal / finishDeal）只动每张卡的内层 .sc-node 的 transform / opacity，
 * 以及外层 .vue-flow__node 的 z-index，结束时全部 cancel，不留任何临时样式。
 */

export interface DealCard { id: string; x: number; y: number; w: number; h: number }
export interface Pose { tx: number; ty: number; rot: number; scale: number; opacity: number; z: number }
export interface DealPlan {
  n: number;
  /** 发牌序（0 = 摞顶 = 先发）→ 输入下标；阅读序 */
  order: number[];
  /** 摞中心（画布坐标）：这批卡包围盒中心 */
  stack: { x: number; y: number };
  /** 每张卡中心相对摞中心的偏移（stack - center），按输入下标 */
  base: { x: number; y: number }[];
  /** 落摞：第 i 张（落下序，0 = 最底）起落时刻 ms；按落下序 */
  starts: number[];
  /** 发牌：第 d 张（发牌序）起飞时刻 ms（含 tDeal） */
  cues: number[];
  tStack: number;
  tDeal: number;
  total: number;
}

// ---- 数字（原件帧 = 1/30s；这里按毫秒） ----
export const MAX_CARDS = 60;
export const FPS = 30;
const FR = 1000 / FPS;
/** 落摞阶段上限 ms（含最后一张的 spring 落定） */
export const STACK_MAX = 450;
export const SPRING_MS = 320;
const START_SPAN_MAX = STACK_MAX - SPRING_MS; // 130
export const TIGHT_MS = 80;
export const DEAL_MAX = 700;
export const FLY_MS = 260;
const CUE_BUDGET = DEAL_MAX - FLY_MS; // 440
/** 原 spring（damping 13, stiffness 150）的自然时间 = 实际 ms × SPEEDUP / 1000 */
const SPEEDUP = 3;
const DROP = -360; // 画布坐标，负 = 从上方落下
const JITTER_X = 22; // 总幅度，±11
const TILT = 6.4; // ±3.2°
const ALT_TILT = 9;
const DIP = 5;
const DIP_DELAY = 60;
const DIP_LEN = 110;
const SQUEEZE = 0.02;
const PEAK = 0.06;
const FADE_IN = 60;
const Z_STACK = 1000;
const Z_FLY = 3000;

const clamp01 = (v: number) => Math.min(1, Math.max(0, v));
const rnd = (n: number) => { const x = Math.sin(n * 127.1 + 311.7) * 43758.5453; return x - Math.floor(x); };
const powOut3 = (t: number) => 1 - (1 - clamp01(t)) ** 3;
const smooth = (t: number) => { const u = clamp01(t); return u * u * (3 - 2 * u); };

/** spring(damping 13, stiffness 150, mass 1) 从 0 到 1 的解析解；t 为自然秒 */
export function spring(t: number): number {
  if (t <= 0) return 0;
  const w0 = Math.sqrt(150);
  const z = 13 / (2 * w0);
  const wd = w0 * Math.sqrt(1 - z * z);
  const a = z * w0;
  return 1 - Math.exp(-a * t) * (Math.cos(wd * t) + (a / wd) * Math.sin(wd * t));
}

/** CSS cubic-bezier 求值：给 x（时间进度）返回 y；控制点 (x1,y1) (x2,y2) */
export function cubicBezier(x1: number, y1: number, x2: number, y2: number): (x: number) => number {
  const cx = 3 * x1, bx = 3 * (x2 - x1) - cx, ax = 1 - cx - bx;
  const cy = 3 * y1, by = 3 * (y2 - y1) - cy, ay = 1 - cy - by;
  const X = (t: number) => ((ax * t + bx) * t + cx) * t;
  const Y = (t: number) => ((ay * t + by) * t + cy) * t;
  return (x) => {
    if (x <= 0) return 0;
    if (x >= 1) return 1;
    let lo = 0, hi = 1, t = x;
    for (let i = 0; i < 28; i++) { const v = X(t); if (Math.abs(v - x) < 1e-6) break; if (v < x) lo = t; else hi = t; t = (lo + hi) / 2; }
    return Y(t);
  };
}
const dealEase = cubicBezier(0.3, 0, 0.25, 1.15);

/** 阅读序（下标）：先按中心 y 排，中心 y 差 < 较矮者一半高算同一行（与 align.ts 行规则一致），行内按 x */
export function readingOrder(cards: DealCard[]): number[] {
  const cy = (i: number) => cards[i].y + cards[i].h / 2;
  const byY = cards.map((_, i) => i).sort((a, b) => cy(a) - cy(b) || a - b);
  const rows: number[][] = [];
  for (const i of byY) {
    const last = rows[rows.length - 1];
    const ref = last?.[0];
    if (last && Math.abs(cy(i) - cy(ref)) < Math.min(cards[i].h, cards[ref].h) / 2) last.push(i);
    else rows.push([i]);
  }
  return rows.flatMap((r) => [...r].sort((a, b) => cards[a].x - cards[b].x || a - b));
}

/** 发牌间隔（帧）：原 cue_k = 4k − 0.0792·k(k−1) 的相邻差 4 − 0.1584k，k 大了会变负，这里保底 0.8 帧，保证只增不减 */
export function dealGaps(n: number): number[] {
  return Array.from({ length: Math.max(0, n - 1) }, (_, k) => Math.max(0.8, 4 - 0.1584 * k));
}

export function planDeal(cards: DealCard[]): DealPlan {
  const n = cards.length;
  const order = readingOrder(cards);
  const x0 = Math.min(...cards.map((c) => c.x)), x1 = Math.max(...cards.map((c) => c.x + c.w));
  const y0 = Math.min(...cards.map((c) => c.y)), y1 = Math.max(...cards.map((c) => c.y + c.h));
  const stack = { x: (x0 + x1) / 2, y: (y0 + y1) / 2 };
  const base = cards.map((c) => ({ x: stack.x - (c.x + c.w / 2), y: stack.y - (c.y + c.h / 2) }));
  const span = n <= 1 ? 0 : Math.min(START_SPAN_MAX, 45 * (n - 1));
  const starts = Array.from({ length: n }, (_, i) => (n <= 1 ? 0 : span * powOut3(i / (n - 1))));
  const tStack = (n ? starts[n - 1] : 0) + SPRING_MS;
  const tDeal = tStack + TIGHT_MS;
  const gaps = dealGaps(n).map((g) => g * FR);
  const natural = gaps.reduce((a, b) => a + b, 0);
  const k = natural > CUE_BUDGET ? CUE_BUDGET / natural : 1;
  const cues: number[] = [];
  let acc = 0;
  for (let d = 0; d < n; d++) { cues.push(tDeal + acc); if (d < n - 1) acc += gaps[d] * k; }
  const total = (cues[n - 1] ?? tDeal) + FLY_MS;
  return { n, order, stack, base, starts, cues, tStack, tDeal, total };
}

/** 第 d 张（发牌序）：摞里的落下序 i = n-1-d */
export function poseAt(plan: DealPlan, d: number, t: number): Pose {
  const { n } = plan;
  const i = n - 1 - d;
  const b = plan.base[plan.order[d]];
  const u = t - plan.starts[i];
  let p = 0;
  if (u > 0) {
    p = u >= SPRING_MS ? 1 : spring((u * SPEEDUP) / 1000);
    const w = smooth((u - 0.7 * SPRING_MS) / (0.3 * SPRING_MS)); // 末段平滑收到 1，免得在 SPRING_MS 处跳一下
    p = p * (1 - w) + w;
  }
  const fall = 1 - p;
  const y = fall * DROP;
  const r = (rnd(i * 3 + 1) - 0.5) * TILT + (i % 2 ? 1 : -1) * ALT_TILT * fall;
  const jx = (rnd(i * 5 + 2) - 0.5) * JITTER_X;
  let dip = 0;
  for (let j = 0; j < n; j++) dip += Math.sin(clamp01((t - plan.starts[j] - DIP_DELAY) / DIP_LEN) * Math.PI) * DIP;
  const squeeze = 1 - SQUEEZE * Math.sin(clamp01((t - plan.tStack) / TIGHT_MS) * Math.PI);
  const g = clamp01((t - plan.cues[d]) / FLY_MS);
  const e = dealEase(g);
  const flying = g > 0 && g < 1;
  return {
    tx: (b.x + jx) * (1 - e),
    ty: (b.y + y + dip) * (1 - e),
    rot: r * (1 - e),
    scale: squeeze * (1 + PEAK * Math.sin(Math.PI * g)),
    opacity: u <= 0 ? 0 : clamp01(u / FADE_IN),
    z: flying ? Z_FLY : Z_STACK + i,
  };
}

export interface DealFrame { offset: number; transform: string; opacity: number; zIndex: number }
/** 把一张卡的整段时间线采样成关键帧（每 1/60s 一个，线性插值） */
export function sampleCard(plan: DealPlan, d: number, stepMs = 1000 / 60): DealFrame[] {
  const out: DealFrame[] = [];
  const steps = Math.max(1, Math.ceil(plan.total / stepMs));
  for (let s = 0; s <= steps; s++) {
    const t = Math.min(plan.total, s * stepMs);
    const q = poseAt(plan, d, t);
    out.push({
      offset: t / plan.total,
      transform: `translate(${q.tx.toFixed(2)}px, ${q.ty.toFixed(2)}px) rotate(${q.rot.toFixed(3)}deg) scale(${q.scale.toFixed(4)})`,
      opacity: +q.opacity.toFixed(3),
      zIndex: q.z,
    });
  }
  return out;
}

// ---------------------------------------------------------------------------------------------
// DOM 部分

export interface DealOptions {
  cards: DealCard[];
  /** 画布根：播放期间挂 sc-dealing（隐藏连线 / 底框 / 参考线），结束后去掉（CSS 里淡入） */
  root: HTMLElement;
  onEnd?: () => void;
  /** 截图用：把所有动画停在这个时刻（ms） */
  holdAt?: number;
}

interface Running { anims: Animation[]; root: HTMLElement; end: () => void; off: () => void; onEnd?: () => void }
let running: Running | null = null;

export function dealRunning(): boolean { return running !== null; }

/** 立即落到终点并清掉所有临时样式；没有在播就什么都不做 */
export function finishDeal(): void {
  const r = running;
  if (!r) return;
  running = null;
  r.off();
  for (const a of r.anims) { try { a.cancel(); } catch { /* 元素已移除 */ } }
  r.root.classList.remove('sc-dealing');
  r.onEnd?.();
}

/** 开始播放；找不到节点元素的卡直接跳过。返回是否真的播了。第二次触发时先 finish 上一次。 */
export function startDeal(opts: DealOptions): boolean {
  finishDeal();
  const { cards, root } = opts;
  if (cards.length < 2 || cards.length > MAX_CARDS) return false;
  const plan = planDeal(cards);
  const anims: Animation[] = [];
  for (let d = 0; d < plan.n; d++) {
    const card = cards[plan.order[d]];
    const node = root.querySelector<HTMLElement>(`.vue-flow__node[data-id="${CSS.escape(card.id)}"]`);
    const inner = node?.querySelector<HTMLElement>('.sc-node');
    if (!node || !inner) continue;
    const fr = sampleCard(plan, d);
    anims.push(inner.animate(fr.map((f) => ({ offset: f.offset, transform: f.transform, opacity: f.opacity })), { duration: plan.total, easing: 'linear', fill: 'both' }));
    anims.push(node.animate(fr.map((f) => ({ offset: f.offset, zIndex: f.zIndex })), { duration: plan.total, easing: 'linear', fill: 'both' }));
  }
  if (!anims.length) return false;
  root.classList.add('sc-dealing');
  const interrupt = () => finishDeal();
  const evs = ['pointerdown', 'wheel', 'keydown'] as const;
  const off = () => { for (const e of evs) window.removeEventListener(e, interrupt, true); };
  if (opts.holdAt === undefined) for (const e of evs) window.addEventListener(e, interrupt, { capture: true, passive: true });
  running = { anims, root, end: finishDeal, off, onEnd: opts.onEnd };
  if (opts.holdAt !== undefined) { for (const a of anims) { a.pause(); a.currentTime = opts.holdAt; } return true; }
  void Promise.all(anims.map((a) => a.finished.catch(() => null))).then(() => { if (running?.anims === anims) finishDeal(); });
  return true;
}
