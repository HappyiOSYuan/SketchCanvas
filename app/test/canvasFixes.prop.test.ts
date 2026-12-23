import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import { GRID, alignRows, groupRows, resolveOverlaps } from '../src/renderer/src/lib/align';
import { planDeal, poseAt, sampleCard } from '../src/renderer/src/lib/dealIn';
import { LABEL_H, nudgeLabel, rectsOverlap } from '../src/renderer/src/lib/geometry';
import { PAIR_PALETTE, pairStyles } from '../src/renderer/src/lib/graph';
import { MIN_SCALE, growDelta, springEasing } from '../src/renderer/src/lib/growFrom';
import { installImeGuard } from '../src/renderer/src/lib/ime';
import { autoLayout, layoutWithGrid } from '../src/renderer/src/lib/layout';
import { joinLines, splitNoteText } from '../src/renderer/src/lib/noteSplit';
import { entriesFromImage } from '../src/renderer/src/lib/notes';

const SEED = 20261222;
const int = (min: number, max: number) => fc.integer({ min, max });
const box = fc.record({ x: int(-800, 800), y: int(-800, 800), w: int(1, 400), h: int(1, 500) }, { noNullPrototype: true });

describe('输入法上屏期间不重复提交', () => {
  it('任意事件序列：组字中的回车 / 输入一个都不下传，每次上屏补一次 input', async () => {
    const event = fc.oneof(
      fc.record({ type: fc.constant('input'), isComposing: fc.boolean() }),
      fc.record({ type: fc.constant('keydown'), key: fc.constantFrom('Enter', 'Escape', 'a'), isComposing: fc.boolean(), keyCode: fc.constantFrom(13, 229) }),
      fc.record({ type: fc.constant('compositionend') }),
    );
    await fc.assert(fc.asyncProperty(fc.array(event, { maxLength: 20 }), async (events) => {
      const root = new EventTarget();
      const off = installImeGuard(root);
      const got: { type: string; isComposing?: boolean; keyCode?: number }[] = [];
      for (const t of ['input', 'keydown']) root.addEventListener(t, (e) => got.push(e as never));
      for (const { type, ...extra } of events) root.dispatchEvent(Object.assign(new Event(type, { bubbles: true }), extra));
      await Promise.resolve();
      off();
      const plain = events.filter((e) => !('isComposing' in e && e.isComposing) && !('keyCode' in e && e.keyCode === 229));
      expect(got.filter((e) => e.isComposing || e.keyCode === 229)).toEqual([]);
      expect(got.filter((e) => e.type === 'keydown')).toHaveLength(plain.filter((e) => e.type === 'keydown').length);
      expect(got.filter((e) => e.type === 'input')).toHaveLength(events.filter((e) => e.type === 'compositionend').length + events.filter((e) => e.type === 'input' && !('isComposing' in e && e.isComposing)).length);
    }), { seed: SEED, numRuns: 200 });
  });
});

describe('标签避让', () => {
  it('要么 ok 且不压任何卡（最多挪 2 次），要么原地不动且 ok=false', () => {
    fc.assert(fc.property(box, fc.double({ min: 0, max: Math.PI * 2, noNaN: true }), fc.array(box, { maxLength: 8 }), (r, a, obstacles) => {
      const n = { x: Math.cos(a), y: Math.sin(a) };
      const out = nudgeLabel(r, n, obstacles);
      const at = (k: number) => ({ ...r, x: r.x + n.x * LABEL_H * k, y: r.y + n.y * LABEL_H * k });
      const free = [0, 1, 2].filter((k) => !obstacles.some((o) => rectsOverlap(at(k), o, 3)));
      expect(out.ok).toBe(free.length > 0);
      const k = free[0] ?? 0;
      expect(out.rect.x).toBeCloseTo(at(k).x);
      expect(out.rect.y).toBeCloseTo(at(k).y);
      expect(Math.hypot(out.off.x, out.off.y)).toBeCloseTo(LABEL_H * k);
    }), { seed: SEED, numRuns: 500 });
  });
});

describe('卡变高后去重叠', () => {
  it('同列间距 ≥ gap；只往下挪、落在网格上；再跑一次不动', () => {
    fc.assert(fc.property(fc.array(box, { maxLength: 25 }), int(0, 60), fc.constantFrom(0, 8, GRID), (boxes, gap, grid) => {
      const cards = boxes.map((b, i) => ({ ...b, id: `c${i}` }));
      const moved = resolveOverlaps(cards, gap, grid);
      const after = cards.map((c) => ({ ...c, y: moved[c.id] ?? c.y }));
      for (const [i, a] of after.entries()) {
        expect(a.y).toBeGreaterThanOrEqual(cards[i].y);
        if (grid && a.id in moved) expect(Math.abs(a.y % grid)).toBe(0);
        for (const b of after.slice(i + 1)) {
          if (a.x < b.x + b.w && b.x < a.x + a.w) expect(Math.max(b.y - a.y - a.h, a.y - b.y - b.h)).toBeGreaterThanOrEqual(gap);
        }
      }
      expect(resolveOverlaps(after, gap, grid)).toEqual({});
    }), { seed: SEED, numRuns: 300 });
  });

  it('alignRows：同一行顶边相同、水平间距 ≥ gap，坐标在网格上', () => {
    fc.assert(fc.property(fc.array(box, { maxLength: 20 }), fc.constantFrom(8, GRID), int(0, 200), (boxes, grid, gap) => {
      const out = alignRows(boxes, grid, gap);
      expect(out).toHaveLength(boxes.length);
      for (const p of out) expect([Math.abs(p.x % grid), Math.abs(p.y % grid)]).toEqual([0, 0]);
      for (const row of groupRows(boxes)) {
        const sorted = [...row].sort((a, b) => boxes[a].x - boxes[b].x);
        sorted.forEach((i, k) => {
          expect(out[i].y).toBe(out[sorted[0]].y);
          if (k) expect(out[i].x - out[sorted[k - 1]].x - boxes[sorted[k - 1]].w).toBeGreaterThanOrEqual(gap);
        });
      }
    }), { seed: SEED, numRuns: 300 });
  });
});

describe('动画终点就是终态', () => {
  it('发牌：任意卡片组，结束时归位、不缩放、不透明；全程有限值', () => {
    fc.assert(fc.property(fc.array(box, { minLength: 2, maxLength: 60 }), fc.double({ min: 0, max: 1, noNaN: true }), (boxes, at) => {
      const plan = planDeal(boxes.map((b, i) => ({ ...b, id: `c${i}` })));
      for (let d = 0; d < plan.n; d++) {
        const end = poseAt(plan, d, plan.total);
        for (const [v, want] of [[end.tx, 0], [end.ty, 0], [end.rot, 0], [end.scale, 1], [end.opacity, 1]]) expect(v).toBeCloseTo(want, 6);
        const mid = poseAt(plan, d, at * plan.total);
        expect(Object.values(mid).every(Number.isFinite)).toBe(true);
        expect(mid.scale).toBeGreaterThanOrEqual(0.97);
      }
      expect(sampleCard(plan, 0).at(-1)).toMatchObject({ offset: 1, opacity: 1, transform: expect.stringMatching(/^translate\(-?0\.00px, -?0\.00px\) rotate\(-?0\.000deg\) scale\(1\.0000\)$/) });
    }), { seed: SEED, numRuns: 100 });
  });

  it('生长：缩放 ≥ 下限、无 NaN；不夹下限时落在来源矩形上；来源 = 目标时不动', () => {
    const r = fc.record({ left: int(-2000, 2000), top: int(-2000, 2000), width: int(0, 2000), height: int(0, 2000) }, { noNullPrototype: true });
    fc.assert(fc.property(r, r, int(-2000, 2000), int(-2000, 2000), (from, to, x, y) => {
      const d = growDelta(from, to, { x, y });
      expect(Object.values(d).every(Number.isFinite)).toBe(true);
      expect(Math.min(d.sx, d.sy)).toBeGreaterThanOrEqual(MIN_SCALE);
      expect(x + d.sx * (to.left - x) + d.tx).toBeCloseTo(from.left, 6);
      expect(y + d.sy * (to.top - y) + d.ty).toBeCloseTo(from.top, 6);
      if (to.width > 0 && to.height > 0 && to.width / from.width === 1 && to.height / from.height === 1) {
        const same = growDelta(to, to, { x, y });
        expect([same.tx, same.ty, same.sx, same.sy].map((v) => v + 0)).toEqual([0, 0, 1, 1]);
      }
    }), { seed: SEED, numRuns: 500 });
    fc.assert(fc.property(int(2, 80), (steps) => { expect(springEasing(steps).endsWith(', 1)')).toBe(true); }), { seed: SEED, numRuns: 100 });
  });
});

const lineText = fc.array(fc.constantFrom('30', '30.1 ', '29.6', '1、', '2. ', '1）', '——', ' ', 'F90', '归档', '说明', '31 '), { maxLength: 4 }).map((p) => p.join(''));
const ocrLines = fc.array(fc.record({ text: lineText, x: fc.double({ min: 0, max: 1, noNaN: true }), top: fc.double({ min: 0, max: 1, noNaN: true }), h: fc.double({ min: 0.01, max: 0.05, noNaN: true }) }), { maxLength: 14 });
const taken = fc.uniqueArray(fc.constantFrom('N1', 'N2', 'N3', '1', '2', '30', '30.1', '30.1-2', '29.6', '31'), { maxLength: 8 });

describe('说明图切条目', () => {
  it('id 唯一且避开已占用；文字一行不丢、顺序不变', () => {
    fc.assert(fc.property(ocrLines, taken, (lines, used) => {
      const out = splitNoteText(lines, { taken: used, fallbackPrefix: 'N' });
      const ids = out.map((e) => e.id);
      expect(new Set([...ids, ...used]).size).toBe(ids.length + used.length);
      expect(out.map((e) => e.text).join('\n')).toBe(joinLines(lines).join('\n'));
    }), { seed: SEED, numRuns: 500 });
  });

  it('没挂页面的说明图也一定进条目（识别不出字就建空条目）', () => {
    fc.assert(fc.property(fc.option(ocrLines), taken, fc.array(fc.constantFrom('A', 'B'), { maxLength: 2 }), (lines, used, screens) => {
      const out = entriesFromImage('drafts/n.png', lines, screens, used);
      expect(out.length).toBeGreaterThan(0);
      for (const n of out) {
        expect(used).not.toContain(n.id);
        expect(n).toMatchObject({ image: 'drafts/n.png', ocr: true });
        expect(n.screens).toEqual(screens.length ? screens : undefined);
      }
    }), { seed: SEED, numRuns: 300 });
  });
});

describe('同一对页面的多条线、自动布局', () => {
  const page = fc.constantFrom('A', 'B', 'C', 'D');
  it('同一对页面的线：物理偏移互不相同；颜色在调色板用完前不重复', () => {
    fc.assert(fc.property(fc.array(fc.tuple(page, page), { maxLength: 24 }), (pairs) => {
      const items = pairs.map(([source, target], i) => ({ id: `e${i}`, source, target }));
      const styles = pairStyles(items);
      const groups = new Map<string, typeof items>();
      for (const it of items) {
        const key = [it.source, it.target].sort().join();
        if (it.source !== it.target) groups.set(key, [...(groups.get(key) ?? []), it]);
      }
      for (const g of groups.values()) {
        if (g.length < 2) continue;
        const st = g.map((it) => styles.get(it.id)!);
        // 偏移相对行进方向；反向的线取反后才是画布上的位置
        expect(new Set(st.map((s, i) => (g[i].source < g[i].target ? s.bend : -s.bend))).size).toBe(g.length);
        expect(new Set(st.map((s) => s.color)).size).toBe(Math.min(g.length, PAIR_PALETTE.length));
      }
    }), { seed: SEED, numRuns: 300 });
  });

  it('任意图（环、自环、孤点、重边、指向不存在的页）：坐标有限，节点两两不重叠', () => {
    const graph = fc.array(fc.record({ w: int(40, 300), h: int(30, 540) }), { minLength: 1, maxLength: 12 }).chain((sizes) => fc.record({
      nodes: fc.constant(sizes.map((s, i) => ({ id: `n${i}`, ...s }))),
      edges: fc.array(fc.record({ from: int(0, sizes.length), to: int(0, sizes.length) }).map((e) => ({ from: `n${e.from}`, to: `n${e.to}` })), { maxLength: 20 }),
    }));
    fc.assert(fc.property(graph, ({ nodes, edges }) => {
      const connected = new Set(edges.filter((e) => e.from !== e.to).flatMap((e) => [e.from, e.to]));
      for (const pos of [autoLayout(nodes, edges), layoutWithGrid(nodes, edges, connected)]) {
        const rects = nodes.map((n) => ({ ...pos[n.id], w: n.w, h: n.h }));
        for (const [i, a] of rects.entries()) {
          expect(Number.isFinite(a.x) && Number.isFinite(a.y)).toBe(true);
          for (const b of rects.slice(i + 1)) expect(rectsOverlap(a, b, -1)).toBe(false);
        }
      }
    }), { seed: SEED, numRuns: 150 });
  });
});
