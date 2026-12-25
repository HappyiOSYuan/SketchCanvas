import { join, win32 } from 'node:path';
import { inflateSync } from 'node:zlib';
import { describe, expect, it } from 'vitest';
import { CHARSET, TTCF, faceOffset, fontCandidates, fontDirs, fontTable } from '../src/main/engine/fonts';
import { axisWeights, flattenOnWhite, resizeToTensor } from '../src/main/engine/image';
import { ctcChars, ctcDecode, cutByTile, dbBoxes, detPlan, mergeBoxes, readingOrder, recWidth, tileStarts, titleOf, toLine } from '../src/main/engine/ocrCore';
import { hasOcrModels, loadOcr } from '../src/main/engine/ocrRun';
import { contentArea, inkBounds, loadPdfEngine, renderScale } from '../src/main/engine/pdfRender';
import { encodePng } from '../src/main/engine/png';
import { ocrModelDir, useJsEngine } from '../src/main/engine/select';

describe('引擎选择', () => {
  it('win32 一律走新引擎；darwin 只有未打包且设了环境变量才走', () => {
    expect(useJsEngine('win32', {}, true)).toBe(true);
    expect(useJsEngine('darwin', {}, false)).toBe(false);
    expect(useJsEngine('darwin', { SKETCHCANVAS_ENGINE: 'js' }, false)).toBe(true);
    expect(useJsEngine('darwin', { SKETCHCANVAS_ENGINE: 'js' }, true)).toBe(false);
  });
  it('模型目录', () => {
    expect(ocrModelDir({ appPath: '/a', packaged: false, resourcesPath: '/r' })).toBe(join('/a', 'resources', 'ocr'));
    expect(ocrModelDir({ appPath: '/a', packaged: true, resourcesPath: '/r' })).toBe(join('/r', 'ocr'));
  });
});

describe('OCR 预处理与后处理', () => {
  it('切块：盖满全长、相邻重叠、最后一块贴边', () => {
    expect(tileStarts(800, 960, 256)).toEqual([0]);
    expect(tileStarts(2000, 960, 256)).toEqual([0, 704, 1040]);
    expect(detPlan(750, 1000)).toEqual([{ rect: { x: 0, y: 0, w: 750, h: 1000 }, dw: 736, dh: 992 }]);
    const tiles = detPlan(1170, 2532);
    expect(tiles.length).toBeGreaterThan(1);
    expect(tiles.every((t) => t.dw % 32 === 0 && t.dh % 32 === 0 && t.rect.x + t.rect.w <= 1170 && t.rect.y + t.rect.h <= 2532)).toBe(true);
  });

  it('DB：连通块取外接框并外扩；分数低 / 太小的丢掉', () => {
    const w = 64, h = 32;
    const prob = new Float32Array(w * h);
    const fill = (x0: number, y0: number, bw: number, bh: number, v: number) => { for (let y = y0; y < y0 + bh; y++) for (let x = x0; x < x0 + bw; x++) prob[y * w + x] = v; };
    fill(10, 10, 20, 6, 0.9);
    fill(40, 5, 10, 6, 0.3); // 过阈值但平均分不够
    fill(50, 20, 2, 2, 0.9);
    const boxes = dbBoxes(prob, w, h);
    expect(boxes).toHaveLength(1);
    const d = (20 * 6 * 1.4) / (2 * 26);
    expect(boxes[0].x).toBeCloseTo(10 - d);
    expect(boxes[0].h).toBeCloseTo(6 + 2 * d);
  });

  it('跨块：被切断的半截丢掉，重叠的同一行合并', () => {
    const tile = { x: 0, y: 0, w: 960, h: 960 };
    expect(cutByTile({ x: 10, y: 920, w: 100, h: 40 }, tile, 960, 2000)).toBe(true);
    expect(cutByTile({ x: 10, y: 920, w: 100, h: 40 }, tile, 960, 960)).toBe(false); // 那是图的下边，不是切口
    expect(cutByTile({ x: 700, y: 100, w: 260, h: 30 }, tile, 2000, 960)).toBe(false); // 长行留着去合并
    expect(mergeBoxes([{ x: 0, y: 0, w: 100, h: 20 }, { x: 80, y: 1, w: 100, h: 20 }, { x: 0, y: 40, w: 50, h: 20 }])).toEqual([{ x: 0, y: 0, w: 180, h: 21 }, { x: 0, y: 40, w: 50, h: 20 }]);
  });

  it('缩放：缩小按面积平均，放大双线性；透明铺白', () => {
    expect(axisWeights(0, 4, 2, 4)).toEqual([{ start: 0, weights: [0.5, 0.5] }, { start: 2, weights: [0.5, 0.5] }]);
    const img = { width: 2, height: 1, data: new Uint8Array([0, 0, 0, 255, 255, 255, 255, 255]) };
    const out = new Float32Array(3);
    resizeToTensor(img, { x: 0, y: 0, w: 2, h: 1 }, 1, 1, [0, 0, 0], [1, 1, 1], out);
    expect([...out]).toEqual([0.5, 0.5, 0.5]);
    expect([...flattenOnWhite({ width: 1, height: 1, data: new Uint8Array([0, 0, 0, 0]) }).data]).toEqual([255, 255, 255, 255]);
  });

  it('CTC：合并重复、去空白、末尾类别是空格', () => {
    const chars = ctcChars(['甲', '乙']);
    expect(chars).toEqual(['', '甲', '乙', ' ']);
    const steps = [1, 1, 0, 1, 3, 2, 2];
    const data = steps.flatMap((s) => [0, 1, 2, 3].map((c) => (c === s ? 0.9 : 0.03)));
    const r = ctcDecode(data, steps.length, 4, chars);
    expect(r.text).toBe('甲甲 乙');
    expect(r.conf).toBeCloseTo(0.9);
    expect(recWidth({ x: 0, y: 0, w: 100, h: 24 })).toBe(200);
  });

  it('归一化、阅读顺序和标题规则', () => {
    const title = toLine({ x: 40, y: 5, w: 20, h: 10 }, '标题', 1, 100, 200);
    expect(title).toEqual({ text: '标题', conf: 1, x: 0.5, top: 0.025, h: 0.05 });
    const back = toLine({ x: 2, y: 7, w: 10, h: 6 }, '返回', 1, 100, 200);
    expect(readingOrder([title, back]).map((l) => l.text)).toEqual(['返回', '标题']);
    expect(titleOf([back, title, { ...title, text: '正文', top: 0.5, h: 0.2 }])).toBe('标题');
    expect(titleOf([back])).toBe('');
  });
});

describe('PDF 几何与字体', () => {
  it('内容范围 + 1% 白边；倍数 2–12、长边 ≤6000', () => {
    const px = new Uint8Array(10 * 10 * 4).fill(255);
    expect(inkBounds(px, 10, 10)).toBeNull();
    px.set([0, 0, 0, 255], (3 * 10 + 4) * 4);
    expect(inkBounds(px, 10, 10)).toEqual({ x0: 4, y0: 3, x1: 4, y1: 3 });
    expect(contentArea({ x0: 0, y0: 50, x1: 99, y1: 59 }, 200, 100)).toEqual({ x: 0, y: 48, w: 102, h: 14 });
    expect(renderScale(100, 50)).toBe(12);
    expect(renderScale(1000, 500)).toBe(4.8);
    expect(renderScale(2900, 100)).toBe(2);
    expect(renderScale(4000, 100)).toBe(1.5);
  });

  it('Windows 字体目录与中文字体挑选', () => {
    expect(fontDirs('win32', { WINDIR: 'D:\\Win' })).toEqual([win32.join('D:\\Win', 'Fonts')]);
    expect(fontCandidates('STSong-Light', CHARSET.gb2312, false, true, 'win32')[0]).toBe('simsun.ttc');
    expect(fontCandidates('SimHei', CHARSET.gb2312, false, false, 'win32')[0]).toBe('simhei.ttf');
    expect(fontCandidates('Unknown', CHARSET.gb2312, true, false, 'win32')[0]).toBe('msyhbd.ttc');
    expect(fontCandidates('KaiTi', 1, false, false, 'win32')[0]).toBe('simkai.ttf');
    expect(fontCandidates('Calibri', 0, false, false, 'win32')).toEqual([]);
  });

  it('TTC：ttcf 给整个文件，0 给从字面开头起，其他给对应的表', () => {
    const d = new Uint8Array(64);
    const v = new DataView(d.buffer);
    v.setUint32(0, TTCF);
    v.setUint32(12, 16); // 第 0 个字面的偏移
    v.setUint16(20, 1); // 1 张表
    v.setUint32(28, 0x6e616d65); // 'name'
    v.setUint32(36, 60);
    v.setUint32(40, 4);
    expect(faceOffset(d)).toBe(16);
    expect(fontTable(d, TTCF)).toBe(d);
    expect(fontTable(d, 0)).toHaveLength(48);
    expect(fontTable(d, 0x6e616d65)).toHaveLength(4);
    expect(fontTable(d, 0x676c7966)).toBeNull();
  });
});

/** 解 encodePng 自己的输出（RGB、Up 滤波），得到 BGRA */
function decodeOwnPng(png: Uint8Array) {
  const b = Buffer.from(png);
  const width = b.readUInt32BE(16), height = b.readUInt32BE(20);
  const raw = inflateSync(b.subarray(41, 41 + b.readUInt32BE(33)));
  const data = new Uint8Array(width * height * 4).fill(255);
  const stride = width * 3 + 1;
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      for (let c = 0; c < 3; c++) data[(y * width + x) * 4 + 2 - c] = raw[y * stride + 1 + x * 3 + c] + (y ? data[((y - 1) * width + x) * 4 + 2 - c] : 0);
    }
  }
  return { width, height, data };
}

/** 一页 300×200pt、顶部居中写一行 Helvetica 的 PDF */
function textPdf(text: string): Uint8Array {
  const stream = `BT /F1 20 Tf 90 175 Td (${text}) Tj ET`;
  const objs = [
    '<< /Type /Catalog /Pages 2 0 R >>',
    '<< /Type /Pages /Kids [3 0 R] /Count 1 >>',
    '<< /Type /Page /Parent 2 0 R /MediaBox [0 0 300 200] /Resources << /Font << /F1 5 0 R >> >> /Contents 4 0 R >>',
    `<< /Length ${stream.length} >>\nstream\n${stream}\nendstream`,
    '<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>',
  ];
  let out = '%PDF-1.4\n';
  const offs = objs.map((o, i) => { const at = out.length; out += `${i + 1} 0 obj\n${o}\nendobj\n`; return at; });
  const xref = out.length;
  out += `xref\n0 6\n0000000000 65535 f \n${offs.map((o) => `${String(o).padStart(10, '0')} 00000 n \n`).join('')}trailer\n<< /Size 6 /Root 1 0 R >>\nstartxref\n${xref}\n%%EOF\n`;
  return new TextEncoder().encode(out);
}

describe('PDF 渲染（PDFium wasm）', () => {
  it('encodePng 可还原', () => {
    const rgba = new Uint8Array([1, 2, 3, 255, 4, 5, 6, 255, 250, 0, 9, 255, 7, 7, 7, 255]);
    expect([...decodeOwnPng(encodePng(2, 2, rgba)).data.slice(8, 12)]).toEqual([9, 0, 250, 255]);
  });

  it('裁到内容后放大；超过上限的页不渲染；读不了返回 null', async () => {
    const pdf = await loadPdfEngine();
    const r = pdf.render(textPdf('Order Detail'), 20)!;
    expect(r.total).toBe(1);
    const img = decodeOwnPng(r.pages[0]);
    expect(img.width).toBeGreaterThan(img.height * 3); // 只剩一行字
    expect(img.width).toBeLessThanOrEqual(6000);
    expect(pdf.render(textPdf('x'), 0)).toEqual({ pages: [], total: 1 });
    expect(pdf.render(new TextEncoder().encode('hello'), 20)).toBeNull();
  });

  it('记录渲染过程和失败原因', async () => {
    const pdf = await loadPdfEngine();
    const notes: string[] = [];
    expect(pdf.render(new TextEncoder().encode('hello'), 20, (n) => notes.push(n))).toBeNull();
    expect(notes.join('\n')).toMatch(/FPDF_LoadMemDocument failed: error \d+/);
    notes.length = 0;
    pdf.render(textPdf('A'), 1, (n) => notes.push(n));
    expect(notes.join('\n')).toMatch(/page 1: rendered \d+x\d+/);
  });

  it('安装路径含中文时也能加载和渲染', async () => {
    const argv1 = process.argv[1];
    process.argv[1] = 'C:\\Users\\张三\\草图画布\\engine.js';
    try {
      const pdf = await loadPdfEngine();
      expect(pdf.render(textPdf('Order Detail'), 1)!.pages).toHaveLength(1);
    } finally {
      process.argv[1] = argv1;
    }
  });
});

const models = join(__dirname, '..', 'resources', 'ocr');

describe('OCR 端到端', () => {
  // 模型不进 git：没下载就跳过（npm run fetch:ocr）
  it.skipIf(!hasOcrModels(models))('渲染出的 PDF 页面能认出文字，输出是归一化的框', async () => {
    const page = (await loadPdfEngine()).render(textPdf('Order Detail'), 1)!.pages[0];
    const lines = await (await loadOcr(models)).lines(decodeOwnPng(page));
    expect(lines.map((l) => l.text)).toEqual(['Order Detail']);
    expect(lines[0].x).toBeCloseTo(0.5, 1);
    expect(lines[0].h).toBeGreaterThan(0.5);
    expect(lines[0].top + lines[0].h).toBeLessThanOrEqual(1);
  }, 30_000);
});
