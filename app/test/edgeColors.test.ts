import { describe, expect, it } from 'vitest';
import { PAIR_PALETTE, PAIR_SPACING, buildEdges, buildGraph, inferReturnTargets, pairStyles } from '../src/renderer/src/lib/graph';
import type { Spec } from '../src/shared/api';

const mk = (links: unknown[], entries: unknown[] = []) => ({
  version: 1, module: { name: 'm', repo: '.', dir: 'd', prefix: 'P', entries },
  screens: ['A', 'B', 'C'].map((id) => ({ id, kind: 'form', draft: 'none', design: 'direct', apis: 'none' })),
  links,
}) as unknown as Spec;
const pos = { A: { x: 0, y: 0 }, B: { x: 400, y: 0 }, C: { x: 800, y: 0 } };

describe('同一对页面之间的连线配色 / 错开', () => {
  it('单条不着色', () => {
    const es = buildEdges(mk([{ from: 'A', trigger: 't', action: 'push', to: 'B' }]), pos);
    expect(es[0].data.color).toBeNull();
    expect(es[0].data.bend).toBe(0);
  });

  it('去和回：两种颜色，物理上在两侧', () => {
    const st = pairStyles([{ id: 'x', source: 'A', target: 'B' }, { id: 'y', source: 'B', target: 'A' }]);
    expect(st.get('x')!.color).toBe(PAIR_PALETTE[0]);
    expect(st.get('y')!.color).toBe(PAIR_PALETTE[1]);
    // 物理偏移 -14 / +14；反向的线取反
    expect(st.get('x')!.bend).toBe(-PAIR_SPACING / 2);
    expect(st.get('y')!.bend).toBe(-PAIR_SPACING / 2);
  });

  it('同向三条：三色、偏移 -28 / 0 / 28', () => {
    const items = [0, 1, 2].map((i) => ({ id: `e${i}`, source: 'A', target: 'B' }));
    const st = pairStyles(items);
    expect(items.map((it) => st.get(it.id)!.color)).toEqual(PAIR_PALETTE.slice(0, 3));
    expect(items.map((it) => st.get(it.id)!.bend)).toEqual([-PAIR_SPACING, 0, PAIR_SPACING]);
  });

  it('超过 5 条循环取色', () => {
    const items = Array.from({ length: 7 }, (_, i) => ({ id: `e${i}`, source: 'A', target: 'B' }));
    const st = pairStyles(items);
    expect(st.get('e5')!.color).toBe(PAIR_PALETTE[0]);
    expect(st.get('e6')!.color).toBe(PAIR_PALETTE[1]);
  });

  it('不同页面对互不影响；自环不参与', () => {
    const st = pairStyles([
      { id: 'a', source: 'A', target: 'B' }, { id: 'b', source: 'B', target: 'C' },
      { id: 'c', source: 'A', target: 'A' }, { id: 'd', source: 'A', target: 'A' },
    ]);
    expect(st.size).toBe(0);
  });

  it('入口边不参与；buildEdges 里去回两条都有色', () => {
    const spec = mk(
      [{ from: 'A', trigger: 't1', action: 'push', to: 'B' }, { from: 'B', trigger: 't2', action: 'pop', to: 'A' }],
      [{ from: '外部', trigger: '进入', to: 'A' }],
    );
    const es = buildEdges(spec, { ...pos, 'entry:0': { x: -300, y: 0 } });
    expect(es.find((e) => e.data.entry)!.data.color).toBeNull();
    const [go, back] = ['link:0', 'link:1'].map((id) => es.find((e) => e.id === id)!);
    expect(go.data.color).not.toBeNull();
    expect(back.data.color).not.toBe(go.data.color);
    expect(back.data.dashed).toBe(true);
  });

  it('束线不参与配色', () => {
    const spec = mk([
      { from: 'A', trigger: '确定', action: 'pop', to: 'C' },
      { from: 'B', trigger: '确定', action: 'pop', to: 'C' },
      { from: 'C', trigger: '去', action: 'push', to: 'A' },
    ]);
    const es = buildEdges(spec, pos);
    const bundle = es.find((e) => e.data.bundle);
    expect(bundle).toBeTruthy();
    expect(bundle!.data.color).toBeNull();
    expect(es.filter((e) => !e.data.bundle).every((e) => e.data.color === null)).toBe(true);
  });
});

describe('没写 to 的 pop / dismiss：推断返回线', () => {
  const inf = (links: unknown[]) => buildEdges(mk(links), pos).filter((e) => e.data.inferred);

  it('单个前驱：一条虚线回流，指回前驱；原连线下标', () => {
    const links = [{ from: 'A', trigger: 't', action: 'push', to: 'B' }, { from: 'B', trigger: '返回', action: 'pop' }];
    const es = inf(links);
    expect(es).toHaveLength(1);
    expect(es[0].source).toBe('B');
    expect(es[0].target).toBe('A');
    expect(es[0].data.ret).toBe(true);
    expect(es[0].data.dashed).toBe(true);
    expect(es[0].data.linkIndex).toBe(1);
  });

  it('两个前驱：两条，linkIndex 都指向原连线', () => {
    const es = inf([{ from: 'A', trigger: 't', action: 'push', to: 'B' }, { from: 'C', trigger: 't', action: 'push', to: 'B' }, { from: 'B', trigger: '返回', action: 'pop' }]);
    expect(es.map((e) => e.target).sort()).toEqual(['A', 'C']);
    expect(es.every((e) => e.data.linkIndex === 2)).toBe(true);
    expect(new Set(es.map((e) => e.id)).size).toBe(2);
  });

  it('无前驱：不画线', () => {
    expect(inf([{ from: 'B', trigger: '返回', action: 'pop' }])).toHaveLength(0);
  });

  it('有 to 的 pop 不受影响；stay 不推断', () => {
    const es = buildEdges(mk([{ from: 'A', trigger: 't', action: 'push', to: 'B' }, { from: 'B', trigger: 'x', action: 'pop', to: 'A' }, { from: 'B', trigger: 'y', action: 'stay' }]), pos);
    expect(es.filter((e) => e.data.inferred)).toHaveLength(0);
    expect(es.filter((e) => e.data.action === 'pop')).toHaveLength(1);
  });

  it('dismiss 看 present，不看 push', () => {
    expect(inf([{ from: 'A', trigger: 't', action: 'push', to: 'B' }, { from: 'B', trigger: 'x', action: 'dismiss' }])).toHaveLength(0);
    const es = inf([{ from: 'A', trigger: 't', action: 'present', to: 'B' }, { from: 'B', trigger: 'x', action: 'dismiss' }]);
    expect(es).toHaveLength(1);
    expect(es[0].target).toBe('A');
  });

  it('有前驱：卡片标签消失；无前驱：保留标签', () => {
    const opts = { findings: [], draftMissing: new Set<string>() };
    const chips = (links: unknown[]) => (buildGraph(mk(links), { nodes: {} } as never, opts).nodes.find((n) => n.id === 'B')!.data as { chips: unknown[] }).chips;
    expect(chips([{ from: 'A', trigger: 't', action: 'push', to: 'B' }, { from: 'B', trigger: '返回', action: 'pop' }])).toHaveLength(0);
    expect(chips([{ from: 'B', trigger: '返回', action: 'pop' }])).toHaveLength(1);
  });

  it('inferReturnTargets 排除自己、去重', () => {
    const ids = new Set(['A', 'B']);
    const links = [{ from: 'A', action: 'push', to: 'B' }, { from: 'A', action: 'push', to: 'B' }, { from: 'B', action: 'push', to: 'B' }];
    expect(inferReturnTargets(links, ids, { from: 'B', action: 'pop' })).toEqual(['A']);
  });
});
