import { join, resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import { decideExternal } from '../src/renderer/src/lib/externalChange';
import { repoRoot, skillPathOf } from '../src/main/skillHome';
import { inTrunkSpecs, kickoffCommand, normPath, tildePath } from '../src/renderer/src/lib/kickoff';

const home = '/Users/me';

describe('开工指令文本', () => {
  it('一段话：模块名、需求包绝对路径、skill 路径', () => {
    const t = kickoffCommand('便签', '/Users/me/ios/ModuleDocs/Specs/便签', '/Users/me/Documents/SketchCanvas/skill/SKILL.md');
    expect(t).toBe('按需求包新建 便签：需求包 /Users/me/ios/ModuleDocs/Specs/便签；按 /Users/me/Documents/SketchCanvas/skill/SKILL.md 执行。');
    expect(t).not.toContain('\n');
  });
  it('skill 路径来源：开发 = 仓库目录；打包 = SKETCH_CANVAS_HOME，没有就 ~/Documents/SketchCanvas', () => {
    expect(repoRoot({ packaged: false, appPath: '/r/SketchCanvas/app', env: { SKETCH_CANVAS_HOME: '/x' }, home })).toBe(resolve('/r/SketchCanvas'));
    expect(repoRoot({ packaged: true, appPath: '/Applications/x', env: { SKETCH_CANVAS_HOME: '/x/sc' }, home })).toBe('/x/sc');
    expect(repoRoot({ packaged: true, appPath: '/Applications/x', env: {}, home })).toBe(join(home, 'Documents', 'SketchCanvas'));
    expect(repoRoot({ packaged: true, appPath: '/Applications/x', env: { SKETCH_CANVAS_HOME: ' ' }, home })).toBe(join(home, 'Documents', 'SketchCanvas'));
    expect(skillPathOf('/x/sc')).toBe(join('/x/sc', 'skill', 'SKILL.md'));
  });
});

describe('需求包在不在 trunk 的 ModuleDocs/Specs 下', () => {
  it('在：repo 写 ~/ 或绝对路径都认', () => {
    expect(inTrunkSpecs('/Users/me/ios/ModuleDocs/Specs/便签', '~/ios', home)).toBe(true);
    expect(inTrunkSpecs('/Users/me/ios/ModuleDocs/Specs/便签', '/Users/me/ios/', home)).toBe(true);
    expect(inTrunkSpecs('/Users/me/ios/ModuleDocs/Specs/便签/', '~/ios', home)).toBe(true);
  });
  it('不在：examples、repo 外、Specs 目录本身、仅前缀相似、repo 为空', () => {
    expect(inTrunkSpecs('/Users/me/Documents/SketchCanvas/examples/便签', '~/ios', home)).toBe(false);
    expect(inTrunkSpecs('/Users/me/ios/ModuleDocs/Specs', '~/ios', home)).toBe(false);
    expect(inTrunkSpecs('/Users/me/ios2/ModuleDocs/Specs/便签', '~/ios', home)).toBe(false);
    expect(inTrunkSpecs('/Users/me/ios/Modules/便签', '~/ios', home)).toBe(false);
    expect(inTrunkSpecs('/x/ModuleDocs/Specs/a', '', home)).toBe(false);
  });
  it('路径规范化 / ~ 缩写', () => {
    expect(normPath('~/a//b/./c/../d', home)).toBe('/Users/me/a/b/d');
    expect(tildePath('/Users/me/Downloads/x.md', home)).toBe('~/Downloads/x.md');
    expect(tildePath('/opt/x.md', home)).toBe('/opt/x.md');
    expect(tildePath('/Users/menu/x.md', home)).toBe('/Users/menu/x.md');
  });
});

describe('spec.yaml 被外部修改', () => {
  const base = { known: 'A', current: 'A' };
  it('内容没变（自己保存引起的通知）或和内存一样：忽略', () => {
    expect(decideExternal({ ...base, disk: 'A', dirty: false })).toBe('ignore');
    expect(decideExternal({ known: 'A', current: 'B', disk: 'B', dirty: true })).toBe('ignore');
    expect(decideExternal({ ...base, disk: null, dirty: true })).toBe('ignore');
  });
  it('没有未保存改动：直接重载', () => {
    expect(decideExternal({ ...base, disk: 'C', dirty: false })).toBe('reload');
  });
  it('有未保存改动：问用户（重新载入 / 保留我的改动）', () => {
    expect(decideExternal({ known: 'A', current: 'B', disk: 'C', dirty: true })).toBe('ask');
  });
});
