import { join, resolve } from 'node:path';

/** 仓库根：开发时 = 仓库目录；打包后读 SKETCH_CANVAS_HOME，没有就用 ~/Documents/SketchCanvas。 */
export function repoRoot(opts: { packaged: boolean; appPath: string; env: Record<string, string | undefined>; home: string }): string {
  if (!opts.packaged) return resolve(opts.appPath, '..');
  const e = opts.env.SKETCH_CANVAS_HOME?.trim();
  return e ? e : join(opts.home, 'Documents', 'SketchCanvas');
}

export function skillPathOf(root: string): string {
  return join(root, 'skill', 'SKILL.md');
}
