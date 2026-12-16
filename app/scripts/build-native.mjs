// 构建 macOS Vision 识别小工具 resources/navtitle。已存在且比源码新就跳过；
// swiftc 不可用或编译失败只打印一行提示（功能降级为不识别），不让整条命令失败。
import { execFileSync } from 'node:child_process';
import { existsSync, mkdirSync, statSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const src = join(root, 'native', 'navtitle.swift');
const out = join(root, 'resources', 'navtitle');

if (process.platform !== 'darwin') {
  process.stdout.write('[navtitle] 非 macOS，跳过构建（贴图时不识别导航标题）\n');
} else if (existsSync(out) && statSync(out).mtimeMs >= statSync(src).mtimeMs) {
  // 已是最新
} else {
  try {
    mkdirSync(dirname(out), { recursive: true });
    execFileSync('swiftc', ['-O', src, '-o', out], { stdio: ['ignore', 'ignore', 'pipe'] });
  } catch {
    process.stdout.write('[navtitle] 构建失败（需要 Xcode 命令行工具的 swiftc），贴图时不识别导航标题，其他功能不受影响\n');
  }
}
