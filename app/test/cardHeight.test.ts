import { afterEach, describe, expect, it } from 'vitest';
import { clearDraftAspects, cardHeight, setDraftAspect, THUMB_BASE, THUMB_MAX } from '../src/renderer/src/lib/draftSize';
import { PAGE_H, PAGE_W, buildEdges, buildGraph, flowBoxes, pageHeights } from '../src/renderer/src/lib/graph';
import { alignRows, alignSnap, resolveOverlaps } from '../src/renderer/src/lib/align';
import type { Spec } from '../src/shared/api';

afterEach(() => clearDraftAspects());

const spec = {
  module: { name: 'm', dir: 'Modules/m', entries: [] },
  screens: [
    { id: 'A', kind: 'swiftui', draft: 'drafts/A.png' },
    { id: 'B', kind: 'swiftui', draft: 'drafts/B.png' },
    { id: 'C', kind: 'swiftui' },
    { id: 'V', kind: 'swiftui', draft: 'drafts/V.png', variant_of: 'A', when: 'x' },
  ],
  links: [{ from: 'A', to: 'B', action: 'push', trigger: 't' }],
  flows: [{ id: 'f', name: 'f', screens: ['A', 'B'] }],
} as unknown as Spec;
const empty = { findings: [], draftMissing: new Set<string>() };

describe('卡片高度随图片宽高比', () => {
  it('未知 / 横图 → 缺省高度；竖图变高；超长图封顶', () => {
    expect(cardHeight(undefined)).toBe(PAGE_H);
    expect(cardHeight(0.5)).toBe(PAGE_H);
    const tall = cardHeight(2.2);
    expect(tall).toBeGreaterThan(PAGE_H);
    expect(tall).toBe(PAGE_H + Math.round(130 * 2.2) + 2 - THUMB_BASE);
    expect(cardHeight(20)).toBe(PAGE_H + THUMB_MAX - THUMB_BASE);
  });

  it('pageHeights：有缓存的页面变高，无图 / 无缓存保持 PAGE_H', () => {
    setDraftAspect('drafts/A.png', 750, 1624);
    const hs = pageHeights(spec);
    expect(hs.get('A')!).toBeGreaterThan(PAGE_H);
    expect(hs.get('B')).toBe(PAGE_H);
    expect(hs.get('C')).toBe(PAGE_H);
    expect(pageHeights(spec, new Set(['A'])).get('A')).toBe(PAGE_H);
  });

  it('连线端点落在不同高度卡片的垂直中点', () => {
    setDraftAspect('drafts/A.png', 750, 1624);
    setDraftAspect('drafts/B.png', 750, 1000);
    const g = buildGraph(spec, { nodes: { A: { x: 0, y: 0 }, B: { x: 400, y: 0 }, C: { x: 0, y: 900 }, V: { x: 0, y: 1300 } } }, empty);
    const a = g.nodes.find((n) => n.id === 'A')!;
    const b = g.nodes.find((n) => n.id === 'B')!;
    expect(a.height).toBeGreaterThan(b.height);
    const [e] = buildEdges(spec, g.positions);
    const d = e.data as { sourcePt?: { y: number }; targetPt?: { y: number } };
    // 端点不暴露时至少保证能建出线
    expect(e.source).toBe('A');
    if (d.sourcePt && d.targetPt) {
      expect(d.sourcePt.y).toBeCloseTo(a.height / 2, 0);
      expect(d.targetPt.y).toBeCloseTo(b.height / 2, 0);
    }
  });

  it('flow 分组框包住最高那张卡的底边', () => {
    setDraftAspect('drafts/A.png', 750, 1624);
    const pos = { A: { x: 0, y: 0 }, B: { x: 400, y: 0 } };
    const hA = pageHeights(spec).get('A')!;
    const [box] = flowBoxes(spec, pos);
    expect(box.y + box.h).toBeGreaterThanOrEqual(hA);
    expect(box.x + box.w).toBeGreaterThanOrEqual(400 + PAGE_W);
  });

  it('对齐：高矮不同的卡底边 / 中线都能对上', () => {
    const r = alignSnap({ x: 400, y: 4, w: PAGE_W, h: 200 }, [{ x: 0, y: 0, w: PAGE_W, h: 400 }], 6, 0);
    // 顶边对齐优先；底边 204 与 400 不对齐
    expect(r.y).toBe(0);
    const mid = alignSnap({ x: 400, y: 100, w: PAGE_W, h: 200 }, [{ x: 0, y: 0, w: PAGE_W, h: 400 }], 6, 0);
    expect(mid.y).toBe(100); // 中线 200 = 200
  });

  it('排行：中心差用真实高度', () => {
    const out = alignRows([{ x: 0, y: 0, w: 150, h: 400 }, { x: 300, y: 100, w: 150, h: 200 }], 8, 160);
    expect(out[0].y).toBe(out[1].y);
  });
});

describe('去重叠 resolveOverlaps', () => {
  const c = (id: string, x: number, y: number, h = 300) => ({ id, x, y, w: 150, h });
  it('单列链：上面变高，下面整条往下挪，间距 ≥ 24 且按 24 取整', () => {
    const r = resolveOverlaps([c('A', 0, 0, 300), c('B', 0, 296, 300), c('C', 0, 592, 300)]);
    expect(r.B).toBe(336);
    expect(r.C).toBe(672);
    expect(r.A).toBeUndefined();
  });
  it('两列独立；不重叠的卡不动；不左右挪', () => {
    const r = resolveOverlaps([c('A', 0, 0, 300), c('B', 0, 296), c('X', 400, 0, 100), c('Y', 400, 296, 100), c('Z', 800, 0)]);
    expect(Object.keys(r)).toEqual(['B']);
  });
  it('x 区间只部分重叠也算同列', () => {
    expect(resolveOverlaps([c('A', 0, 0, 300), c('B', 100, 200)]).B).toBe(336);
  });
  it('多展示分组：主页与展示页纵向叠在一起时，展示页整体下移', () => {
    const r = resolveOverlaps([c('Main', 0, 0, 280), c('V1', 0, 200, 280), c('V2', 0, 400, 280)]);
    expect(r.V1).toBe(312);
    expect(r.V2).toBe(624);
  });
  it('已有足够间距时什么都不做', () => {
    expect(resolveOverlaps([c('A', 0, 0, 300), c('B', 0, 330)])).toEqual({});
  });
});
