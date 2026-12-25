/** PP-OCR 推理（onnxruntime-node，CPU）。输入已解码的位图，不依赖 Electron，单元测试里也能跑。 */
import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import type { InferenceSession } from 'onnxruntime-node';
import { parse } from 'yaml';
import type { Bitmap, Rect } from './image';
import { flattenOnWhite, resizeToTensor } from './image';
import type { EngineLine } from './ocrCore';
import { DET_MEAN, DET_STD, REC_HEIGHT, REC_MAX_WIDTH, REC_MEAN, REC_MIN_WIDTH, REC_STD, ctcChars, ctcDecode, cutByTile, dbBoxes, detPlan, mergeBoxes, readingOrder, recWidth, toLine } from './ocrCore';

/** 模型目录里要有的文件（scripts/fetch-ocr-models.mjs 下载）。 */
export const OCR_FILES = ['det.onnx', 'rec.onnx', 'rec.yml'] as const;
export const hasOcrModels = (dir: string) => OCR_FILES.every((f) => existsSync(join(dir, f)));

/** 低于这个置信度的行丢掉（PaddleOCR 的 drop_score 默认值） */
const DROP_SCORE = 0.5;
/** 一批多行并不更快，内存却更高 */
const REC_BATCH = 1;

export interface Ocr { lines(img: Bitmap): Promise<EngineLine[]> }

export async function loadOcr(dir: string): Promise<Ocr> {
  const ort = await import('onnxruntime-node');
  const opts: InferenceSession.SessionOptions = { executionProviders: ['cpu'], logSeverityLevel: 3, enableCpuMemArena: false, enableMemPattern: false };
  const det = await ort.InferenceSession.create(join(dir, 'det.onnx'), opts);
  const rec = await ort.InferenceSession.create(join(dir, 'rec.onnx'), opts);
  const cfg = parse(readFileSync(join(dir, 'rec.yml'), 'utf8'), { schema: 'failsafe' }) as { PostProcess: { character_dict: string[] } };
  const chars = ctcChars(cfg.PostProcess.character_dict);

  const detect = async (img: Bitmap): Promise<Rect[]> => {
    const plan = detPlan(img.width, img.height);
    const boxes: Rect[] = [];
    for (const t of plan) {
      const input = new Float32Array(3 * t.dw * t.dh);
      resizeToTensor(img, t.rect, t.dw, t.dh, DET_MEAN, DET_STD, input);
      const out = await det.run({ [det.inputNames[0]]: new ort.Tensor('float32', input, [1, 3, t.dh, t.dw]) });
      const map = out[det.outputNames[0]];
      const [mh, mw] = map.dims.slice(-2);
      const sx = t.rect.w / mw, sy = t.rect.h / mh;
      for (const b of dbBoxes(map.data as Float32Array, mw, mh)) {
        const box = { x: t.rect.x + b.x * sx, y: t.rect.y + b.y * sy, w: b.w * sx, h: b.h * sy };
        if (!cutByTile(box, t.rect, img.width, img.height)) boxes.push(box);
      }
    }
    return plan.length > 1 ? mergeBoxes(boxes) : boxes;
  };

  return {
    async lines(img) {
      flattenOnWhite(img);
      // 宽度相近的放一批，补位少
      const boxes = (await detect(img)).sort((a, b) => recWidth(a) - recWidth(b));
      const out: EngineLine[] = [];
      for (let i = 0; i < boxes.length; ) {
        const first = Math.max(REC_MIN_WIDTH, recWidth(boxes[i]));
        const batch = [boxes[i++]];
        // 一批的总宽有上限，超长行单独跑
        while (i < boxes.length && batch.length < REC_BATCH && Math.max(first, recWidth(boxes[i])) * (batch.length + 1) <= REC_MAX_WIDTH) batch.push(boxes[i++]);
        const width = Math.max(REC_MIN_WIDTH, ...batch.map(recWidth));
        const per = 3 * width * REC_HEIGHT;
        const input = new Float32Array(per * batch.length); // 补位是 0（归一化后的中灰），与 PaddleOCR 一致
        batch.forEach((b, k) => resizeToTensor(img, b, recWidth(b), REC_HEIGHT, REC_MEAN, REC_STD, input, width, k * per));
        const res = await rec.run({ [rec.inputNames[0]]: new ort.Tensor('float32', input, [batch.length, 3, REC_HEIGHT, width]) });
        const t = res[rec.outputNames[0]];
        const [, steps, classes] = t.dims;
        if (classes !== chars.length) throw new Error(`rec classes ${classes} != dict ${chars.length}`);
        batch.forEach((b, k) => {
          const d = ctcDecode(t.data as Float32Array, steps, classes, chars, k * steps * classes);
          if (d.text && d.conf >= DROP_SCORE) out.push(toLine(b, d.text, d.conf, img.width, img.height));
        });
      }
      return readingOrder(out);
    },
  };
}
