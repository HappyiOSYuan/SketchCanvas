import { describe, expect, it } from 'vitest';
import { cubicBezier, dealGaps, planDeal, poseAt, readingOrder, sampleCard, spring } from '../src/renderer/src/lib/dealIn';
import type { DealCard } from '../src/renderer/src/lib/dealIn';

const grid = (n: number, cols = 6): DealCard[] => Array.from({ length: n }, (_, i) => ({ id: `P${i}`, x: (i % cols) * 220, y: Math.floor(i / cols) * 260, w: 150, h: 176 }));

describe('readingOrder', () => {
  it('按行再按 x；同一行 y 差小于半卡高', () => {
    const cards: DealCard[] = [
      { id: 'c', x: 500, y: 10, w: 150, h: 176 },
      { id: 'a', x: 0, y: 0, w: 150, h: 176 },
      { id: 'd', x: 0, y: 300, w: 150, h: 176 },
      { id: 'b', x: 250, y: 40, w: 150, h: 176 },
    ];
    expect(readingOrder(cards).map((i) => cards[i].id)).toEqual(['a', 'b', 'c', 'd']);
  });
});

describe('dealGaps / cue', () => {
  it('间隔只减不增、始终为正', () => {
    for (const n of [3, 7, 18, 40, 60]) {
      const g = dealGaps(n);
      expect(g).toHaveLength(n - 1);
      for (let k = 0; k < g.length; k++) { expect(g[k]).toBeGreaterThan(0); if (k) expect(g[k]).toBeLessThanOrEqual(g[k - 1]); }
    }
  });
  it('cue 单调不减且首张在发牌起点', () => {
    for (const n of [3, 7, 18, 40]) {
      const p = planDeal(grid(n));
      expect(p.cues[0]).toBeCloseTo(p.tDeal);
      for (let d = 1; d < n; d++) expect(p.cues[d]).toBeGreaterThan(p.cues[d - 1]);
    }
  });
});

describe('planDeal 时长上限', () => {
  it('N=7/18/40：落摞 ≤450、发牌 ≤700、总长 ≤ 1.5s / 1.6s', () => {
    for (const [n, cap] of [[3, 1500], [7, 1500], [18, 1500], [40, 1600]] as const) {
      const p = planDeal(grid(n));
      expect(p.tStack).toBeLessThanOrEqual(450);
      expect(p.total - p.tDeal).toBeLessThanOrEqual(700 + 1e-6);
      expect(p.total).toBeLessThanOrEqual(cap - 200); // 另留 200ms 连线淡入
      expect(Number.isFinite(p.total)).toBe(true);
    }
  });
  it('摞中心 = 包围盒中心；摞顶（发牌序 0）是阅读序第一张', () => {
    const cards = grid(6);
    const p = planDeal(cards);
    expect(p.stack).toEqual({ x: (0 + 5 * 220 + 150) / 2, y: 176 / 2 });
    expect(p.order[0]).toBe(0);
  });
});

describe('poseAt / sampleCard', () => {
  it('起点不可见、终点回到原位（无位移、无旋转、scale 1）', () => {
    const p = planDeal(grid(7));
    for (let d = 0; d < 7; d++) {
      expect(poseAt(p, d, 0).opacity).toBe(0);
      const e = poseAt(p, d, p.total);
      expect(e.tx).toBeCloseTo(0); expect(e.ty).toBeCloseTo(0); expect(e.rot).toBeCloseTo(0);
      expect(e.scale).toBeCloseTo(1); expect(e.opacity).toBe(1);
    }
  });
  it('落摞结束时所有卡都在摞中心附近（只差随机横偏）', () => {
    const cards = grid(7);
    const p = planDeal(cards);
    for (let d = 0; d < 7; d++) {
      const q = poseAt(p, d, p.tStack);
      const b = p.base[p.order[d]];
      expect(Math.abs(q.tx - b.x)).toBeLessThanOrEqual(11.5);
      expect(Math.abs(q.ty - b.y)).toBeLessThan(6);
    }
  });
  it('发牌中的卡 z 最高；全程无 NaN；关键帧 offset 递增在 0..1', () => {
    for (const n of [3, 18, 40]) {
      const p = planDeal(grid(n));
      const mid = poseAt(p, 1, (p.cues[1] + p.cues[2]) / 2);
      expect(mid.z).toBeGreaterThan(2000);
      for (const d of [0, n - 1]) {
        const fr = sampleCard(p, d);
        expect(fr[0].offset).toBe(0); expect(fr[fr.length - 1].offset).toBe(1);
        for (let k = 0; k < fr.length; k++) {
          expect(fr[k].transform).not.toMatch(/NaN|Infinity/);
          expect(Number.isFinite(fr[k].opacity + fr[k].zIndex)).toBe(true);
          if (k) expect(fr[k].offset).toBeGreaterThan(fr[k - 1].offset);
        }
      }
    }
  });
  it('飞行中 scale 峰值约 1.06', () => {
    const p = planDeal(grid(7));
    const peak = Math.max(...sampleCard(p, 3).map((f) => +/scale\(([\d.]+)\)/.exec(f.transform)![1]));
    expect(peak).toBeGreaterThan(1.05); expect(peak).toBeLessThan(1.075);
  });
});

describe('spring / cubicBezier', () => {
  it('spring 先过冲再收敛到 1', () => {
    expect(spring(0)).toBe(0);
    const peak = Math.max(...Array.from({ length: 100 }, (_, i) => spring(i / 100)));
    expect(peak).toBeGreaterThan(1.05);
    expect(spring(3)).toBeCloseTo(1, 3);
  });
  it('cubic-bezier(0.3,0,0.25,1.15) 端点 0/1 且中途过冲', () => {
    const f = cubicBezier(0.3, 0, 0.25, 1.15);
    expect(f(0)).toBe(0); expect(f(1)).toBe(1);
    expect(Math.max(...Array.from({ length: 99 }, (_, i) => f((i + 1) / 100)))).toBeGreaterThan(1.01);
  });
});
