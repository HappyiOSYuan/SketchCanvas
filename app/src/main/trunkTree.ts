import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs';
import { extractTypeNames, PAGE_SOURCE_EXT, safeRepoPath } from '../../../spec-core/src/load';

/** rel 必须是 Modules 或 Modules/…，不含 ..、绝对路径，也不能经符号链接逃出 repo；合法返回绝对路径。 */
function modulesPath(repo: string, rel: string): string | null {
  const parts = rel.split('/').filter(Boolean);
  if (parts[0] !== 'Modules' || parts.includes('..') || parts.includes('.')) return null;
  return safeRepoPath(repo, parts.join('/'));
}

/** 列 <repo>/<rel> 下的子目录名；rel 必须是 Modules 或 Modules/…，不含 ..。 */
export function listTrunkDirs(repo: string, rel: string): string[] {
  const abs = modulesPath(repo, rel);
  if (!abs || !existsSync(abs)) return [];
  try {
    return readdirSync(abs, { withFileTypes: true })
      .filter((e) => e.isDirectory() && !e.name.startsWith('.') && e.name !== 'node_modules')
      .map((e) => e.name)
      .sort((a, b) => a.localeCompare(b, 'zh'));
  } catch {
    return [];
  }
}

/** 选已有页面文件的树里要隐藏的根目录项：不是代码的目录 / 文件。 */
const HIDDEN_ROOT = new Set(['Pods', 'DerivedData', 'build', 'Tools', 'ModuleDocs', 'DesignMockups']);
const HIDDEN_ROOT_EXT = /\.(xcodeproj|xcworkspace|xcassets|bundle|lproj)$/;
export function isHiddenTreeName(name: string, atRoot: boolean): boolean {
  if (name.startsWith('.') || name.startsWith('_') || name === 'node_modules') return true;
  return atRoot && (HIDDEN_ROOT.has(name) || HIDDEN_ROOT_EXT.test(name));
}

/** 文件选择树用：rel 为 repo 内任意相对目录（'' = repo 根），拒绝 ..、绝对路径、符号链接逃逸。 */
function treePath(repo: string, rel: string): string | null {
  const parts = rel.split('/').filter(Boolean);
  if (parts.includes('..') || parts.includes('.')) return null;
  return safeRepoPath(repo, parts.length ? parts.join('/') : '.');
}

/** 文件选择树的子目录（从 repo 根开始；根下隐藏非代码目录，任何层隐藏 . / _ 开头）。 */
export function listTrunkPickDirs(repo: string, rel: string): string[] {
  const abs = treePath(repo, rel);
  if (!abs || !existsSync(abs)) return [];
  const atRoot = rel.split('/').filter(Boolean).length === 0;
  try {
    return readdirSync(abs, { withFileTypes: true })
      .filter((e) => e.isDirectory() && !isHiddenTreeName(e.name, atRoot))
      .map((e) => e.name)
      .sort((a, b) => a.localeCompare(b, 'zh'));
  } catch {
    return [];
  }
}

/** 列 <repo>/<rel> 下直接的 .swift / .h / .m 文件名（只读；rel 可为 repo 内任意目录，'' = 根）。 */
export function listTrunkFiles(repo: string, rel: string): string[] {
  const abs = treePath(repo, rel);
  if (!abs || !existsSync(abs)) return [];
  const atRoot = rel.split('/').filter(Boolean).length === 0;
  try {
    return readdirSync(abs, { withFileTypes: true })
      .filter((e) => e.isFile() && PAGE_SOURCE_EXT.test(e.name) && !isHiddenTreeName(e.name, atRoot))
      .map((e) => e.name)
      .sort((a, b) => a.localeCompare(b, 'zh'));
  } catch {
    return [];
  }
}

const MAX_SWIFT_BYTES = 2 * 1024 * 1024;

/** 读 repo 下某个 .swift / .h / .m 文件里的类名；路径不合法、不是 .swift、读不到、过大都返回 []。 */
export function readTrunkClasses(repo: string, rel: string): string[] {
  if (typeof rel !== 'string' || !PAGE_SOURCE_EXT.test(rel)) return [];
  const abs = safeRepoPath(repo, rel);
  if (!abs) return [];
  try {
    if (!statSync(abs).isFile() || statSync(abs).size > MAX_SWIFT_BYTES) return [];
    return extractTypeNames(rel, readFileSync(abs, 'utf8')) ?? [];
  } catch {
    return [];
  }
}
