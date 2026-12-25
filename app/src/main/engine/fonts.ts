/**
 * PDF 里没嵌入的字体（中文 PDF 常见）用系统字体顶上。PDFium wasm 看不到系统字体目录，
 * 要自己告诉它用哪个文件（见 pdfRender.ts 的 FPDF_SYSFONTINFO）。这里是选字体和读 TrueType / TTC 的纯函数。
 */
import { posix, win32 } from 'node:path';

// PDFium 的字符集编号（fpdf_sysfontinfo.h，同 Windows）
export const CHARSET = { shiftJis: 128, hangul: 129, gb2312: 134, big5: 136 } as const;

/** 按优先级给出候选字体文件名；不认识的西文字体返回空（用 PDFium 内置的替代字体）。 */
export function fontCandidates(face: string, charset: number, bold: boolean, serif: boolean, platform: NodeJS.Platform = process.platform): string[] {
  const f = face.toLowerCase();
  const pick = (re: RegExp) => re.test(f);
  if (platform === 'win32') {
    const yahei = bold ? ['msyhbd.ttc', 'msyh.ttc'] : ['msyh.ttc'];
    const tail = [...yahei, 'simsun.ttc', 'simhei.ttf'];
    if (charset === CHARSET.shiftJis) return ['msgothic.ttc', ...tail];
    if (charset === CHARSET.hangul) return ['malgun.ttf', ...tail];
    if (charset === CHARSET.big5 || pick(/mingliu|msjh|jhenghei/)) return [bold ? 'msjhbd.ttc' : 'msjh.ttc', 'mingliu.ttc', ...tail];
    if (pick(/yahei|雅黑/)) return tail;
    if (pick(/dengxian|等线/)) return [bold ? 'Dengb.ttf' : 'Deng.ttf', ...tail];
    if (pick(/kai|楷/)) return ['simkai.ttf', ...tail];
    if (pick(/fang(?!zheng)|仿/)) return ['simfang.ttf', ...tail];
    if (pick(/hei|黑/)) return ['simhei.ttf', ...tail];
    if (pick(/song|sun|宋/)) return ['simsun.ttc', ...tail];
    if (charset === CHARSET.gb2312) return serif ? ['simsun.ttc', ...tail] : tail;
    return [];
  }
  const cjk = charset === CHARSET.gb2312 || charset === CHARSET.big5 || charset === CHARSET.shiftJis || charset === CHARSET.hangul || pick(/song|sun|hei|kai|fang|yahei|宋|黑|楷|仿/);
  if (!cjk) return [];
  const heiti = bold ? 'STHeiti Medium.ttc' : 'STHeiti Light.ttc';
  return serif || pick(/song|sun|宋|fang|仿|kai|楷/) ? ['Supplemental/Songti.ttc', heiti] : [heiti, 'Supplemental/Songti.ttc'];
}

export function fontDirs(platform: NodeJS.Platform = process.platform, env: NodeJS.ProcessEnv = process.env): string[] {
  if (platform === 'win32') return [win32.join(env.WINDIR ?? env.SystemRoot ?? 'C:\\Windows', 'Fonts')];
  if (platform === 'darwin') return ['/System/Library/Fonts'];
  return [posix.join('/usr/share/fonts')];
}

const u32 = (d: Uint8Array, o: number) => ((d[o] << 24) | (d[o + 1] << 16) | (d[o + 2] << 8) | d[o + 3]) >>> 0;
export const TTCF = 0x74746366;

/** 第一个字面在文件里的偏移（TTC 取第 0 个，单字体文件是 0）。 */
export const faceOffset = (d: Uint8Array) => (u32(d, 0) === TTCF ? u32(d, 12) : 0);

/**
 * 与 Windows GetFontData 同样的语义：table=0 → 从字面开头到文件末尾（单字体即整个文件）；
 * 'ttcf' → 整个 TTC（不是 TTC 则没有）；其他 → 该字面的那张表。没有返回 null。
 */
export function fontTable(d: Uint8Array, table: number): Uint8Array | null {
  if (table === TTCF) return u32(d, 0) === TTCF ? d : null;
  const base = faceOffset(d);
  if (table === 0) return d.subarray(base);
  const n = (d[base + 4] << 8) | d[base + 5];
  for (let i = 0; i < n; i++) {
    const r = base + 12 + i * 16;
    if (u32(d, r) === table >>> 0) return d.subarray(u32(d, r + 8), u32(d, r + 8) + u32(d, r + 12));
  }
  return null;
}
