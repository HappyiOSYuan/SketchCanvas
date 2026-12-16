import { existsSync, mkdirSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { parse } from 'yaml';
import { describe, expect, it } from 'vitest';
import { parseApiDoc } from '../../spec-core/src/apidoc';
import { parseTests } from '../../spec-core/src/tests';
import { saveCopy } from '../src/main/copy';
import type { Spec } from '../src/shared/api';
import { apiUsage } from '../src/renderer/src/lib/apiList';
import { screenPorts } from '../src/renderer/src/lib/branches';
import { FAN_MIN, PAGE_H, PAGE_W, buildEdges, buildGraph, rectsOverlap } from '../src/renderer/src/lib/graph';
import { testRows } from '../src/renderer/src/lib/testMount';

const fixtures = resolve(__dirname, '../../spec-core/test/fixtures');
const doc = parseApiDoc(readFileSync(join(fixtures, 'api.md'), 'utf8'));
const empty = { findings: [], draftMissing: new Set<string>() };
const page = (id: string, extra: Record<string, unknown> = {}) => ({ id, kind: 'form', draft: 'none', design: 'direct', apis: 'none', ...extra });
const mk = (screens: unknown[], links: unknown[] = [], module: Record<string, unknown> = {}): Spec =>
  ({ version: 1, module: { name: 'X', repo: '.', dir: 'Modules/X', prefix: 'X', ...module }, screens, links }) as unknown as Spec;

describe('没连线的页面按网格排在主图右侧', () => {
  const ids = ['A', 'B', 'C', 'D', 'E', 'F', 'G', 'H', 'I'];
  const spec = mk(ids.map((i) => page(i)), [{ from: 'A', trigger: '点', action: 'push', to: 'B' }]);
  const g = buildGraph(spec, { nodes: {} }, empty);
  const pos = (id: string) => g.nodes.find((n) => n.id === id)!.position;

  it('每行 4 张，从左到右、从上到下', () => {
    const loose = ['C', 'D', 'E', 'F', 'G', 'H', 'I'];
    const xs = loose.map((i) => pos(i).x);
    expect(pos('C').y).toBe(pos('F').y);
    expect(pos('G').y).toBeGreaterThan(pos('C').y);
    expect(pos('G').x).toBe(pos('C').x);
    expect(xs.slice(0, 4)).toEqual([...xs.slice(0, 4)].sort((a, b) => a - b));
    expect(new Set(xs).size).toBe(4);
  });

  it('整块在连线页面（A、B）的右边，且所有卡片互不重叠', () => {
    const mainRight = Math.max(pos('A').x, pos('B').x) + PAGE_W;
    for (const i of ['C', 'D', 'E', 'F', 'G', 'H', 'I']) expect(pos(i).x).toBeGreaterThan(mainRight);
    const rects = g.nodes.map((n) => ({ x: n.position.x, y: n.position.y, w: n.width, h: n.height }));
    for (let i = 0; i < rects.length; i++) for (let j = i + 1; j < rects.length; j++) expect(rectsOverlap(rects[i], rects[j], 16)).toBe(false);
  });

  it('一条线都没有（day0）：全部进网格，不再排成一竖列', () => {
    const g0 = buildGraph(mk(ids.map((i) => page(i))), { nodes: {} }, empty);
    const xs = new Set(g0.nodes.map((n) => n.position.x));
    expect(xs.size).toBe(4);
    expect(Math.max(...g0.nodes.map((n) => n.position.y))).toBeGreaterThan(Math.min(...g0.nodes.map((n) => n.position.y)));
  });

  it('入口指向的页面算有连线；已保存的位置优先', () => {
    const s2 = mk([page('A'), page('B')], [], { entries: [{ from: 'X', trigger: '菜单', to: 'A', action: 'push' }] });
    const g2 = buildGraph(s2, { nodes: { B: { x: 5, y: 6 } } }, empty);
    expect(g2.nodes.find((n) => n.id === 'B')!.position).toEqual({ x: 5, y: 6 });
    const a = g2.nodes.find((n) => n.id === 'A')!.position;
    const entry = g2.nodes.find((n) => n.id === 'entry:0')!.position;
    expect(a.x).toBeGreaterThan(entry.x); // A 跟着入口走 dagre，不在网格里
  });
});

describe('子页满屏的灰色端口', () => {
  const screen = (apis: unknown[]) => page('S', { apis });
  const judge = { endpoint: 'judge.do', branches: ['page'] };

  it('完整列表：4 个取值（W39 / AK39 / BF2 / null）', () => {
    const s = screen([{ ...judge, ignore: [{ value: '*', reason: '整段交给主输入页' }] }]) as unknown as Spec['screens'][number];
    expect(screenPorts(s, [], doc).map((p) => p.value)).toEqual(['W39', 'AK39', 'BF2', 'null']);
  });

  it('有不带 field 的 ignore "*"：卡片上不出端口', () => {
    const s = screen([{ ...judge, ignore: [{ value: '*', reason: '整段交给主输入页' }] }]) as unknown as Spec['screens'][number];
    expect(screenPorts(s, [], doc, { card: true })).toEqual([]);
  });

  it('字段的全部取值都被忽略：不出端口；只忽略一部分：照常出端口', () => {
    const all = screen([{ ...judge, ignore: ['W39', 'AK39', 'BF2', 'null'].map((value) => ({ value, reason: 'r' })) }]) as unknown as Spec['screens'][number];
    expect(screenPorts(all, [], doc, { card: true })).toEqual([]);
    const some = screen([{ ...judge, ignore: [{ value: 'W39', reason: 'r' }] }]) as unknown as Spec['screens'][number];
    const ports = screenPorts(some, [], doc, { card: true });
    expect(ports).toHaveLength(4);
    expect(ports.find((p) => p.value === 'W39')!.state).toBe('ignored');
  });

  it('画布数据：子页卡片 ports 为空，起点页仍有端口', () => {
    const spec = mk([
      page('Main', { apis: [{ endpoint: 'judge.do', branches: ['page'] }] }),
      screen([{ ...judge, ignore: [{ value: '*', reason: 'r' }] }]),
    ].map((s) => ({ ...s, id: s.id === 'S' ? 'Sub' : s.id })));
    const g = buildGraph(spec, { nodes: {} }, { ...empty, doc });
    expect((g.nodes.find((n) => n.id === 'Sub')!.data as { ports: unknown[] }).ports).toHaveLength(0);
    expect((g.nodes.find((n) => n.id === 'Main')!.data as { ports: unknown[] }).ports).toHaveLength(4);
  });
});

describe('一个起点 ≥ 8 条出线', () => {
  const targets = Array.from({ length: 9 }, (_, i) => `T${i + 1}`);
  const spec = mk([page('Main'), ...targets.map((t) => page(t))], targets.map((t, i) => ({ from: 'Main', trigger: `选项 ${i + 1}`, when: `page=P${i + 1}`, action: 'push', to: t })));
  const g = buildGraph(spec, { nodes: {} }, empty);
  const es = g.edges.filter((e) => e.source === 'Main');

  it('出线点沿卡片高度等距展开，互不相同，且都落在卡片高度内', () => {
    expect(es.length).toBe(9);
    expect(es.every((e) => e.data.fanN === 9 && e.data.fanN >= FAN_MIN)).toBe(true);
    const dys = es.map((e) => e.data.fanDy).sort((a, b) => a - b);
    expect(new Set(dys).size).toBe(9);
    for (let i = 1; i < dys.length; i++) expect(dys[i] - dys[i - 1]).toBeGreaterThanOrEqual(10);
    expect(Math.max(...dys.map(Math.abs))).toBeLessThan(PAGE_H / 2);
  });

  it('标签奇偶交替落在曲线 36% / 64% 附近，标签互不重叠', () => {
    const ts = es.map((e) => e.data.labelT);
    expect(ts.some((t) => t < 0.5) && ts.some((t) => t > 0.5)).toBe(true);
    const rects = es.map((e) => e.data.labelRect!).filter(Boolean);
    expect(rects.length).toBe(9);
    for (let i = 0; i < rects.length; i++) for (let j = i + 1; j < rects.length; j++) expect(rectsOverlap(rects[i], rects[j], 0), `${i} 与 ${j}`).toBe(false);
  });

  it('少于 8 条不展开', () => {
    const small = mk([page('Main'), ...targets.slice(0, 3).map((t) => page(t))], targets.slice(0, 3).map((t) => ({ from: 'Main', trigger: '点', action: 'push', to: t })));
    const e3 = buildEdges(small, buildGraph(small, { nodes: {} }, empty).positions);
    expect(e3.every((e) => e.data.fanDy === 0)).toBe(true);
  });
});

describe('另存副本', () => {
  const tmp = () => mkdtempSync(join(tmpdir(), 'sa-copy-'));
  it('整包复制（含 drafts），写入内存里的 spec 和位置', () => {
    const src = tmp();
    mkdirSync(join(src, 'drafts'));
    writeFileSync(join(src, 'drafts', 'A.png'), 'png');
    writeFileSync(join(src, 'spec.yaml'), 'old');
    const dest = join(tmp(), 'copy');
    const r = saveCopy(src, dest, { nodes: { A: { x: 1, y: 2 } } }, 'version: 1\n');
    expect(r).toEqual({ ok: true, dir: dest });
    expect(readFileSync(join(dest, 'spec.yaml'), 'utf8')).toBe('version: 1\n');
    expect(readFileSync(join(dest, 'drafts', 'A.png'), 'utf8')).toBe('png');
    expect(JSON.parse(readFileSync(join(dest, 'canvas.json'), 'utf8')).nodes.A).toEqual({ x: 1, y: 2 });
    expect(readFileSync(join(src, 'spec.yaml'), 'utf8')).toBe('old');
  });
  it('目标已有 spec.yaml、或在原包里面：拒绝', () => {
    const src = tmp();
    const dest = tmp();
    writeFileSync(join(dest, 'spec.yaml'), 'x');
    expect(saveCopy(src, dest, { nodes: {} }, 't').ok).toBe(false);
    expect(saveCopy(src, join(src, 'inner'), { nodes: {} }, 't').ok).toBe(false);
  });
});

describe('「接口与清单」：引用关系与测试挂载', () => {
  it('接口条目被哪些页面引用；没人引用的为空', () => {
    const spec = mk([page('A', { apis: [{ ref: 2, endpoint: 'judge.do' }] }), page('B', { apis: [{ endpoint: 'getList.do' }] }), page('C', { apis: [{ endpoint: 'judge.do' }] })]);
    const u = apiUsage(doc, spec);
    expect(u.find((x) => x.entry.endpointName === 'judge.do')!.pages).toEqual(['A', 'C']);
    expect(u.find((x) => x.entry.endpointName === 'getList.do')!.pages).toEqual(['B']);
    expect(u.find((x) => x.entry.endpointName === 'rows.do')!.pages).toEqual([]);
    expect(apiUsage(null, spec)).toEqual([]);
  });

  it('测试条目：已挂 / 已跳过 / 程序猜测 / 没建议', () => {
    const items = parseTests(readFileSync(join(fixtures, 'tests.md'), 'utf8'));
    expect(items.length).toBeGreaterThan(1);
    const spec = mk([page('A', { tests: [items[0].id] }), page('B')], [], { tests_skip: [{ id: items[1].id, reason: '不做' }] });
    const rows = testRows(spec, items);
    expect(rows[0]).toMatchObject({ state: 'mounted', where: 'A' });
    expect(rows[1]).toMatchObject({ state: 'skipped', where: 'module' });
    for (const r of rows.slice(2)) expect(['suggested', 'unmounted']).toContain(r.state);
  });
});

describe('读取示例包', () => {
  const sample = resolve(__dirname, '../../examples/_private/spec.yaml');
  it.skipIf(!existsSync(sample))('示例 spec 的页面、连线条数与现有一致（回归）', () => {
    const spec = parse(readFileSync(sample, 'utf8')) as Spec;
    const g = buildGraph(spec, { nodes: {} }, empty);
    expect(g.nodes.filter((n) => n.type === 'page')).toHaveLength(11);
  });
});
