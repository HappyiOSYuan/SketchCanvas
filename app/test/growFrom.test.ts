import { describe, expect, it } from 'vitest';
import { DUR, MIN_SCALE, growDelta, pickSource, plainFrame } from '../src/renderer/src/lib/growFrom';

describe('growDelta', () => {
  it('来源比目标小：scale 为宽高比，左上角落到来源左上角（origin = 目标左上角）', () => {
    const to = { left: 400, top: 100, width: 400, height: 600 };
    const from = { left: 50, top: 20, width: 100, height: 60 };
    const d = growDelta(from, to, { x: 400, y: 100 });
    expect(d.sx).toBeCloseTo(0.25);
    expect(d.sy).toBeCloseTo(0.1);
    expect(d.tx).toBeCloseTo(50 - 400);
    expect(d.ty).toBeCloseTo(20 - 100);
  });
  it('变换后目标左上角、右下角分别对上来源的左上角、右下角（任意 origin）', () => {
    const to = { left: 300, top: 80, width: 520, height: 700 };
    const from = { left: 40, top: 500, width: 130, height: 44 };
    const o = { x: 560, y: 430 }; // 居中 origin
    const d = growDelta(from, to, o);
    const map = (x: number, y: number) => ({ x: o.x + d.tx + d.sx * (x - o.x), y: o.y + d.ty + d.sy * (y - o.y) });
    const tl = map(to.left, to.top);
    const br = map(to.left + to.width, to.top + to.height);
    expect(tl.x).toBeCloseTo(from.left); expect(tl.y).toBeCloseTo(from.top);
    expect(br.x).toBeCloseTo(from.left + from.width); expect(br.y).toBeCloseTo(from.top + from.height);
  });
  it('scale 有下限，来源是个点也不会缩成 0', () => {
    const d = growDelta({ left: 10, top: 10, width: 1, height: 1 }, { left: 0, top: 0, width: 1000, height: 800 }, { x: 0, y: 0 });
    expect(d.sx).toBe(MIN_SCALE);
    expect(d.sy).toBe(MIN_SCALE);
  });
  it('目标宽高为 0 时不产生 NaN', () => {
    const d = growDelta({ left: 0, top: 0, width: 50, height: 50 }, { left: 0, top: 0, width: 0, height: 0 }, { x: 0, y: 0 });
    expect(Number.isFinite(d.sx + d.sy + d.tx + d.ty)).toBe(true);
  });
});

describe('pickSource', () => {
  const el = {} as Element;
  const rec = { rect: { left: 1, top: 1, width: 80, height: 30 }, el, t: 1000 };
  it('600ms 内可用', () => { expect(pickSource(rec, 1500)).toBe(rec); });
  it('超时 / 没记录 / 面积为 0 → 无来源', () => {
    expect(pickSource(rec, 1700)).toBeNull();
    expect(pickSource(null, 1)).toBeNull();
    expect(pickSource({ ...rec, rect: { left: 0, top: 0, width: 0, height: 10 } }, 1100)).toBeNull();
  });
});

describe('无来源分支', () => {
  it('默认 scale(0.96) + 下移 8px + 透明起步', () => {
    expect(plainFrame('scale')).toEqual({ translate: '0px 8px', scale: '0.96 0.96', opacity: 0 });
  });
  it('侧边浮卡从侧面 24px 滑入', () => {
    expect(plainFrame('slide-right').translate).toBe('24px 0px');
    expect(plainFrame('slide-left').translate).toBe('-24px 0px');
  });
  it('时长：入场 320ms / 离场 240ms（浮卡），离场短于入场', () => {
    expect(DUR.slideIn).toBe(320); expect(DUR.slideOut).toBe(240);
    expect(DUR.shrink).toBeLessThan(DUR.grow);
  });
});

describe('弹簧缓动', () => {
  it('从 0 出发、冲过头 5–10%、最后落在 1', async () => {
    const { springPoint, springEasing } = await import('../src/renderer/src/lib/growFrom');
    expect(springPoint(0)).toBeCloseTo(0, 6);
    let peak = 0;
    for (let i = 0; i <= 200; i++) peak = Math.max(peak, springPoint(i / 200));
    expect(peak).toBeGreaterThan(1.05);
    expect(peak).toBeLessThan(1.1);
    expect(Math.abs(springPoint(1) - 1)).toBeLessThan(0.01);
    expect(springEasing()).toMatch(/^linear\(0, .*, 1\)$/);
  });
});
