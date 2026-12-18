import { describe, expect, it } from 'vitest';
import { alignRows, alignSnap } from '../src/renderer/src/lib/align';

const o = { x: 500, y: 300, w: 200, h: 400 };
describe('alignSnap', () => {
  it('左边对左边', () => {
    const r = alignSnap({ x: 497, y: 1000, w: 130, h: 100 }, [o], 6, 24);
    expect(r.x).toBe(500);
    expect(r.guides.v.map((g) => g.x)).toEqual([500]);
  });
  it('右对右、中对中', () => {
    expect(alignSnap({ x: 604, y: 0, w: 100, h: 50 }, [o], 6, 24).x).toBe(600);
    expect(alignSnap({ x: 553, y: 0, w: 100, h: 50 }, [o], 6, 24).x).toBe(550);
  });
  it('上 / 中 / 下', () => {
    expect(alignSnap({ x: 0, y: 303, w: 50, h: 50 }, [o], 6, 24).y).toBe(300);
    expect(alignSnap({ x: 0, y: 475, w: 50, h: 50 }, [o], 6, 24).y).toBe(500 - 25 + 0);
    expect(alignSnap({ x: 0, y: 652, w: 50, h: 50 }, [o], 6, 24).y).toBe(650);
  });
  it('阈值外走网格，且无参考线', () => {
    const r = alignSnap({ x: 1013, y: 1031, w: 100, h: 100 }, [o], 6, 24);
    expect(r.x).toBe(1008);
    expect(r.y).toBe(1032);
    expect(r.guides).toEqual({ v: [], h: [] });
  });
  it('多条候选取最近', () => {
    const a = { x: 100, y: 0, w: 100, h: 100 };
    const b = { x: 104, y: 400, w: 100, h: 100 };
    expect(alignSnap({ x: 103, y: 200, w: 50, h: 50 }, [a, b], 6, 24).x).toBe(104);
  });
  it('guides 同位置去重，跨度覆盖所有节点', () => {
    const a = { x: 500, y: 0, w: 100, h: 100 };
    const b = { x: 500, y: 800, w: 100, h: 100 };
    const r = alignSnap({ x: 502, y: 300, w: 70, h: 100 }, [a, b], 6, 24);
    expect(r.guides.v).toEqual([{ x: 500, y0: 0, y1: 900 }]);
  });
});

describe('alignRows', () => {
  it('同一行顶边对齐并取整，间距至少 gap', () => {
    const r = alignRows([
      { x: 0, y: 103, w: 100, h: 200 },
      { x: 150, y: 97, w: 100, h: 200 },
      { x: 0, y: 700, w: 100, h: 200 },
    ], 24, 160);
    expect(r[0].y).toBe(r[1].y);
    expect(r[0].y % 24).toBe(0);
    expect(r[1].x - (r[0].x + 100)).toBeGreaterThanOrEqual(160);
    expect(r[1].x % 24).toBe(0);
    expect(r[2].y).toBe(696);
  });
});
