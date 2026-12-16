import dagre from '@dagrejs/dagre';

export interface LayoutNode { id: string; w: number; h: number }
export interface LayoutEdge { from: string; to: string }
export type Positions = Record<string, { x: number; y: number }>;

/** 从左到右分层；返回每个节点的左上角坐标。 */
export function autoLayout(nodes: LayoutNode[], edges: LayoutEdge[]): Positions {
  const g = new dagre.graphlib.Graph();
  g.setGraph({ rankdir: 'LR', nodesep: 70, ranksep: 200, marginx: 0, marginy: 0, acyclicer: 'greedy', ranker: 'network-simplex' });
  g.setDefaultEdgeLabel(() => ({}));
  const ids = new Set(nodes.map((n) => n.id));
  for (const n of nodes) g.setNode(n.id, { width: n.w, height: n.h });
  for (const e of edges) if (e.from !== e.to && ids.has(e.from) && ids.has(e.to)) g.setEdge(e.from, e.to);
  dagre.layout(g);
  const out: Positions = {};
  for (const n of nodes) {
    const p = g.node(n.id);
    out[n.id] = { x: Math.round(p.x - n.w / 2), y: Math.round(p.y - n.h / 2) };
  }
  return out;
}

export const GRID_COLS = 4;
export const GRID_GAP = 40;

/**
 * 没有任何连线的节点（不在 connected 里）排成网格（每行 GRID_COLS 张），放在主图右侧；
 * 其余节点照常 dagre 分层。主图为空时网格从 (0, 0) 起。
 */
export function layoutWithGrid(nodes: LayoutNode[], edges: LayoutEdge[], connected: ReadonlySet<string>, cols = GRID_COLS, gap = GRID_GAP): Positions {
  const main = nodes.filter((n) => connected.has(n.id));
  const loose = nodes.filter((n) => !connected.has(n.id));
  const out: Positions = main.length ? autoLayout(main, edges) : {};
  if (!loose.length) return out;
  const right = main.length ? Math.max(...main.map((n) => out[n.id].x + n.w)) + 160 : 0;
  const top = main.length ? Math.min(...main.map((n) => out[n.id].y)) : 0;
  const cw = Math.max(...loose.map((n) => n.w)) + gap;
  const ch = Math.max(...loose.map((n) => n.h)) + gap;
  loose.forEach((n, i) => { out[n.id] = { x: right + (i % cols) * cw, y: top + Math.floor(i / cols) * ch }; });
  return out;
}
