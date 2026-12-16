import { describe, expect, it } from 'vitest';
import { LABEL_H, curve, normalAt, nudgeLabel } from '../src/renderer/src/lib/geometry';
import { PAGE_H, PAGE_W, buildEdges } from '../src/renderer/src/lib/graph';
import { plainMessage } from '../src/renderer/src/lib/findings';
import type { Spec } from '../src/shared/api';

describe('标签避让', () => {
  it('normalAt 朝上', () => {
    const c = curve({ x: 0, y: 0 }, 'right', { x: 100, y: 0 }, 'left');
    const n = normalAt(c, 0.5);
    expect(n.y).toBeLessThan(0);
    expect(Math.abs(n.x)).toBeLessThan(1e-6);
  });

  it('压住卡就往上挪，挪开后不相交', () => {
    const card = { x: 0, y: 40, w: 150, h: 100 };
    const rect = { x: 120, y: 30, w: 70, h: LABEL_H };
    const r = nudgeLabel(rect, { x: 0, y: -1 }, [card]);
    expect(r.ok).toBe(true);
    expect(r.off.y).toBeLessThan(0);
    expect(r.rect.y + r.rect.h).toBeLessThanOrEqual(card.y);
  });

  it('最多挪 2 次，仍相交则 ok=false 且不偏移', () => {
    const card = { x: 0, y: -500, w: 500, h: 1000 };
    const r = nudgeLabel({ x: 10, y: 0, w: 70, h: LABEL_H }, { x: 0, y: -1 }, [card]);
    expect(r.ok).toBe(false);
    expect(r.off).toEqual({ x: 0, y: 0 });
  });

  it('两卡间距 100px：标签不压任何一张卡，或退成小圆点', () => {
    const spec = {
      version: 1, module: { name: 'm', repo: '.', dir: 'd', prefix: 'P' },
      screens: [
        { id: 'A', kind: 'form', draft: 'none', design: 'direct', apis: 'none' },
        { id: 'B', kind: 'form', draft: 'none', design: 'direct', apis: 'none' },
      ],
      links: [{ from: 'A', trigger: '行点击', action: 'push', to: 'B' }],
    } as unknown as Spec;
    const positions = { A: { x: 0, y: 0 }, B: { x: PAGE_W + 100, y: 0 } };
    const edges = buildEdges(spec, positions as any);
    const d = edges.find((e) => e.data.label)!.data;
    const cards = Object.values(positions).map((p) => ({ x: p.x, y: p.y, w: PAGE_W, h: PAGE_H }));
    const rect = d.labelRect!;
    const overlap = cards.some((k) => rect.x < k.x + k.w && k.x < rect.x + rect.w && rect.y < k.y + k.h && k.y < rect.y + rect.h);
    expect(overlap && !d.labelDot).toBe(false);
  });
});

describe('findings 大白话', () => {
  it('PageN / 已有代码', () => {
    expect(plainMessage({ id: 'S01', screen: 'Page1', message: 'Page1：页面还没起名（会成为类名 GFXPage1）' })).toContain('PageN');
    expect(plainMessage({ id: 'S01', message: 'module.dir Modules/x 已有代码：开工后新页面会建进这个已有模块，若是新模块请换目录或改 module.name' })).toContain('换个目录');
  });
});
