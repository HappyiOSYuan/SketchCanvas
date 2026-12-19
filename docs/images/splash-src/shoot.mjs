// 用本机 Chrome 逐帧调用 window.render(t) 并截图，25fps
// 用法：node shoot.mjs <帧输出目录>
import { chromium } from 'playwright';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
const dir = path.dirname(fileURLToPath(import.meta.url));
const fps = 25, out = process.argv[2];
if (!out) { console.error('用法：node shoot.mjs <帧输出目录>'); process.exit(2); }
fs.rmSync(out, { recursive: true, force: true }); fs.mkdirSync(out, { recursive: true });
const b = await chromium.launch({ channel: 'chrome' });
const p = await b.newPage({ viewport: { width: 960, height: 360 }, deviceScaleFactor: 1 });
await p.goto('file://' + path.join(dir, 'splash.html'));
await p.evaluate(() => document.fonts.ready);
const n = Math.round(await p.evaluate(() => DURATION) * fps);
for (let i = 0; i < n; i++) {
  await p.evaluate(t => render(t), i / fps);
  await p.screenshot({ path: path.join(out, `f${String(i).padStart(4, '0')}.png`) });
}
await b.close();
console.log(n, 'frames');
