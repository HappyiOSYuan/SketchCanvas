/** 位图：每像素 4 字节、B G R A 顺序（Electron nativeImage.toBitmap 的排列），行 0 在上。 */
export interface Bitmap { width: number; height: number; data: Uint8Array }

/** 预乘 alpha 的位图铺到白底上（透明处按白算，与 PDF 渲染、网页查看一致）。原地修改。 */
export function flattenOnWhite(img: Bitmap): Bitmap {
  const d = img.data;
  for (let i = 0; i < d.length; i += 4) {
    const a = d[i + 3];
    if (a === 255) continue;
    const add = 255 - a;
    d[i] = Math.min(255, d[i] + add);
    d[i + 1] = Math.min(255, d[i + 1] + add);
    d[i + 2] = Math.min(255, d[i + 2] + add);
    d[i + 3] = 255;
  }
  return img;
}

export interface Rect { x: number; y: number; w: number; h: number }

/**
 * 把 src 的 rect 区域缩放到 dw×dh，输出归一化后的 CHW 浮点（通道顺序 B G R，与模型配置 img_mode: BGR 一致）：
 * out[c] = (v/255 - mean[c]) / std[c]。缩小时按覆盖面积平均（不然细笔画会丢），放大时双线性。
 * out 的行宽是 stride（≥ dw），右侧补位保持原值。
 */
export function resizeToTensor(
  src: Bitmap, rect: Rect, dw: number, dh: number,
  mean: readonly number[], std: readonly number[],
  out: Float32Array, stride: number = dw, offset = 0,
): void {
  const xs = axisWeights(rect.x, rect.w, dw, src.width);
  const ys = axisWeights(rect.y, rect.h, dh, src.height);
  const plane = stride * dh;
  const d = src.data;
  const row = new Float32Array(dw * 3);
  for (let y = 0; y < dh; y++) {
    row.fill(0);
    const wy = ys[y];
    for (let k = 0; k < wy.weights.length; k++) {
      const base = (wy.start + k) * src.width * 4;
      const fy = wy.weights[k];
      for (let x = 0; x < dw; x++) {
        const wx = xs[x];
        let b = 0, g = 0, r = 0;
        for (let j = 0; j < wx.weights.length; j++) {
          const i = base + (wx.start + j) * 4;
          const f = wx.weights[j];
          b += d[i] * f; g += d[i + 1] * f; r += d[i + 2] * f;
        }
        row[x * 3] += b * fy; row[x * 3 + 1] += g * fy; row[x * 3 + 2] += r * fy;
      }
    }
    for (let x = 0; x < dw; x++) {
      for (let c = 0; c < 3; c++) out[offset + c * plane + y * stride + x] = (row[x * 3 + c] / 255 - mean[c]) / std[c];
    }
  }
}

/** 一个方向上每个目标像素取哪些源像素、各占多少。 */
export function axisWeights(from: number, len: number, n: number, limit: number): { start: number; weights: number[] }[] {
  const step = len / n;
  const clamp = (v: number) => Math.min(limit - 1, Math.max(0, v));
  return Array.from({ length: n }, (_, i) => {
    if (step <= 1) {
      const c = from + (i + 0.5) * step - 0.5;
      const lo = Math.floor(c);
      const f = c - lo;
      const a = clamp(lo), b = clamp(lo + 1);
      return a === b ? { start: a, weights: [1] } : { start: a, weights: [1 - f, f] };
    }
    const s = from + i * step, e = s + step;
    const first = clamp(Math.floor(s)), last = clamp(Math.ceil(e) - 1);
    const weights: number[] = [];
    let sum = 0;
    for (let p = first; p <= last; p++) {
      const w = Math.max(0, Math.min(e, p + 1) - Math.max(s, p));
      weights.push(w);
      sum += w;
    }
    if (sum <= 0) return { start: first, weights: [1] };
    return { start: first, weights: weights.map((w) => w / sum) };
  });
}
