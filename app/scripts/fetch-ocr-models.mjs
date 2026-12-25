// 下载 Windows 用的 OCR 模型（PP-OCRv6 small，PaddlePaddle 官方 ONNX，Apache-2.0）到 resources/ocr/。
// 固定到具体提交并校验 sha256；已经下载且校验通过就跳过。打 win 包前执行：npm run fetch:ocr
import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const dir = join(dirname(fileURLToPath(import.meta.url)), '..', 'resources', 'ocr');
const hf = (repo, rev, file) => `https://huggingface.co/PaddlePaddle/${repo}/resolve/${rev}/${file}`;
const DET = ['PP-OCRv6_small_det_onnx', '28fe5895c24fd108c19eb3e8479f4ab385fbfc62'];
const REC = ['PP-OCRv6_small_rec_onnx', 'b8f84f0b80c529de40b4fbb3544b84fa7233a513'];
const files = [
  { name: 'det.onnx', url: hf(...DET, 'inference.onnx'), sha256: 'd73e0058b7a8086bbd57f3d10b8bcd4ff95363f67e06e2762b5e814fe9c9410e' },
  { name: 'rec.onnx', url: hf(...REC, 'inference.onnx'), sha256: '5435fd747c9e0efe15a96d0b378d5bd157e9492ed8fd80edf08f30d02fa24634' },
  { name: 'rec.yml', url: hf(...REC, 'inference.yml'), sha256: 'ab078671bb49f06228eadccd34f1bb501e157f7a047095ffb943ba81512c77d1' }, // 字符表
];

const sha = (buf) => createHash('sha256').update(buf).digest('hex');
mkdirSync(dir, { recursive: true });
for (const f of files) {
  const out = join(dir, f.name);
  if (existsSync(out) && sha(readFileSync(out)) === f.sha256) continue;
  process.stdout.write(`[ocr] 下载 ${f.name} …\n`);
  const res = await fetch(f.url, { signal: AbortSignal.timeout(600_000) });
  if (!res.ok) throw new Error(`[ocr] ${f.name} 下载失败：HTTP ${res.status} ${f.url}`);
  const buf = Buffer.from(await res.arrayBuffer());
  const got = sha(buf);
  if (got !== f.sha256) throw new Error(`[ocr] ${f.name} 校验不符：期望 ${f.sha256}，实际 ${got}`);
  writeFileSync(`${out}.part`, buf);
  renameSync(`${out}.part`, out);
}
process.stdout.write(`[ocr] 模型就绪：${dir}\n`);
