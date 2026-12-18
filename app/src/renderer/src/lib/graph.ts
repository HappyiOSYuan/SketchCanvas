import type { ApiDoc, CanvasFile, Finding, Spec } from '../../../shared/api';
import { portKeyOfLink, screenPorts } from './branches';
import type { PortInfo } from './branches';
import { LABEL_H, curve, labelWidth, normalAt, nudgeLabel, pathOf, pointAt } from './geometry';
import type { Curve, Pt, Side } from './geometry';
import { CARD_H, CARD_W, screenHeight } from './draftSize';
import { layoutWithGrid } from './layout';
import type { LayoutEdge, Positions } from './layout';

/** 卡宽固定；PAGE_H 是缺省卡高（没有草稿图 / 还没拿到图片尺寸时用），真实卡高见 pageHeights */
export const PAGE_W = CARD_W;
export const PAGE_H = CARD_H;
export const ENTRY_W = 184;
export const ENTRY_H = 60;
export const FLOW_PAD = 30;
export const FLOW_HEAD = 38;
/** 「多种展示」分组框：比流程框紧一圈，嵌在流程框里不重合 */
export const VARIANT_PAD = 16;
export const VARIANT_HEAD = 26;
/** 页面卡右侧分支端口：第一行距卡片顶、每行高度、离卡片右边缘的间距 */
export const PORT_TOP = 30;
export const PORT_H = 17;
export const PORT_GAP = 4;
/** 一个起点同侧出线达到这个数，出线点沿卡片高度等距展开 */
export const FAN_MIN = 8;
export const portWidth = (label: string) => Math.min(72, Math.max(30, label.length * 6.4 + 14));

export interface Chip { action: string; text: string }

export interface PageData {
  id: string;
  kind: string;
  apiCount: number;
  errors: number;
  warns: number;
  draftState: 'ok' | 'none' | 'missing';
  /** draft: none（用户声明本页无草稿图）；false 且 draftState 为 none = 还没有草稿图 */
  draftDeclaredNone: boolean;
  draftRel: string | null;
  /** screen.dir ≠ module.dir 时的目录末段 */
  dirTag: string | null;
  /** 没有目标页的连线（stay / pop / dismiss） */
  chips: Chip[];
  /** 声明了 branches 的取值端口（没声明就是空，卡片上不画端口） */
  ports: PortInfo[];
  /** kind 还是新建时的默认值、没确认过 */
  kindDefault: boolean;
  /** 工程里已有的页面：类名和是否要改；新建页面为 null */
  existing: { cls: string; modify: boolean } | null;
  /** 附图张数 */
  attachCount: number;
  /** 某页的另一种展示：主页面 id（还没选为空串）和 when；普通页为 null */
  variant: { of: string; when: string } | null;
  /** 卡片高度（随草稿图宽高比变化，见 draftSize.ts） */
  height: number;
}
export interface EntryData { from: string; trigger: string }

export interface GraphNode {
  id: string;
  type: 'page' | 'entry';
  position: { x: number; y: number };
  width: number;
  height: number;
  data: PageData | EntryData;
}

export interface EdgeData {
  label: string;
  dashed: boolean;
  conditional: boolean;
  action: string;
  /** 同一对页面之间第几条，用来把重叠的线错开 */
  lane: number;
  /** 同一对页面之间 ≥2 条线时分配的颜色；单独一条为 null（保持灰 / 条件蓝） */
  color: string | null;
  /** 曲线中点沿法线的偏移（画布像素，见 geometry.curve 的 bend）；单独一条为 0 */
  bend: number;
  /** 标签落在曲线上的位置（0–1），同一起点的出线交错摆放避免标签互撞 */
  labelT: number;
  /** 标签在画布坐标里的矩形（避让计算的结果，测试用）；没有标签时为 null */
  labelRect: Rect | null;
  /** 标签沿法线挪开后的偏移 */
  labelOff: { x: number; y: number };
  /** 挪不开：只显示小圆点，悬停 / 选中时才显示完整标签 */
  labelDot: boolean;
  entry: boolean;
  /** 回流线（popTo / pop / dismiss，或指向分层更靠前的页面）：默认不显示标签 */
  ret: boolean;
  /** 对应 spec.links 的下标；入口线和束线为 null */
  linkIndex: number | null;
  /** 多个起点以同一 action 回到同一目标时合成的束线 */
  bundle: BundleInfo | null;
  /** 没写 to 的 pop / dismiss，按「谁 push / present 进来」推断出的返回线 */
  inferred: boolean;
  /** 同一起点、同一侧的出线条数（≥ FAN_MIN 时出线点沿卡片高度展开） */
  fanN: number;
  /** 展开后这条线的出线点相对卡片中线的纵向偏移（没展开为 0） */
  fanDy: number;
  /** 同一对页面多条线：两端点各自的纵向错开（和 bend 同侧，免得端点和箭头挤在一点）；端口出线的起点为 0 */
  pairDyS: number;
  pairDyT: number;
}
export interface BundleInfo {
  items: { linkIndex: number; from: string; trigger: string; when: string }[];
  /** 除 source 之外的其他起点 */
  extraSources: string[];
}
export interface GraphEdge {
  id: string;
  source: string;
  target: string;
  sourceHandle: string;
  targetHandle: string;
  type: 'link';
  data: EdgeData;
}

export interface FlowBox {
  id: string; name: string; x: number; y: number; w: number; h: number;
  /** 'variants' = 主页面 + 它的各种展示的分组框（name 是主页面，count 是展示种数含主页面） */
  kind?: 'variants';
  count?: number;
}

/** 同一对页面之间多条线时按序取的颜色（超出循环） */
export const PAIR_PALETTE = ['#0066CC', '#7A5AF8', '#0E9384', '#DC6803', '#DD2590'];
export const PAIR_SPACING = 28;

export interface PairItem { id: string; source: string; target: string }
export interface PairStyle { color: string; bend: number; index: number; count: number }

/**
 * 按「无序页面对」给连线分组（A-B 与 B-A 同组）；组内 ≥2 条时按输入顺序分配颜色和法向偏移。
 * 偏移是相对「id 较小的页面 → 较大的页面」这一固定方向的物理位置，反向的线取反，
 * 所以去和回在两侧、不重叠。调用方只传普通连线（不含入口边、束线、自环）。
 */
export function pairStyles(items: PairItem[]): Map<string, PairStyle> {
  const groups = new Map<string, PairItem[]>();
  for (const it of items) {
    if (it.source === it.target) continue;
    const k = [it.source, it.target].sort().join('\u0000');
    groups.set(k, [...(groups.get(k) ?? []), it]);
  }
  const out = new Map<string, PairStyle>();
  for (const g of groups.values()) {
    if (g.length < 2) continue;
    g.forEach((it, i) => {
      const physical = (i - (g.length - 1) / 2) * PAIR_SPACING;
      out.set(it.id, { color: PAIR_PALETTE[i % PAIR_PALETTE.length], bend: it.source < it.target ? physical : -physical, index: i, count: g.length });
    });
  }
  return out;
}

const RETURN_ACTIONS = new Set(['popTo', 'pop', 'dismiss']);
/** 没写 to 的 pop / dismiss：推断返回目标 = 以 push（pop）/ present（dismiss）进入本页的起点页（去重，排除自己） */
export function inferReturnTargets(links: unknown[], ids: Set<string>, l: { from: string; to?: unknown; action: string }): string[] {
  const fwd = l.action === 'pop' ? 'push' : l.action === 'dismiss' ? 'present' : null;
  if (!fwd || (typeof l.to === 'string' && ids.has(l.to))) return [];
  const out: string[] = [];
  for (const x of links) {
    if (!isObj(x) || x.action !== fwd || x.to !== l.from || typeof x.from !== 'string' || x.from === l.from || !ids.has(x.from)) continue;
    if (!out.includes(x.from)) out.push(x.from);
  }
  return out;
}
const isObj = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v);
const arr = <T>(v: unknown): T[] => (Array.isArray(v) ? (v as T[]) : []);

export const entryNodeId = (i: number) => `entry:${i}`;
export const linkLabel = (l: { trigger?: string; when?: string; action?: string }) =>
  [l.trigger, l.when, l.action].filter((x) => typeof x === 'string' && x.trim() !== '').join(' · ');
export const lastSegment = (p: string) => p.split('/').filter(Boolean).pop() ?? p;

/**
 * 只留「往更深一层走」的边交给 dagre：从入口按 push / present 广度优先定层，
 * 指回上游的边（继续选择、popTo 等）和同层横边不参与分层，否则环会把页面排乱。
 */
export function layerDepth(nodeIds: string[], roots: string[], edges: LayoutEdge[]): Map<string, number> {
  const out = new Map<string, string[]>();
  for (const e of edges) out.set(e.from, [...(out.get(e.from) ?? []), e.to]);
  const depth = new Map<string, number>();
  const walk = (seed: string) => {
    depth.set(seed, 0);
    const q = [seed];
    while (q.length) {
      const n = q.shift()!;
      for (const t of out.get(n) ?? []) if (!depth.has(t)) { depth.set(t, depth.get(n)! + 1); q.push(t); }
    }
  };
  for (const r of roots) if (!depth.has(r)) walk(r);
  const hasIn = new Set(edges.map((e) => e.to));
  for (const id of nodeIds) if (!depth.has(id) && !hasIn.has(id)) walk(id);
  for (const id of nodeIds) if (!depth.has(id)) walk(id);
  return depth;
}

export function layerEdges(nodeIds: string[], roots: string[], edges: LayoutEdge[]): LayoutEdge[] {
  const depth = layerDepth(nodeIds, roots, edges);
  const seen = new Set<string>();
  return edges.filter((e) => {
    const k = `${e.from}>${e.to}`;
    if (seen.has(k) || (depth.get(e.to) ?? 0) <= (depth.get(e.from) ?? 0)) return false;
    seen.add(k);
    return true;
  });
}

/** 分层用的前进边：入口 → 目标页，以及 push / present / replace_root 的连线。 */
function forwardEdges(spec: Spec): { nodeIds: string[]; roots: string[]; edges: LayoutEdge[] } {
  const screens = arr<Spec['screens'][number]>(spec.screens).filter((s) => isObj(s) && typeof s.id === 'string');
  const ids = new Set(screens.map((s) => s.id));
  const links = arr<NonNullable<Spec['links']>[number]>(spec.links).filter(isObj);
  const entries = arr<NonNullable<Spec['module']['entries']>[number]>(spec.module?.entries).filter(isObj);
  const roots = entries.map((_, i) => entryNodeId(i));
  const edges: LayoutEdge[] = [
    ...entries.map((e, i) => ({ from: entryNodeId(i), to: e.to })).filter((e) => ids.has(e.to)),
    ...links.filter((l) => ['push', 'present', 'replace_root'].includes(l.action) && ids.has(l.from) && typeof l.to === 'string' && ids.has(l.to) && l.from !== l.to).map((l) => ({ from: l.from, to: l.to as string })),
  ];
  return { nodeIds: [...screens.map((s) => s.id), ...roots], roots, edges };
}

export interface BuildOptions {
  /** 设计门 findings（取页面角标） */
  findings: Finding[];
  draftMissing: Set<string>;
  /** 接口文档（算分支端口的取值）；没有就不画端口 */
  doc?: ApiDoc | null;
  /** 还没确认过 kind 的页面 */
  kindDefault?: Set<string>;
}

export interface Graph {
  nodes: GraphNode[];
  edges: GraphEdge[];
  /** 自动排的位置（含已保存的）；保存时整份写进 canvas.json */
  positions: Positions;
}

export function buildGraph(spec: Spec, canvas: CanvasFile, opts: BuildOptions): Graph {
  const screens = arr<Spec['screens'][number]>(spec.screens).filter((s) => isObj(s) && typeof s.id === 'string');
  const ids = new Set(screens.map((s) => s.id));
  const links = arr<NonNullable<Spec['links']>[number]>(spec.links).filter(isObj);
  const entries = arr<NonNullable<Spec['module']['entries']>[number]>(spec.module?.entries).filter(isObj);
  const moduleDir = typeof spec.module?.dir === 'string' ? spec.module.dir : '';
  const doc = opts.doc ?? null;

  const hs = pageHeights(spec, opts.draftMissing);
  const layoutNodes = [
    ...screens.map((s) => ({ id: s.id, w: PAGE_W, h: hs.get(s.id) ?? PAGE_H })),
    ...entries.map((_, i) => ({ id: entryNodeId(i), w: ENTRY_W, h: ENTRY_H })),
  ];
  const f = forwardEdges(spec);
  const layoutEdges = layerEdges(f.nodeIds, f.roots, f.edges);
  const connected = new Set<string>(entries.map((_, i) => entryNodeId(i)));
  for (const e of entries) if (typeof e.to === 'string') connected.add(e.to);
  for (const l of links) {
    if (typeof l.to === 'string' && l.to !== l.from && ids.has(l.from) && ids.has(l.to)) { connected.add(l.from); connected.add(l.to); }
  }
  const auto = layoutWithGrid(layoutNodes, layoutEdges, connected);
  const positions: Positions = {};
  for (const n of layoutNodes) positions[n.id] = canvas.nodes[n.id] ?? auto[n.id];

  const count = (id: string, level: Finding['level']) => opts.findings.filter((x) => x.screen === id && x.level === level).length;
  const nodes: GraphNode[] = [];
  for (const s of screens) {
    const isEx = typeof s.existing === 'object' && s.existing !== null;
    const draftNone = typeof s.draft !== 'string' || s.draft === 'none' || s.draft === '';
    const chips: Chip[] = links
      .filter((l) => l.from === s.id && !(typeof l.to === 'string' && ids.has(l.to)) && ['stay', 'pop', 'dismiss'].includes(l.action) && inferReturnTargets(links, ids, l).length === 0)
      .map((l) => ({ action: l.action, text: (typeof l.when === 'string' && l.when.trim() ? l.when : l.trigger) ?? '' }));
    const data: PageData = {
      id: s.id,
      kind: String(s.kind ?? ''),
      apiCount: Array.isArray(s.apis) ? s.apis.length : 0,
      errors: count(s.id, 'error'),
      warns: count(s.id, 'warn'),
      draftState: draftNone ? 'none' : opts.draftMissing.has(s.id) ? 'missing' : 'ok',
      draftDeclaredNone: s.draft === 'none',
      draftRel: draftNone ? null : String(s.draft),
      dirTag: typeof s.dir === 'string' && s.dir !== moduleDir ? lastSegment(s.dir) : null,
      chips,
      ports: screenPorts(s, links, doc, { card: true }),
      kindDefault: !isEx && typeof s.variant_of !== 'string' && (opts.kindDefault?.has(s.id) ?? false),
      existing: isEx ? { cls: String((s.existing as { class?: unknown }).class ?? ''), modify: (s.existing as { change?: unknown }).change === 'modify' } : null,
      attachCount: Array.isArray(s.attachments) ? s.attachments.length : 0,
      variant: typeof s.variant_of === 'string' ? { of: s.variant_of, when: typeof s.when === 'string' ? s.when : '' } : null,
      height: hs.get(s.id) ?? PAGE_H,
    };
    nodes.push({ id: s.id, type: 'page', position: positions[s.id], width: PAGE_W, height: hs.get(s.id) ?? PAGE_H, data });
  }
  entries.forEach((e, i) => {
    nodes.push({ id: entryNodeId(i), type: 'entry', position: positions[entryNodeId(i)], width: ENTRY_W, height: ENTRY_H, data: { from: String(e.from ?? ''), trigger: String(e.trigger ?? '') } satisfies EntryData });
  });

  return { nodes, edges: buildEdges(spec, positions, { doc }), positions };
}

export interface Rect { x: number; y: number; w: number; h: number }

/** 每个页面的卡高：有草稿图且缓存了宽高比用真实比例，否则 PAGE_H；draftMissing 里的页面按缺省高度 */
export function pageHeights(spec: Spec, missing?: Set<string>): Map<string, number> {
  const out = new Map<string, number>();
  for (const s of arr<Spec['screens'][number]>(spec.screens)) {
    if (isObj(s) && typeof s.id === 'string') out.set(s.id, screenHeight(s, !missing?.has(s.id)));
  }
  return out;
}
const dimsFn = (hs: Map<string, number>) => (id: string) => (id.startsWith('entry:') ? { w: ENTRY_W, h: ENTRY_H } : { w: PAGE_W, h: hs.get(id) ?? PAGE_H });
/** 同一对页面多条线：端点纵向错开 = bend × 这个系数（28px 间距 → 端点相距约 17px，箭头不叠） */
const PAIR_END_K = 0.6;
const laneDy = (lane: number) => (lane === 0 ? 0 : (lane % 2 ? 1 : -1) * Math.ceil(lane / 2) * 22);

const LABEL_TS = [0.5, 0.42, 0.58, 0.34, 0.66, 0.26, 0.74, 0.18, 0.82];

interface RawEdge {
  id: string; source: string; target: string; sourceHandle: string; targetHandle: string;
  data: EdgeData; sourcePt: Pt; sourceSide: Side; targetPt: Pt; targetSide: Side;
  /** 已叠进两端点的 lane 纵向偏移（端口出线的起点不含） */
  ldySource: number; ldyTarget: number;
}

/**
 * 位置变了（拖动后）或 spec 变了，重算连线：出入口方向、同一对页面的错开量、回流束线、标签落点。
 * 回流线（popTo / pop / dismiss，以及指向分层更靠前页面的边）默认不显示标签；
 * 多个起点以同一 pop / popTo 回到同一目标时合成一条束线。
 */
export function buildEdges(spec: Spec, positions: Positions, opts: { doc?: ApiDoc | null } = {}): GraphEdge[] {
  const screens = arr<Spec['screens'][number]>(spec.screens).filter((s) => isObj(s) && typeof s.id === 'string');
  const ids = new Set(screens.map((s) => s.id));
  const links = arr<NonNullable<Spec['links']>[number]>(spec.links);
  const entries = arr<NonNullable<Spec['module']['entries']>[number]>(spec.module?.entries).filter(isObj);
  const portsOf = new Map(screens.map((s) => [s.id, screenPorts(s, links.filter(isObj), opts.doc ?? null, { card: true })]));
  const f = forwardEdges(spec);
  const depth = layerDepth(f.nodeIds, f.roots, layerEdges(f.nodeIds, f.roots, f.edges));
  const dimsOf = dimsFn(pageHeights(spec));
  const lanes = new Map<string, number>();
  const raws: RawEdge[] = [];

  const add = (id: string, source: string, target: string, linkPort: string | null, data: Omit<EdgeData, 'lane' | 'labelT' | 'labelRect' | 'labelOff' | 'labelDot' | 'fanN' | 'fanDy' | 'color' | 'bend' | 'pairDyS' | 'pairDyT'>) => {
    const key = [source, target].sort().join('|');
    const lane = lanes.get(key) ?? 0;
    lanes.set(key, lane + 1);
    const sp = positions[source];
    const tp = positions[target];
    if (!sp || !tp) return;
    const sd = dimsOf(source);
    const td = dimsOf(target);
    const back = tp.x + td.w <= sp.x + 8;
    const dy = laneDy(lane);
    let sourceHandle = back ? 's-left' : 's-right';
    let sourcePt: Pt = back ? { x: sp.x, y: sp.y + sd.h / 2 + dy } : { x: sp.x + sd.w, y: sp.y + sd.h / 2 + dy };
    let sourceSide: Side = back ? 'left' : 'right';
    if (linkPort) {
      const ports = portsOf.get(source) ?? [];
      const idx = ports.findIndex((p) => p.key === linkPort);
      if (idx >= 0) {
        sourceHandle = `p:${linkPort}`;
        sourceSide = 'right';
        sourcePt = { x: sp.x + PAGE_W + PORT_GAP + portWidth(ports[idx].label), y: sp.y + PORT_TOP + idx * PORT_H + PORT_H / 2 };
      }
    }
    const targetPt: Pt = back ? { x: tp.x + td.w, y: tp.y + td.h / 2 + dy } : { x: tp.x, y: tp.y + td.h / 2 + dy };
    raws.push({
      id, source, target, sourceHandle, targetHandle: back ? 't-right' : 't-left',
      data: { ...data, lane, labelT: 0.5, labelRect: null, labelOff: { x: 0, y: 0 }, labelDot: false, fanN: 1, fanDy: 0, color: null, bend: 0, pairDyS: 0, pairDyT: 0 }, sourcePt, sourceSide, targetPt, targetSide: back ? 'right' : 'left',
      ldySource: sourceHandle.startsWith('p:') ? 0 : dy, ldyTarget: dy,
    });
  };

  entries.forEach((e, i) => {
    if (typeof e.to === 'string' && ids.has(e.to)) add(`entry-edge:${i}`, entryNodeId(i), e.to, null, { label: '', dashed: false, conditional: false, action: 'entry', entry: true, ret: false, linkIndex: null, bundle: null, inferred: false });
  });
  links.forEach((l, i) => {
    if (isObj(l) && ids.has(l.from)) {
      const inf = inferReturnTargets(links, ids, l);
      inf.forEach((t, k) => {
        add(k === 0 ? `link:${i}` : `link:${i}~${k}`, l.from, t, portKeyOfLink(l, portsOf.get(l.from) ?? []), {
          label: linkLabel(l), dashed: true, conditional: typeof l.when === 'string' && l.when.trim() !== '', action: l.action,
          entry: false, ret: true, linkIndex: i, bundle: null, inferred: true,
        });
      });
      if (inf.length) return;
    }
    if (!isObj(l) || !ids.has(l.from) || typeof l.to !== 'string' || !ids.has(l.to) || l.from === l.to) return;
    const ret = RETURN_ACTIONS.has(l.action) || (depth.get(l.to) ?? 0) < (depth.get(l.from) ?? 0);
    add(`link:${i}`, l.from, l.to, portKeyOfLink(l, portsOf.get(l.from) ?? []), {
      label: linkLabel(l),
      dashed: RETURN_ACTIONS.has(l.action),
      conditional: typeof l.when === 'string' && l.when.trim() !== '',
      action: l.action,
      entry: false,
      ret,
      linkIndex: i,
      bundle: null,
      inferred: false,
    });
  });

  // 回流束线：同一目标、同一 pop / popTo、起点不止一个
  const groups = new Map<string, RawEdge[]>();
  for (const r of raws) {
    if (!r.data.ret || r.data.entry || !['popTo', 'pop'].includes(r.data.action)) continue;
    const k = `${r.target}|${r.data.action}`;
    groups.set(k, [...(groups.get(k) ?? []), r]);
  }
  const drop = new Set<string>();
  const bundles: RawEdge[] = [];
  for (const [k, g] of groups) {
    if (new Set(g.map((r) => r.source)).size < 2) continue;
    const first = g[0];
    const triggers = g.map((r) => String(links[r.data.linkIndex!]?.trigger ?? ''));
    const common = triggers.every((t) => t === triggers[0]) && triggers[0] ? triggers[0] : '子页确定';
    for (const r of g) drop.add(r.id);
    bundles.push({
      ...first,
      id: `bundle:${k}`,
      data: {
        ...first.data,
        label: `${common} ${first.data.action} ×${g.length}`,
        linkIndex: null,
        bundle: {
          items: g.map((r) => {
            const l = links[r.data.linkIndex!];
            return { linkIndex: r.data.linkIndex!, from: r.source, trigger: String(l?.trigger ?? ''), when: typeof l?.when === 'string' ? l.when : '' };
          }),
          extraSources: [...new Set(g.map((r) => r.source))].filter((x) => x !== first.source),
        },
      },
    });
  }
  const all = [...raws.filter((r) => !drop.has(r.id)), ...bundles];

  // 同一对页面之间多条线：分配颜色和法向偏移；这样的线不再用 lane 的端点纵向错开
  const styles = pairStyles(all.filter((r) => !r.data.entry && !r.data.bundle).map((r) => ({ id: r.id, source: r.source, target: r.target })));
  for (const r of all) {
    const st = styles.get(r.id);
    if (!st) continue;
    r.data.color = st.color;
    r.data.bend = st.bend;
    // 端点也沿 bend 同侧纵向错开：bend 正向的法线 y 分量 = −sign(dx)，所以 y 偏移取 −sign(dx)·bend
    const shift = Math.round(-Math.sign(r.targetPt.x - r.sourcePt.x || 1) * st.bend * PAIR_END_K);
    r.data.pairDyS = r.sourceHandle.startsWith('p:') ? 0 : shift;
    r.data.pairDyT = shift;
    r.sourcePt = { x: r.sourcePt.x, y: r.sourcePt.y - r.ldySource + r.data.pairDyS };
    r.targetPt = { x: r.targetPt.x, y: r.targetPt.y - r.ldyTarget + r.data.pairDyT };
    r.data.lane = 0;
  }

  // 密集出线：同一起点同一侧的普通出线（不含分支端口线）≥ FAN_MIN 条时，出线点沿卡片高度等距展开
  const fans = new Map<string, RawEdge[]>();
  for (const r of all) {
    if (r.data.entry || r.sourceHandle.startsWith('p:')) continue;
    fans.set(`${r.source}|${r.sourceHandle}`, [...(fans.get(`${r.source}|${r.sourceHandle}`) ?? []), r]);
  }
  for (const g of fans.values()) {
    for (const r of g) r.data.fanN = g.length;
    if (g.length < FAN_MIN) continue;
    const h = dimsOf(g[0].source).h;
    const step = Math.min(18, (h * 0.8) / (g.length - 1));
    // 按目标页从上到下排，线才不交叉
    const sorted = [...g].sort((a, b) => (positions[a.target]?.y ?? 0) - (positions[b.target]?.y ?? 0));
    sorted.forEach((r, k) => {
      r.data.fanDy = Math.round((k - (sorted.length - 1) / 2) * step);
      r.sourcePt = { x: r.sourcePt.x, y: r.sourcePt.y + r.data.fanDy };
      r.data.labelT = k % 2 === 0 ? 0.36 : 0.64;
    });
  }

  // 标签落点：沿曲线找一处既不压卡片、也不压已放好的标签的位置（放不下就取压得最少的）
  const obstacles: Rect[] = [];
  for (const [id, p] of Object.entries(positions)) {
    const d = dimsOf(id);
    obstacles.push({ x: p.x, y: p.y, w: d.w, h: d.h });
    const n = portsOf.get(id)?.length ?? 0;
    if (n) obstacles.push({ x: p.x + PAGE_W, y: p.y + PORT_TOP, w: PORT_GAP + 72, h: n * PORT_H });
  }
  const placed: Rect[] = [];
  const order = [...all.filter((r) => !r.data.ret), ...all.filter((r) => r.data.ret)];
  for (const r of order) {
    if (!r.data.label || r.data.bundle) continue;
    const c: Curve = curve(r.sourcePt, r.sourceSide, r.targetPt, r.targetSide, r.data.bend);
    const w = labelWidth(r.data.label);
    let best = { t: 0.5, score: Infinity, rect: { x: 0, y: 0, w, h: LABEL_H } as Rect };
    // 密集出线：标签奇偶交替落在曲线 36% / 64% 处，错落排布
    const ts = r.data.fanN >= FAN_MIN ? (r.data.labelT === 0.36 ? [0.36, 0.3, 0.42, 0.24, 0.48, 0.18, 0.54] : [0.64, 0.7, 0.58, 0.76, 0.52, 0.82, 0.46]) : LABEL_TS;
    for (const t of ts) {
      const pt = pointAt(c, t);
      const rect: Rect = { x: pt.x - w / 2, y: pt.y - LABEL_H / 2, w, h: LABEL_H };
      const score = obstacles.filter((o) => rectsOverlap(rect, o, 3)).length * 2 + placed.filter((o) => rectsOverlap(rect, o, 3)).length;
      if (score < best.score) best = { t, score, rect };
      if (score === 0) break;
    }
    if (best.score > 0) {
      const nu = nudgeLabel(best.rect, normalAt(c, best.t), obstacles);
      if (nu.ok) best = { ...best, rect: nu.rect as Rect };
      else if (obstacles.some((o) => rectsOverlap(best.rect, o, 3))) r.data.labelDot = true;
      r.data.labelOff = nu.off;
    }
    r.data.labelT = best.t;
    r.data.labelRect = best.rect;
    if (!r.data.ret) placed.push(best.rect);
  }

  return all.map((r) => ({
    id: r.id, source: r.source, target: r.target, sourceHandle: r.sourceHandle, targetHandle: r.targetHandle,
    type: 'link' as const, data: r.data,
  }));
}

export { pathOf };

/** 每个 flow 一个背景分组框：框住它的所有页面卡，上方留出标题条。 */
export function flowBoxes(spec: Spec, positions: Positions): FlowBox[] {
  const out: FlowBox[] = [];
  const hs = pageHeights(spec);
  const bottom = (id: string) => positions[id].y + (hs.get(id) ?? PAGE_H);
  for (const f of arr<NonNullable<Spec['flows']>[number]>(spec.flows)) {
    const members = arr<string>(f?.screens).filter((id) => positions[id]);
    if (!members.length) continue;
    const xs = members.map((id) => positions[id].x);
    const ys = members.map((id) => positions[id].y);
    const x0 = Math.min(...xs) - FLOW_PAD;
    const y0 = Math.min(...ys) - FLOW_PAD - FLOW_HEAD;
    const x1 = Math.max(...xs) + PAGE_W + FLOW_PAD;
    const y1 = Math.max(...members.map(bottom)) + FLOW_PAD;
    out.push({ id: `flow:${f.id}`, name: f.name ?? f.id, x: x0, y: y0, w: x1 - x0, h: y1 - y0 });
  }
  // 主页面 + 它的所有展示页圈在一起（至少有一张展示页、且有位置才画）
  const screens = arr<Spec['screens'][number]>(spec.screens).filter((s) => isObj(s) && typeof s.id === 'string');
  const mains = new Map<string, string[]>();
  for (const s of screens) {
    if (typeof s.variant_of !== 'string' || !s.variant_of || s.variant_of === s.id) continue;
    mains.set(s.variant_of, [...(mains.get(s.variant_of) ?? []), s.id]);
  }
  for (const [main, vs] of mains) {
    if (!screens.some((s) => s.id === main && typeof s.variant_of !== 'string')) continue;
    const members = [main, ...vs].filter((id) => positions[id]);
    if (members.length < 2) continue;
    const xs = members.map((id) => positions[id].x);
    const ys = members.map((id) => positions[id].y);
    const x0 = Math.min(...xs) - VARIANT_PAD;
    const y0 = Math.min(...ys) - VARIANT_PAD - VARIANT_HEAD;
    const x1 = Math.max(...xs) + PAGE_W + VARIANT_PAD;
    const y1 = Math.max(...members.map(bottom)) + VARIANT_PAD;
    out.push({ id: `variants:${main}`, name: main, kind: 'variants', count: vs.length + 1, x: x0, y: y0, w: x1 - x0, h: y1 - y0 });
  }
  return out;
}

export function rectsOverlap(a: Rect, b: Rect, gap = 0): boolean {
  return a.x < b.x + b.w + gap && b.x < a.x + a.w + gap && a.y < b.y + b.h + gap && b.y < a.y + a.h + gap;
}
