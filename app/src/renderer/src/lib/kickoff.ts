import { foldPath, tildePath, toSlash } from '../../../shared/paths';
import { currentPlatform } from '../../../shared/platform';

/** 一句话开工指令：贴到 trunk 的 AI 会话里用。 */
export function kickoffCommand(moduleName: string, pkgDir: string, skillPath: string): string {
  return `按需求包新建 ${moduleName}：需求包 ${pkgDir}；按 ${skillPath} 执行。`;
}

/** 应用自带流程的开工指令（一行）：先读需求包里的 ai/AI_FLOW.md。 */
export function portableKickoffCommand(moduleName: string, pkgDir: string, platform: string = currentPlatform()): string {
  const dir = toSlash(pkgDir, platform).replace(/\/+$/, '');
  return `按需求包新建 ${moduleName.replace(/\s+/g, ' ').trim()}：先读 ${dir}/ai/AI_FLOW.md，照它执行。需求包目录：${dir}`;
}

/** 展开 ~ 、去掉多余的分隔符与 . 、解开 ..（只做文本层面的规范化，不碰磁盘）。结果用 /；win32 认盘符和 UNC。 */
export function normPath(p: string, home: string, platform: string = currentPlatform()): string {
  let s = toSlash(p.trim(), platform);
  const h = toSlash(home, platform).replace(/\/+$/, '');
  if (s === '~') s = h;
  else if (s.startsWith('~/')) s = `${h}/${s.slice(2)}`;
  const root = (platform === 'win32' ? /^([A-Za-z]:\/|\/\/|\/)/ : /^\//).exec(s)?.[0] ?? '';
  const out: string[] = [];
  for (const seg of s.slice(root.length).split('/')) {
    if (seg === '' || seg === '.') continue;
    if (seg === '..') out.pop();
    else out.push(seg);
  }
  return `${root}${out.join('/')}`;
}

/** 需求包是否放在 <repo>/ModuleDocs/Specs/ 下面（trunk 的 AI 读得到的位置）。win32 不分大小写。 */
export function inTrunkSpecs(pkgDir: string, repo: string, home: string, platform: string = currentPlatform()): boolean {
  if (!repo.trim()) return false;
  const base = foldPath(`${normPath(repo, home, platform)}/ModuleDocs/Specs/`, platform);
  const dir = foldPath(`${normPath(pkgDir, home, platform)}/`, platform);
  return dir.startsWith(base) && dir.length > base.length;
}

/** 家目录下的路径写成 ~/…，其余原样（win32 下一律用 /）。 */
export { tildePath };
