// 构建 macOS 原生小工具：resources/navtitle（Vision 识别文字）、resources/pdfpages（PDFKit 把 PDF 每页渲染成 PNG）。
// 已存在且比源码新就跳过；swiftc 不可用或编译失败只打印一行提示（对应功能降级），不让整条命令失败。
import { execFileSync } from 'node:child_process';
import { existsSync, mkdirSync, rmSync, statSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const tools = [
  { name: 'navtitle', off: '贴图时不识别导航标题' },
  { name: 'pdfpages', off: '不能粘贴 / 拖入 PDF' },
];

// 通用二进制：Apple 芯片 + Intel 各编一份再合并；最低系统 macOS 13（PDFKit / Vision 文字识别都早于此）
const MIN_OS = '13.0';
const ARCHS = ['arm64', 'x86_64'];
const archsOf = (f) => { try { return execFileSync('lipo', ['-archs', f], { encoding: 'utf8' }).trim().split(/\s+/); } catch { return []; } };
const upToDate = (out, src) => existsSync(out) && statSync(out).mtimeMs >= statSync(src).mtimeMs && ARCHS.every((a) => archsOf(out).includes(a));

for (const t of tools) {
  const src = join(root, 'native', `${t.name}.swift`);
  const out = join(root, 'resources', t.name);
  if (process.platform !== 'darwin') {
    process.stdout.write(`[${t.name}] 非 macOS，跳过构建（${t.off}）\n`);
  } else if (!upToDate(out, src)) {
    try {
      mkdirSync(dirname(out), { recursive: true });
      const parts = ARCHS.map((a) => {
        const o = `${out}.${a}`;
        execFileSync('swiftc', ['-O', '-target', `${a}-apple-macos${MIN_OS}`, src, '-o', o], { stdio: ['ignore', 'ignore', 'pipe'] });
        return o;
      });
      execFileSync('lipo', ['-create', ...parts, '-output', out]);
      for (const p of parts) rmSync(p, { force: true });
    } catch {
      process.stdout.write(`[${t.name}] 构建失败（需要 Xcode 命令行工具的 swiftc），${t.off}，其他功能不受影响\n`);
    }
  }
}
