// 打 Windows 包前：把 onnxruntime.dll 需要的 VC++ 运行库从本机 Visual Studio 的可再分发目录复制到 build/win-runtime/，
// electron-builder 再放到 exe 同级（app-local 部署，只取 VC\Redist\MSVC 下的文件，不从 System32 或网上拿）。任何一个找不到就失败。
import { execFileSync } from 'node:child_process';
import { copyFileSync, existsSync, mkdirSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

export const CRT_DLLS = ['msvcp140.dll', 'msvcp140_1.dll', 'msvcp140_atomic_wait.dll', 'vcruntime140.dll', 'vcruntime140_1.dll'];

const dirs = (p) => (existsSync(p) ? readdirSync(p, { withFileTypes: true }).filter((e) => e.isDirectory()).map((e) => e.name) : []);
const newestFirst = (a, b) => b.localeCompare(a, 'en', { numeric: true });

/** redist = …\VC\Redist\MSVC；返回版本最新且五个 DLL 齐全的 x64\Microsoft.VC*.CRT 目录，没有返回 null。 */
export function findCrtDir(redist) {
  for (const version of dirs(redist).filter((v) => /^\d+\./.test(v)).sort(newestFirst)) {
    const x64 = join(redist, version, 'x64');
    for (const name of dirs(x64).filter((n) => /^Microsoft\.VC\d+\.CRT$/i.test(n)).sort(newestFirst)) {
      const dir = join(x64, name);
      const have = new Set(readdirSync(dir).map((f) => f.toLowerCase()));
      if (CRT_DLLS.every((d) => have.has(d))) return dir;
    }
  }
  return null;
}

function redistRoot() {
  const vswhere = join(process.env['ProgramFiles(x86)'] ?? 'C:\\Program Files (x86)', 'Microsoft Visual Studio', 'Installer', 'vswhere.exe');
  if (!existsSync(vswhere)) throw new Error(`找不到 vswhere.exe（${vswhere}），请先安装 Visual Studio（含 C++ 生成工具）`);
  const install = execFileSync(vswhere, ['-latest', '-products', '*', '-requires', 'Microsoft.VisualStudio.Component.VC.Tools.x86.x64', '-property', 'installationPath'], { encoding: 'utf8' }).trim();
  if (!install) throw new Error('本机没有带 C++ 生成工具的 Visual Studio');
  return join(install, 'VC', 'Redist', 'MSVC');
}

function main() {
  if (process.platform !== 'win32') throw new Error('dist:win 只能在 Windows 上运行：要从本机 Visual Studio 复制 VC++ 运行库。可以用 GitHub Actions 的 windows 工作流打包。');
  const redist = redistRoot();
  const from = findCrtDir(redist);
  if (!from) throw new Error(`${redist} 下没有齐全的 x64\\Microsoft.VC*.CRT（需要 ${CRT_DLLS.join('、')}）`);
  const out = fileURLToPath(new URL('../build/win-runtime/', import.meta.url));
  rmSync(out, { recursive: true, force: true });
  mkdirSync(out, { recursive: true });
  writeFileSync(join(out, '.gitignore'), '*\n');
  for (const d of CRT_DLLS) copyFileSync(join(from, d), join(out, d));
  process.stdout.write(`[win-runtime] 来自 ${from}\n`);
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  try { main(); } catch (e) {
    process.stderr.write(`[win-runtime] ${e.message}\n`);
    process.exit(1);
  }
}
