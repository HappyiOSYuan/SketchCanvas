/** 一句话开工指令：贴到 trunk 的 AI 会话里用。 */
export function kickoffCommand(moduleName: string, pkgDir: string, skillPath: string): string {
  return `按需求包新建 ${moduleName}：需求包 ${pkgDir}；按 ${skillPath} 执行。`;
}

/** 展开 ~ 、去掉多余的 / 与 . 、解开 ..（只做文本层面的规范化，不碰磁盘）。 */
export function normPath(p: string, home: string): string {
  let s = p.trim();
  if (s === '~') s = home;
  else if (s.startsWith('~/')) s = `${home.replace(/\/+$/, '')}/${s.slice(2)}`;
  const out: string[] = [];
  for (const seg of s.split('/')) {
    if (seg === '' || seg === '.') continue;
    if (seg === '..') out.pop();
    else out.push(seg);
  }
  return `${s.startsWith('/') ? '/' : ''}${out.join('/')}`;
}

/** 需求包是否放在 <repo>/ModuleDocs/Specs/ 下面（trunk 的 AI 读得到的位置）。 */
export function inTrunkSpecs(pkgDir: string, repo: string, home: string): boolean {
  if (!repo.trim()) return false;
  const base = `${normPath(repo, home)}/ModuleDocs/Specs/`;
  const dir = `${normPath(pkgDir, home)}/`;
  return dir.startsWith(base) && dir.length > base.length;
}

/** 家目录下的路径写成 ~/…，其余原样。 */
export function tildePath(p: string, home: string): string {
  const h = home.replace(/\/+$/, '');
  if (p === h) return '~';
  return p.startsWith(`${h}/`) ? `~/${p.slice(h.length + 1)}` : p;
}
