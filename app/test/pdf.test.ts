import { existsSync, mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { filePathsFromPlist, isPdf, parsePdfPages, pdfpagesBinary, renderPdf } from '../src/main/pdf';

/** 手写一个 n 页的最小 PDF（每页 200×100pt，画一个黑框）。 */
function tinyPdf(n: number): Uint8Array {
  const objs: string[] = [];
  const kids = Array.from({ length: n }, (_, i) => `${3 + i * 2} 0 R`).join(' ');
  objs.push('<< /Type /Catalog /Pages 2 0 R >>');
  objs.push(`<< /Type /Pages /Kids [${kids}] /Count ${n} >>`);
  const stream = '0 0 0 RG 4 w 10 10 180 80 re S';
  for (let i = 0; i < n; i++) {
    objs.push(`<< /Type /Page /Parent 2 0 R /MediaBox [0 0 200 100] /Contents ${4 + i * 2} 0 R >>`);
    objs.push(`<< /Length ${stream.length} >>\nstream\n${stream}\nendstream`);
  }
  let out = '%PDF-1.4\n';
  const offs: number[] = [];
  objs.forEach((o, i) => { offs.push(out.length); out += `${i + 1} 0 obj\n${o}\nendobj\n`; });
  const xref = out.length;
  out += `xref\n0 ${objs.length + 1}\n0000000000 65535 f \n`;
  for (const o of offs) out += `${String(o).padStart(10, '0')} 00000 n \n`;
  out += `trailer\n<< /Size ${objs.length + 1} /Root 1 0 R >>\nstartxref\n${xref}\n%%EOF\n`;
  return new TextEncoder().encode(out);
}

const bin = pdfpagesBinary({ appPath: join(__dirname, '..'), packaged: false, resourcesPath: '' });

describe('pdf', () => {
  it('parsePdfPages：正常 / error / 坏 JSON', () => {
    expect(parsePdfPages('{"pages":["/a.png","/b.png"],"total":3}')).toEqual({ paths: ['/a.png', '/b.png'], total: 3 });
    expect(parsePdfPages('{"error":"locked"}')).toBeNull();
    expect(parsePdfPages('oops')).toBeNull();
  });

  it('filePathsFromPlist：Finder 拷贝的文件名列表 → 真实路径（中文、空格、& 转义）', () => {
    const plist = '<?xml version="1.0" encoding="UTF-8"?>\n<plist version="1.0">\n<array>\n\t<string>/Users/a/领料 需求.pdf</string>\n\t<string>/Users/a/A&amp;B.png</string>\n</array>\n</plist>\n';
    expect(filePathsFromPlist(plist)).toEqual(['/Users/a/领料 需求.pdf', '/Users/a/A&B.png']);
    expect(filePathsFromPlist('')).toEqual([]);
  });

  it('isPdf 看文件头', () => {
    expect(isPdf(tinyPdf(1))).toBe(true);
    expect(isPdf(new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0, 0]))).toBe(false);
  });

  // win32 上换成 engine/，不看 binary（见 engine.test.ts）
  it.skipIf(process.platform === 'win32')('工具不存在 → null', async () => {
    expect(await renderPdf(tinyPdf(1), { binary: '/nonexistent/pdfpages' })).toBeNull();
  });

  it.runIf(existsSync(bin))('两页 PDF（字节 / 路径）→ 两张 PNG（auto 裁到内容，小页面最多 12 倍）', async () => {
    const r = await renderPdf(tinyPdf(2), { binary: bin });
    expect(r?.total).toBe(2);
    expect(r?.pages).toHaveLength(2);
    const png = r!.pages[0];
    expect([...png.slice(0, 4)]).toEqual([0x89, 0x50, 0x4e, 0x47]);
    const dv = new DataView(png.buffer, png.byteOffset);
    const [w, h] = [dv.getUint32(16), dv.getUint32(20)]; // IHDR 宽高
    // 200×100pt 的页面裁到内容后放大，封顶 12 倍：比整页 8 倍（1600）清楚，不超过 12 倍（2400×1200）
    expect(w).toBeGreaterThan(1600);
    expect(w).toBeLessThanOrEqual(2400);
    expect(h).toBeLessThanOrEqual(1200);
    expect(w).toBeGreaterThan(h);
    const dir = mkdtempSync(join(tmpdir(), 'sa-pdf-test-'));
    const file = join(dir, 'x.pdf');
    writeFileSync(file, tinyPdf(1));
    expect((await renderPdf(file, { binary: bin }))?.pages).toHaveLength(1);
  });

  it.runIf(existsSync(bin))('不是 PDF → null', async () => {
    expect(await renderPdf(new TextEncoder().encode('hello'), { binary: bin })).toBeNull();
  });
});
