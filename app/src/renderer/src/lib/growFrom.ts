import { useReducedMotion } from './useReducedMotion';

/**
 * 容器变换（container transform）：页面 / 窗口从触发它的按钮、卡片「长出来」，关闭时缩回去。
 * - 全局 capture 监听 pointerdown / Enter、Space，记录最近点到的可点击元素及其 rect。
 * - growHooks() 返回 <Transition :css="false"> 用的 JS 钩子，用 Web Animations API 驱动 translate / scale / border-radius / opacity
 *   （单独的 translate、scale 属性与元素自带的 transform 叠加，互不覆盖）。
 * - 可打断：新动画从元素当前的计算样式起步，不跳变、不排队。
 */

export type Rect = { left: number; top: number; width: number; height: number };
export type Pt = { x: number; y: number };

export const EASE_OUT = 'cubic-bezier(0.22, 1, 0.36, 1)';
export const EASE_EXIT = 'cubic-bezier(0.4, 0, 0.2, 1)';
export const MIN_SCALE = 0.04;

/**
 * 弹簧缓动（阻尼振动，冲过头约 8% 再回弹落定），输出 CSS linear() 曲线给 WAAPI 用。
 * zeta 阻尼比（越小弹得越多），omega 固有频率（以整段时长为 1 计）。
 */
export function springPoint(t: number, zeta = 0.62, omega = 8.5): number {
  const wd = omega * Math.sqrt(1 - zeta * zeta);
  return 1 - Math.exp(-zeta * omega * t) * (Math.cos(wd * t) + ((zeta * omega) / wd) * Math.sin(wd * t));
}
export function springEasing(steps = 48, zeta = 0.62, omega = 8.5): string {
  const pts: string[] = [];
  for (let i = 0; i <= steps; i++) pts.push(i === steps ? '1' : String(Math.round(springPoint(i / steps, zeta, omega) * 10000) / 10000));
  return `linear(${pts.join(', ')})`;
}
export const EASE_SPRING = springEasing();
export const SOURCE_TTL = 600;
export const DUR = { spring: 560, grow: 340, shrink: 260, plainIn: 300, plainOut: 200, maskIn: 260, maskOut: 200, slideIn: 320, slideOut: 240, reduced: 150 };

/**
 * 从「来源 rect」映射到「目标最终 rect」所需的 translate / scale（作用在元素的 transform-origin = origin 上）。
 * 满足：origin 之外的点 P 经 translate·scale 后，目标 rect 的左上角落到来源 rect 的左上角，宽高按比例缩成来源大小。
 * scale 下限 MIN_SCALE，避免来源是几像素的点时缩成 0。
 */
export function growDelta(from: Rect, to: Rect, origin: Pt): { tx: number; ty: number; sx: number; sy: number } {
  const sx = Math.max(MIN_SCALE, to.width > 0 ? from.width / to.width : 1);
  const sy = Math.max(MIN_SCALE, to.height > 0 ? from.height / to.height : 1);
  return {
    tx: from.left - sx * to.left + (sx - 1) * origin.x,
    ty: from.top - sy * to.top + (sy - 1) * origin.y,
    sx,
    sy,
  };
}

export type SourceRec = { rect: Rect; el: Element; t: number };

/** 记录是否还能用：没记录 / 超过 ttl / 面积为 0 都算没有来源 */
export function pickSource(rec: SourceRec | null, now: number, ttl = SOURCE_TTL): SourceRec | null {
  if (!rec) return null;
  if (now - rec.t > ttl) return null;
  if (rec.rect.width < 1 || rec.rect.height < 1) return null;
  return rec;
}

/** 无来源分支的起止状态（纯数据，便于测试） */
export type PlainKind = 'scale' | 'slide-right' | 'slide-left';
export function plainFrame(kind: PlainKind): { translate: string; scale: string; opacity: number } {
  if (kind === 'slide-right') return { translate: '24px 0px', scale: '1 1', opacity: 0 };
  if (kind === 'slide-left') return { translate: '-24px 0px', scale: '1 1', opacity: 0 };
  return { translate: '0px 8px', scale: '0.96 0.96', opacity: 0 };
}

const CLICKABLE = 'button, [role="button"], a, .vue-flow__node, [data-grow-origin]';
let last: SourceRec | null = null;
let installed = false;

function record(target: EventTarget | null) {
  if (!(target instanceof Element)) return;
  const el = target.closest(CLICKABLE);
  if (!el) return;
  const r = el.getBoundingClientRect();
  last = { rect: { left: r.left, top: r.top, width: r.width, height: r.height }, el, t: performance.now() };
}

export function installGrowOrigin() {
  if (installed || typeof window === 'undefined') return;
  installed = true;
  window.addEventListener('pointerdown', (e) => record(e.target), true);
  window.addEventListener('keydown', (e) => { if (e.key === 'Enter' || e.key === ' ') record(e.target); }, true);
}

export type GrowOpts = {
  /** 窗口主体的选择器（Transition 根元素是遮罩时用）；省略 = 根元素本身就是窗口 */
  target?: string;
  /** 没有来源时的退路动画 */
  plain?: PlainKind;
  /** 允许把「更多菜单」里的按钮当来源（默认不允许：菜单一关，来源就没了） */
  allowMenu?: boolean;
  /** 入场用弹簧：冲过头一点再回弹到位（左右浮卡用） */
  spring?: boolean;
};

type State = { src: SourceRec | null; anims: Animation[] };
const states = new WeakMap<Element, State>();

const visible = (r: Rect) => r.width >= 1 && r.height >= 1 && r.left < window.innerWidth && r.top < window.innerHeight && r.left + r.width > 0 && r.top + r.height > 0;
const rectOf = (el: Element): Rect => { const r = el.getBoundingClientRect(); return { left: r.left, top: r.top, width: r.width, height: r.height }; };

function normT(v: string) { return !v || v === 'none' ? '0px 0px' : v; }
function normS(v: string) { return !v || v === 'none' ? '1 1' : v; }

/** 元素 transform-origin 在屏幕上的绝对坐标（用未受 transform 影响的布局位置，避免自带 transform 的图片算偏） */
function originOf(el: HTMLElement, natural: Rect): Pt {
  const cs = getComputedStyle(el);
  const [ox, oy] = cs.transformOrigin.split(' ').map((v) => parseFloat(v) || 0);
  let left = natural.left;
  let top = natural.top;
  if (cs.transform !== 'none' && el.offsetParent) {
    const pr = el.offsetParent.getBoundingClientRect();
    left = pr.left + el.offsetLeft;
    top = pr.top + el.offsetTop;
  }
  return { x: left + ox, y: top + oy };
}

function waitSized(el: Element, ms = 600): Promise<boolean> {
  return new Promise((resolve) => {
    const t0 = performance.now();
    const tick = () => {
      const r = el.getBoundingClientRect();
      if (r.width >= 2 && r.height >= 2) return resolve(true);
      if (performance.now() - t0 > ms || !el.isConnected) return resolve(false);
      requestAnimationFrame(tick);
    };
    tick();
  });
}

export function growHooks(opts: GrowOpts = {}) {
  installGrowOrigin();
  const reduced = useReducedMotion();
  const plain = opts.plain ?? 'scale';

  const stateOf = (el: Element) => { let s = states.get(el); if (!s) { s = { src: null, anims: [] }; states.set(el, s); } return s; };
  const winOf = (el: HTMLElement): HTMLElement => (opts.target ? (el.querySelector(opts.target) as HTMLElement | null) ?? el : el);
  const usable = (src: SourceRec | null, strict: boolean) => {
    if (!src) return null;
    if (!opts.allowMenu && src.el.closest('.menu')) return null;
    if (strict && (!src.el.isConnected || !visible(rectOf(src.el)))) return null;
    return src;
  };

  /** 取当前动画中的计算样式，打断时从这里起步；然后取消所有进行中的动画 */
  function takeover(el: HTMLElement, win: HTMLElement) {
    const s = stateOf(el);
    const running = s.anims.length > 0;
    const snap = {
      win: { translate: normT(getComputedStyle(win).translate), scale: normS(getComputedStyle(win).scale), opacity: getComputedStyle(win).opacity, radius: getComputedStyle(win).borderTopLeftRadius },
      root: getComputedStyle(el).opacity,
    };
    for (const a of s.anims) a.cancel();
    s.anims = [];
    return { running, snap, s };
  }

  function run(el: HTMLElement, s: State, node: Element, frames: Keyframe[], duration: number, easing: string, fill: FillMode, onFinish?: () => void) {
    const a = node.animate(frames, { duration, easing, fill });
    s.anims.push(a);
    if (onFinish) a.onfinish = onFinish;
    return a;
  }

  async function play(el: HTMLElement, done: () => void, entering: boolean) {
    const win = winOf(el);
    const hasMask = win !== el;
    const { running, snap, s } = takeover(el, win);
    let finished = false;
    const finish = () => {
      if (finished) return;
      finished = true;
      if (entering) { for (const a of s.anims) a.cancel(); s.anims = []; }
      done();
    };
    const fill: FillMode = entering ? 'backwards' : 'forwards';

    if (reduced.value) {
      run(el, s, el, [{ opacity: running ? Number(snap.root) : entering ? 0 : 1 }, { opacity: entering ? 1 : 0 }], DUR.reduced, 'linear', fill, finish);
      return;
    }

    // 遮罩：只淡入淡出背景色，不缩放；其余「装饰」子元素（顶栏、工具条）随后淡入
    if (hasMask) {
      const bg = getComputedStyle(el).backgroundColor;
      const kids = Array.from(el.children).filter((c) => c !== win && !c.contains(win) && !win.contains(c));
      run(el, s, el, entering ? [{ backgroundColor: 'transparent' }, { backgroundColor: bg }] : [{ backgroundColor: bg }, { backgroundColor: 'transparent' }], entering ? DUR.maskIn : DUR.maskOut, entering ? EASE_OUT : EASE_EXIT, fill);
      for (const k of kids) {
        run(el, s, k, entering ? [{ opacity: 0 }, { opacity: 0, offset: 0.35 }, { opacity: 1 }] : [{ opacity: 1 }, { opacity: 0 }], entering ? DUR.maskIn + 80 : DUR.maskOut, entering ? EASE_OUT : EASE_EXIT, fill);
      }
    }

    // 窗口主体自身的最终（自然）状态：动画已取消，直接量。目标还没尺寸（图片没加载完）时等一会儿
    if (opts.target && entering) await waitSized(win);
    const natural = rectOf(win);
    const radius = getComputedStyle(win).borderTopLeftRadius;

    const rec = entering ? usable(pickSource(last, performance.now()), false) : usable(s.src, true);
    if (entering) { s.src = rec; last = null; }
    let srcRect: Rect | null = null;
    let srcRadius = radius;
    if (rec) {
      const live = rec.el.isConnected ? rectOf(rec.el) : null;
      srcRect = live && visible(live) ? live : entering ? rec.rect : null;
      if (live) srcRadius = getComputedStyle(rec.el).borderTopLeftRadius;
    }

    const dur = (grow: number, shrink: number, plainIn: number, plainOut: number) => (srcRect ? (entering ? grow : shrink) : entering ? plainIn : plainOut);
    const easing = entering ? EASE_OUT : EASE_EXIT;

    if (srcRect && natural.width >= 1 && natural.height >= 1) {
      const d = growDelta(srcRect, natural, originOf(win, natural));
      const r = parseFloat(srcRadius) || 0;
      const small: Keyframe = { translate: `${d.tx}px ${d.ty}px`, scale: `${d.sx} ${d.sy}`, opacity: '0', borderRadius: `${r / d.sx}px / ${r / d.sy}px` };
      const big: Keyframe = { translate: '0px 0px', scale: '1 1', opacity: '1', borderRadius: radius };
      const cur: Keyframe = { translate: snap.win.translate, scale: snap.win.scale, opacity: snap.win.opacity, borderRadius: snap.win.radius };
      const t = entering ? (opts.spring ? DUR.spring : DUR.grow) : DUR.shrink;
      const frames: Keyframe[] = entering
        ? [running ? cur : small, { opacity: 1, offset: 0.35 }, big]
        : [running ? cur : big, { opacity: 1, offset: 0.6 }, small];
      run(el, s, win, frames, t, entering && opts.spring ? EASE_SPRING : easing, fill, finish);
      for (const k of Array.from(win.children)) {
        run(el, s, k, entering ? [{ opacity: 0 }, { opacity: 0, offset: 0.4 }, { opacity: 1 }] : [{ opacity: 1 }, { opacity: 0, offset: 0.35 }, { opacity: 0 }], t, easing, fill);
      }
      return;
    }

    // 无来源：scale(0.96)+上移 8px+淡入（侧边浮卡则从侧面 24px 滑入）
    const p = plainFrame(plain);
    const rest: Keyframe = { translate: '0px 0px', scale: '1 1', opacity: '1' };
    const gone: Keyframe = plain === 'scale' ? { translate: '0px 4px', scale: '0.98 0.98', opacity: '0' } : { ...p, opacity: '0' };
    const cur: Keyframe = { translate: snap.win.translate, scale: snap.win.scale, opacity: snap.win.opacity };
    const springIn = entering && !!opts.spring;
    const t = springIn ? DUR.spring : dur(0, 0, plain === 'scale' ? DUR.plainIn : DUR.slideIn, plain === 'scale' ? DUR.plainOut : DUR.slideOut);
    // 弹簧入场：从侧面 48px 外滑入，冲过头再回弹；透明度在前 30% 就到 1，不跟着弹
    const from: Keyframe = springIn && plain !== 'scale' ? { translate: plain === 'slide-right' ? '48px 0px' : '-48px 0px', scale: '1 1', opacity: '0' } : { ...p, opacity: '0' };
    run(el, s, win, entering ? [running ? cur : from, rest] : [running ? cur : rest, gone], t, springIn ? EASE_SPRING : easing, fill, finish);
  }

  return {
    onEnter(el: Element, done: () => void) { void play(el as HTMLElement, done, true); },
    onLeave(el: Element, done: () => void) { void play(el as HTMLElement, done, false); },
    onEnterCancelled(_el: Element) { /* 被离场接管：takeover 会取消并从当前状态起步 */ },
    onLeaveCancelled(_el: Element) { /* 同上 */ },
  };
}
