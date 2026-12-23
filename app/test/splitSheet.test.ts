import { createHash } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import { clusterIndex, gridOf, inpaint, ocrLooksLikePage, splitSheet } from '../src/renderer/src/lib/splitSheet';
import type { SheetImage } from '../src/renderer/src/lib/splitSheet';

type Rgb = [number, number, number];
const BLACK: Rgb = [0, 0, 0];
const BLUE: Rgb = [0, 102, 204];
const ORANGE: Rgb = [237, 125, 49];

function canvas(w: number, h: number): SheetImage {
  const data = new Uint8ClampedArray(w * h * 4).fill(255);
  return { width: w, height: h, data };
}
function px(img: SheetImage, x: number, y: number, c: Rgb) {
  if (x < 0 || y < 0 || x >= img.width || y >= img.height) return;
  const i = (y * img.width + x) * 4;
  img.data[i] = c[0]; img.data[i + 1] = c[1]; img.data[i + 2] = c[2];
}
function fill(img: SheetImage, x: number, y: number, w: number, h: number, c: Rgb) {
  for (let j = y; j < y + h; j++) for (let i = x; i < x + w; i++) px(img, i, j, c);
}
function frame(img: SheetImage, x: number, y: number, w: number, h: number) {
  fill(img, x, y, w, 2, BLACK); fill(img, x, y + h - 2, w, 2, BLACK);
  fill(img, x, y, 2, h, BLACK); fill(img, x + w - 2, y, 2, h, BLACK);
}
/** 每 14px 一条 6px 高的「文字行」，行间留 8px 空白 */
function textLines(img: SheetImage, x: number, y: number, w: number, h: number) {
  for (let j = y + 12; j + 6 < y + h - 8; j += 14) fill(img, x + 10, j, w - 24, 6, BLACK);
}
function line(img: SheetImage, x0: number, y0: number, x1: number, y1: number, c: Rgb) {
  const n = Math.max(Math.abs(x1 - x0), Math.abs(y1 - y0));
  for (let k = 0; k <= n; k++) {
    const x = Math.round(x0 + ((x1 - x0) * k) / n);
    const y = Math.round(y0 + ((y1 - y0) * k) / n);
    fill(img, x, y, 2, 2, c);
  }
}

const CW = 200, CH = 300, GX = 40, GY = 34, M = 12;
const cellX = (c: number) => M + c * (CW + GX);
const cellY = (r: number) => M + r * (CH + GY);

/** 2 行 3 列：上排 说明 / 说明 / 带顶栏的页；下排 三个带顶栏的页；缝上斜穿一条蓝线和一条橙线 */
function grid(): SheetImage {
  const img = canvas(M * 2 + 3 * CW + 2 * GX, M * 2 + 2 * CH + GY);
  for (let r = 0; r < 2; r++) {
    for (let c = 0; c < 3; c++) {
      const x = cellX(c), y = cellY(r);
      frame(img, x, y, CW, CH);
      if (r === 1 || c === 2) fill(img, x + 2, y + 2, CW - 4, 30, BLUE);
      else textLines(img, x, y, CW, CH);
    }
  }
  line(img, cellX(0) + 120, cellY(1) + 90, cellX(1) + 20, cellY(1) + 240, BLUE); // 陡，穿过第 0/1 列之间的缝
  line(img, cellX(1) + 150, cellY(1) + 100, cellX(2) + 30, cellY(0) + 200, BLUE); // 穿过横缝和竖缝
  line(img, cellX(2) + 60, cellY(1) + 280, cellX(1) + 190, cellY(1) + 340, ORANGE);
  return img;
}

describe('splitSheet', () => {
  it('2×3 网格：切出 6 块，分类正确，说明挂到同列页面', () => {
    const { boxes } = splitSheet(grid());
    expect(boxes).toHaveLength(6);
    expect(boxes.map((b) => b.kind)).toEqual(['note', 'note', 'page', 'page', 'page', 'page']);
    expect(boxes[0].attachTo).toBe(3);
    expect(boxes[1].attachTo).toBe(4);
    expect(boxes[2].attachTo).toBeUndefined();
    for (const [i, b] of boxes.entries()) {
      expect(Math.abs(b.x - cellX(i % 3))).toBeLessThanOrEqual(2);
      expect(Math.abs(b.y - cellY(Math.floor(i / 3)))).toBeLessThanOrEqual(2);
      expect(Math.abs(b.w - CW)).toBeLessThanOrEqual(2);
    }
  });

  it('连线：页面里的箭头杆、头部、虚线段都标出来，顶栏不动；框按页面边框收紧', () => {
    const img = grid();
    // 第 3 格（下排第一页）里的箭头起点附近、第 4 格里的终点附近
    const { boxes, connectors, bg } = splitSheet(img);
    expect(bg).toEqual([255, 255, 255]);
    const W = img.width;
    const at = (x: number, y: number) => connectors![y * W + x];
    expect(at(cellX(0) + 120, cellY(1) + 90)).toBeTruthy();
    expect(at(cellX(1) + 20, cellY(1) + 240)).toBeTruthy();
    expect(at(cellX(2) + 60, cellY(1) + 280)).toBeTruthy(); // 橙线在页面里的一头
    expect(at(cellX(0) + 100, cellY(1) + 15)).toBeFalsy(); // 顶栏
    expect(at(cellX(0), cellY(1) + 100)).toBeFalsy(); // 黑边框
    expect(boxes).toHaveLength(6);
  });

  it('连线：箭头尾巴在页面外同一块里也不撑大框；虚线和三角箭头整条擦掉', () => {
    const img = canvas(560, 340);
    for (const x of [20, 320]) { frame(img, x, 20, 200, 300); fill(img, x + 2, 22, 196, 30, BLUE); }
    // 从左页按钮出发、在两页之间的缝里拐弯、指向右页的虚线箭头
    for (let x = 120; x < 300; x += 10) fill(img, x, 200, 6, 2, BLUE);
    for (let k = 0; k < 10; k++) fill(img, 310 - k, 196 + Math.floor(k / 2) - 5 + 5, 1, 10 - k, BLUE); // 头
    const { boxes, connectors } = splitSheet(img);
    expect(boxes).toHaveLength(2);
    expect(boxes.map((b) => b.kind)).toEqual(['page', 'page']);
    expect(Math.abs(boxes[0].w - 200)).toBeLessThanOrEqual(2);
    expect(Math.abs(boxes[1].x - 320)).toBeLessThanOrEqual(2);
    const W = img.width;
    for (let x = 120; x < 300; x += 10) expect(connectors![200 * W + x + 2]).toBeTruthy();
    for (let k = 0; k < 10; k++) expect(connectors![(196 + Math.floor(k / 2)) * W + 310 - k]).toBeTruthy();
    expect(connectors![30 * W + 100]).toBeFalsy();
  });

  it('连线：大图里的橙色点划线（空隙比小图宽、近竖直、起笔在缝里）两页里的部分都擦掉', () => {
    const img = canvas(3600, 720);
    for (const y of [20, 380]) { frame(img, 1700, y, 200, 300); fill(img, 1702, y + 2, 196, 30, BLUE); textLines(img, 1700, y + 60, 200, 200); }
    // 从上页文字区穿过缝（y 320–380）到下页：长划 30、空隙 13、点 4、空隙 13，偏离竖直 15°
    const tan = Math.tan((15 * Math.PI) / 180), cos = Math.cos((15 * Math.PI) / 180);
    const dots: [number, number][] = [];
    for (let t = 0; t < 480 / cos; t++) {
      const m = t % 60;
      if (m < 30 || (m >= 43 && m < 47)) {
        const y = 200 + Math.round(t * cos), x = 1830 - Math.round(t * cos * tan);
        fill(img, x, y, 4, 4, ORANGE);
        dots.push([x, y]);
      }
    }
    const { boxes, connectors } = splitSheet(img);
    expect(boxes).toHaveLength(2);
    const W = img.width;
    const missed = dots.filter(([x, y]) => !connectors![(y + 1) * W + x + 1]);
    expect(missed).toEqual([]);
    expect(connectors![40 * W + 1750]).toBeFalsy(); // 顶栏不擦
  });

  it('补色：线压过的边框、顶栏接回原色，白底补白', () => {
    const img = grid();
    const { connectors, bg } = splitSheet(img);
    const out = inpaint(img, connectors!, bg);
    const W = img.width;
    const rgb = (x: number, y: number) => { const i = (y * W + x) * 4; return [out[i], out[i + 1], out[i + 2]]; };
    // 第一条蓝线穿过下排第 0、1 格之间：两格的边框列上，被线压过的地方仍是黑的
    for (let y = cellY(1) + 2; y < cellY(1) + CH - 2; y++) {
      expect(rgb(cellX(0) + CW - 1, y)).toEqual(BLACK);
      expect(rgb(cellX(1), y)).toEqual(BLACK);
    }
    // 起点附近（白底）补成白
    expect(rgb(cellX(0) + 120, cellY(1) + 90)).toEqual([255, 255, 255]);
    // 没标的像素原样
    expect(rgb(cellX(0) + 50, cellY(1) + 15)).toEqual(BLUE);
  });

  it('表格网格图（WPS / Excel 导出）：网格线不挡缝，网格里的白底空洞切成页面', () => {
    const W = 900, H = 600;
    const img = canvas(W, H);
    const GRAY: Rgb = [194, 194, 194];
    // 网格只铺在中间（四周留白边，和 PDF 一样）
    for (let y = 20; y < H - 20; y += 8) fill(img, 20, y, W - 40, 1, GRAY);
    for (let x = 20; x < W - 20; x += 30) fill(img, x, 20, 1, H - 40, GRAY);
    // 三个没有边框的页面：白底盖住网格，顶上一条蓝栏，下面几行字
    const pages = [[61, 41], [331, 41], [601, 41]];
    for (const [x, y] of pages) {
      fill(img, x, y, 238, 480, [255, 255, 255]);
      fill(img, x, y, 238, 30, BLUE);
      for (let k = 0; k < 6; k++) fill(img, x + 12, y + 50 + k * 20, 150, 6, BLACK);
    }
    const { boxes } = splitSheet(img);
    expect(boxes).toHaveLength(3);
    expect(boxes.every((b) => b.kind === 'page')).toBe(true);
    for (const [i, [x, y]] of pages.entries()) {
      // 页面边上和网格线相接，误差在一格行距（8）以内
      expect(Math.abs(boxes[i].x - x)).toBeLessThanOrEqual(8);
      expect(Math.abs(boxes[i].y - y)).toBeLessThanOrEqual(8);
      expect(Math.abs(boxes[i].w - 238)).toBeLessThanOrEqual(8);
      expect(Math.abs(boxes[i].h - 480)).toBeLessThanOrEqual(8);
    }
  });

  it('输出逐字节固定：改实现提速时框、连线遮罩、补色结果都不许变', () => {
    const img = grid();
    const { boxes, connectors, bg } = splitSheet(img);
    const sha = (b: string | Uint8Array | Uint8ClampedArray) => createHash('sha1').update(b).digest('hex').slice(0, 10);
    expect([sha(JSON.stringify(boxes)), sha(connectors!), sha(inpaint(img, connectors!, bg))]).toEqual(['74778dfb5e', '0efde3c2b2', '3cc33f6c26']);
  });

  it('整张单页（无缝）：1 块', () => {
    const img = canvas(300, 500);
    frame(img, 10, 10, 280, 480);
    fill(img, 12, 12, 276, 40, BLUE);
    textLines(img, 10, 60, 280, 420);
    const { boxes } = splitSheet(img);
    expect(boxes).toHaveLength(1);
    expect(boxes[0].kind).toBe('page');
  });

  it('纯白：0 块', () => {
    expect(splitSheet(canvas(400, 300)).boxes).toHaveLength(0);
  });

  it('没有页面时说明的 attachTo 为 null', () => {
    const img = canvas(2 * CW + GX + 2 * M, CH + 2 * M);
    for (let c = 0; c < 2; c++) { frame(img, cellX(c), M, CW, CH); textLines(img, cellX(c), M, CW, CH); }
    const { boxes } = splitSheet(img);
    expect(boxes.map((b) => b.kind)).toEqual(['note', 'note']);
    expect(boxes.every((b) => b.attachTo === null)).toBe(true);
  });

  it('画布很宽、框很少：框内文字行距大于缝宽也不会被切碎', () => {
    const img = canvas(1400, 360);
    frame(img, 12, 12, 200, 330);
    textLines(img, 12, 12, 200, 330);
    frame(img, 252, 12, 200, 330);
    fill(img, 254, 14, 196, 30, BLUE);
    const { boxes } = splitSheet(img);
    expect(boxes.map((b) => b.kind)).toEqual(['note', 'page']);
    expect(boxes[0].attachTo).toBe(1);
  });

  it('行列聚类：同一行 / 列的框归到同一组', () => {
    expect(clusterIndex([10, 12, 300, 305, 11], 50)).toEqual([0, 0, 1, 1, 0]);
    const g = gridOf([{ x: 0, y: 0, w: 100, h: 100 }, { x: 200, y: 10, w: 100, h: 100 }, { x: 0, y: 300, w: 100, h: 100 }]);
    expect(g).toEqual([{ row: 0, col: 0 }, { row: 0, col: 1 }, { row: 1, col: 0 }]);
  });

  /** 两个并排的块：左边是被测块，右边是带顶栏的页（保证能切成 2 块） */
  function pair(draw: (img: SheetImage, x: number, y: number) => void) {
    const img = canvas(2 * CW + GX + 2 * M, CH + 2 * M);
    frame(img, cellX(0), M, CW, CH);
    draw(img, cellX(0), M);
    frame(img, cellX(1), M, CW, CH);
    fill(img, cellX(1) + 2, M + 2, CW - 4, 30, BLUE);
    return splitSheet(img).boxes;
  }

  it('白底导航：左侧小方块 + 居中短条 + 分隔线 → 页面', () => {
    const boxes = pair((img, x, y) => {
      fill(img, x + 14, y + 14, 14, 14, BLACK);
      fill(img, x + 80, y + 16, 40, 8, BLACK);
      fill(img, x + 2, y + 40, CW - 4, 1, [200, 200, 200]);
      fill(img, x + 20, y + 100, 150, 6, BLACK);
    });
    expect(boxes.map((b) => b.kind)).toEqual(['page', 'page']);
  });

  it('左对齐多行长条 → 说明', () => {
    const boxes = pair((img, x, y) => textLines(img, x, y, CW, CH));
    expect(boxes[0].kind).toBe('note');
  });

  it('顶部留空、中部才开始写字 → 说明', () => {
    const boxes = pair((img, x, y) => { for (let j = y + 120; j < y + CH - 20; j += 14) fill(img, x + 10, j, CW - 24, 6, BLACK); });
    expect(boxes[0].kind).toBe('note');
  });

  it('OCR 兜底：顶部居中短标题 → 页面；有长行同高 / 无居中标题 → 说明', () => {
    expect(ocrLooksLikePage([{ text: '领料单', x: 0.5, top: 0.05, h: 0.03 }, { text: '请选择仓库', x: 0.3, top: 0.3, h: 0.02 }])).toBe(true);
    expect(ocrLooksLikePage([{ text: '领料单', x: 0.5, top: 0.05, h: 0.03 }, { text: '1. 这是一段很长很长的需求说明文字', x: 0.3, top: 0.05, h: 0.03 }])).toBe(false);
    expect(ocrLooksLikePage([{ text: '处理/审批-待领料', x: 0.63, top: 0.143, h: 0.028 }, { text: '28 领料申请者前处理-', x: 0.22, top: 0.143, h: 0.028 }], 0.56)).toBe(false);
    expect(ocrLooksLikePage([{ text: '需求说明', x: 0.2, top: 0.05, h: 0.03 }])).toBe(false);
    expect(ocrLooksLikePage([{ text: '标题', x: 0.5, top: 0.4, h: 0.03 }])).toBe(false);
  });
});
