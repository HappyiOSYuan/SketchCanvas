import { existsSync, readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { parse } from 'yaml';
import { describe, expect, it } from 'vitest';
import { PAGE_H, PAGE_W, buildEdges, buildGraph, flowBoxes, rectsOverlap } from '../src/renderer/src/lib/graph';
import type { Rect } from '../src/renderer/src/lib/graph';
import { summarizeReadiness } from '../src/renderer/src/lib/readiness';
import type { Spec } from '../src/shared/api';

// 本地样例包（不进公开仓库）；目录不存在时整组跳过
const SAMPLE = resolve(__dirname, '../../examples/_private/spec.yaml');
const HAS = existsSync(SAMPLE);
const spec = (HAS ? parse(readFileSync(SAMPLE, 'utf8')) : { screens: [], links: [] }) as Spec;
const empty = { findings: [], draftMissing: new Set<string>() };

describe.skipIf(!HAS)('dagre 布局（11 页）', () => {
  const g = buildGraph(spec, { nodes: {} }, empty);
  const rects = g.nodes.map((n) => ({ id: n.id, x: n.position.x, y: n.position.y, w: n.width, h: n.height }));

  it('11 页 + 1 个入口，全部有坐标', () => {
    expect(g.nodes.filter((n) => n.type === 'page')).toHaveLength(12 - 1);
    expect(g.nodes.filter((n) => n.type === 'entry')).toHaveLength(1);
    for (const n of g.nodes) expect(Number.isFinite(n.position.x) && Number.isFinite(n.position.y)).toBe(true);
  });

  it('任意两张卡都不重叠（含 16px 间距）', () => {
    for (let i = 0; i < rects.length; i++) {
      for (let j = i + 1; j < rects.length; j++) {
        expect(rectsOverlap(rects[i], rects[j], 16), `${rects[i].id} 与 ${rects[j].id}`).toBe(false);
      }
    }
  });

  it('入口在最左一列；已保存的位置优先于自动排', () => {
    const entry = rects.find((r) => r.id === 'entry:0')!;
    expect(Math.min(...rects.map((r) => r.x))).toBe(entry.x);
    const moved = buildGraph(spec, { nodes: { MainInput: { x: 1234, y: -50 } } }, empty);
    expect(moved.nodes.find((n) => n.id === 'MainInput')!.position).toEqual({ x: 1234, y: -50 });
    expect(moved.nodes.find((n) => n.id === 'CategoryList')!.position).toEqual(g.nodes.find((n) => n.id === 'CategoryList')!.position);
  });

  it('连线：每条带目标页的 link 一条边；popTo 是虚线；stay 不画边而成为卡上的标记', () => {
    const withTo = (spec.links ?? []).filter((l) => l.to && l.from !== l.to);
    // 同目标、同动作的 popTo / pop 汇成一条合并线：边数 = link 数 - 并入合并线的条数 + 合并线数
    const bundles = g.edges.filter((e) => e.data.bundle);
    const merged = bundles.reduce((n, e) => n + e.data.bundle!.items.length, 0);
    expect(g.edges.filter((e) => !e.data.entry)).toHaveLength(withTo.length - merged + bundles.length);
    expect(g.edges.filter((e) => e.data.action === 'popTo').every((e) => e.data.dashed)).toBe(true);
    const main = g.nodes.find((n) => n.id === 'MainInput')!;
    expect((main.data as { chips: unknown[] }).chips).toHaveLength(2);
    const e = g.edges.find((x) => x.id === 'link:8')!;
    expect(e.data.label).toBe('数量失焦 · page=W39 · push');
  });

  it('向左的边走左右反向的出入口；拖动后重算', () => {
    const back = g.edges.find((e) => e.data.action === 'popTo' && e.source === 'MainInput' && e.target === 'CategoryList')!;
    expect(back.sourceHandle).toBe('s-left');
    const flipped = buildEdges(spec, { ...g.positions, MainInput: { x: -2000, y: 0 } });
    expect(flipped.find((e) => e.id === back.id)!.sourceHandle).toBe('s-right');
  });

  it('flow 分组框完整包住成员页面', () => {
    const [box] = flowBoxes(spec, g.positions);
    const b: Rect = { x: box.x, y: box.y, w: box.w, h: box.h };
    for (const id of spec.flows![0].screens) {
      const p = g.positions[id];
      expect(p.x >= b.x && p.y >= b.y && p.x + PAGE_W <= b.x + b.w && p.y + PAGE_H <= b.y + b.h).toBe(true);
    }
  });
});

describe.skipIf(!HAS)('就绪汇总', () => {
  const f = (id: string, level: 'error' | 'warn' | 'info', screen?: string) => ({ id, level, message: `${id}${screen ?? ''}`, ...(screen ? { screen } : {}) });
  it('code / accept 门取比上一道门多出的 error，info 不显示', () => {
    const r = summarizeReadiness(
      { design: [f('S01', 'warn', 'B'), f('S02', 'error', 'A'), f('S01', 'info', 'A')], code: [f('S02', 'error', 'A'), f('S05', 'error', 'A'), f('S06', 'error', 'B')], accept: [f('S02', 'error', 'A'), f('S05', 'error', 'A'), f('S06', 'error', 'B'), f('S08', 'error')] },
      ['A', 'B'],
    );
    expect([r.designErrors, r.designWarns, r.codeExtra, r.acceptExtra]).toEqual([1, 1, 2, 1]);
    expect(r.groups.map((g) => [g.screen, g.items.length])).toEqual([['A', 1], ['B', 1]]);
  });
});

describe.skipIf(!HAS)('返回线：合并与标签', () => {
  const g = buildGraph(spec, { nodes: {} }, empty);
  const bundles = g.edges.filter((e) => e.data.bundle);
  const rects = g.nodes.map((n) => ({ id: n.id, x: n.position.x, y: n.position.y, w: n.width, h: n.height }));

  it('≥2 个不同起点指向同一目标的 popTo 合成一条，标签「<触发> popTo ×N」，明细在 bundle.items', () => {
    expect(bundles.length).toBeGreaterThan(0);
    for (const b of bundles) {
      expect(b.id.startsWith('bundle:')).toBe(true);
      expect(b.data.ret).toBe(true);
      const n = b.data.bundle!.items.length;
      expect(b.data.label).toMatch(new RegExp(`×${n}$`));
      expect(new Set(b.data.bundle!.items.map((i) => i.from)).size).toBeGreaterThanOrEqual(2);
      expect(b.data.bundle!.extraSources.length).toBe(new Set(b.data.bundle!.items.map((i) => i.from)).size - 1);
    }
  });

  it('并入合并线的 link 不再各自一条边', () => {
    const inBundle = new Set(bundles.flatMap((b) => b.data.bundle!.items.map((i) => i.linkIndex)));
    for (const e of g.edges) if (!e.data.bundle && e.data.linkIndex !== undefined) expect(inBundle.has(e.data.linkIndex as number)).toBe(false);
  });

  it('popTo / pop / dismiss 都是返回线；向前的 push 不是', () => {
    for (const e of g.edges) if (['popTo', 'pop', 'dismiss'].includes(e.data.action)) expect(e.data.ret).toBe(true);
    const fwd = g.edges.find((e) => e.id === 'link:8')!;
    expect(fwd.data.ret).toBe(false);
  });

  it('默认显示标签的边（非返回线）：标签不压住别的卡片', () => {
    let bad = 0;
    for (const e of g.edges.filter((x) => !x.data.ret && x.data.labelRect)) {
      const box = e.data.labelRect!;
      for (const r of rects) if (r.id !== e.source && r.id !== e.target && rectsOverlap(box, r, 0)) bad++;
    }
    expect(bad).toBe(0);
  });
});

describe('多种展示：分组框与卡片数据', () => {
  const spec = {
    version: 1,
    module: { name: 'm', repo: '/x', dir: 'd', prefix: 'P' },
    screens: [
      { id: 'A', kind: 'swiftui', draft: 'none' },
      { id: 'V1', variant_of: 'A', when: '已领够', draft: 'drafts/V1.png' },
      { id: 'V2', variant_of: 'A', when: '', draft: 'none' },
      { id: 'B', kind: 'swiftui', draft: 'none' },
      { id: 'Orphan', variant_of: 'Nope', when: 'x' },
    ],
    links: [{ from: 'B', trigger: 't', action: 'push', to: 'V1' }],
  } as unknown as Spec;
  const pos = { A: { x: 0, y: 0 }, V1: { x: 300, y: 40 }, V2: { x: 600, y: 0 }, B: { x: 0, y: 400 }, Orphan: { x: 900, y: 0 } };
  it('主页面 + 展示页圈成一个框，标签带种数；主页面不存在的不画', () => {
    const boxes = flowBoxes(spec, pos).filter((b) => b.kind === 'variants');
    expect(boxes).toHaveLength(1);
    expect(boxes[0]).toMatchObject({ id: 'variants:A', name: 'A', count: 3 });
    expect(boxes[0].x).toBeLessThan(0);
    expect(boxes[0].x + boxes[0].w).toBeGreaterThan(600 + PAGE_W);
    expect(boxes[0].y + boxes[0].h).toBeGreaterThan(40 + PAGE_H);
  });
  it('没有展示页时不出框；拖动后位置变了框跟着变', () => {
    expect(flowBoxes({ ...spec, screens: spec.screens.slice(0, 1) } as Spec, pos)).toEqual([]);
    const a = flowBoxes(spec, pos).find((b) => b.id === 'variants:A')!;
    const b = flowBoxes(spec, { ...pos, V2: { x: 900, y: 100 } }).find((x) => x.id === 'variants:A')!;
    expect(b.w).toBeGreaterThan(a.w);
  });
  it('卡片数据：展示页带 variant 标记，普通页为 null；连线可以指向展示页', () => {
    const g = buildGraph(spec, { nodes: {} }, { findings: [], draftMissing: new Set() });
    const d = (id: string) => (g.nodes.find((n) => n.id === id)!.data as { variant: { of: string; when: string } | null });
    expect(d('V1').variant).toEqual({ of: 'A', when: '已领够' });
    expect(d('A').variant).toBeNull();
    expect(g.edges.some((e) => e.target === 'V1')).toBe(true);
  });
});
