import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { buildCheckContext, checkSpec } from '../src/check.js';
import { extractObjcTypes, extractSwiftTypes, extractTypeNames, safeRepoPath } from '../src/load.js';

const FILE = 'Modules/领料/GFPickingSheetVC.swift';

function mkRepo() {
  const repo = mkdtempSync(join(tmpdir(), 'sc-ex-'));
  mkdirSync(join(repo, 'Modules/领料'), { recursive: true });
  writeFileSync(join(repo, FILE), 'import UIKit\nfinal class GFPickingSheetVC: UIViewController {\n  class func make() {}\n}\nstruct Helper {}\n');
  return repo;
}

function spec(repo: string, ex: any = { file: FILE, class: 'GFPickingSheetVC', change: 'none' }, extra: any = {}): any {
  return {
    version: 1,
    module: { name: 'm', repo, dir: 'Modules/X', prefix: 'P' },
    screens: [
      { id: 'A', title: 'A', kind: 'form', draft: 'none', design: 'direct', note: 'n', apis: 'none', on: { back: 'keep' } },
      { id: 'PickingSheet', existing: ex, ...extra },
    ],
    links: [{ from: 'A', trigger: '点', action: 'push', to: 'PickingSheet' }],
  };
}
const run = (s: any, gate: 'design' | 'accept' = 'design') => checkSpec(s, buildCheckContext(s, '/nonexistent'), { gate });
const ids = (fs: any[], id: string, level?: string) => fs.filter((f) => f.id === id && (!level || f.level === level));

test('S17：声明完整、文件和类都在 → 无 error / warn；不要求 kind/dir/design/title/apis/on', () => {
  const repo = mkRepo();
  try {
    const fs = run(spec(repo), 'accept');
    assert.deepEqual(fs.filter((f) => f.screen === 'PickingSheet' && f.level !== 'info'), []);
  } finally { rmSync(repo, { recursive: true, force: true }); }
});

test('S17：id 还是 PageN 对已有页面不报', () => {
  const repo = mkRepo();
  try {
    const s = spec(repo);
    s.screens[1].id = 'Page3';
    s.links[0].to = 'Page3';
    assert.equal(ids(run(s), 'S01', 'error').length, 0);
  } finally { rmSync(repo, { recursive: true, force: true }); }
});

test('S17：file / class / change 缺失或非法 → error（design 门）', () => {
  const repo = mkRepo();
  try {
    for (const ex of [{ class: 'X', change: 'none' }, { file: FILE, change: 'none' }, { file: FILE, class: 'X' }, { file: FILE, class: 'X', change: 'maybe' }]) {
      assert.ok(ids(run(spec(repo, ex)), 'S17', 'error').length >= 1, JSON.stringify(ex));
    }
    assert.ok(ids(run(spec(repo, 'GFPickingSheetVC')), 'S17', 'error').length >= 1);
  } finally { rmSync(repo, { recursive: true, force: true }); }
});

test('S17：modify 且 note 为空 → error；写了 note 就过', () => {
  const repo = mkRepo();
  try {
    const ex = { file: FILE, class: 'GFPickingSheetVC', change: 'modify' };
    const bad = ids(run(spec(repo, ex)), 'S17', 'error');
    assert.equal(bad.length, 1);
    assert.match(bad[0].message, /写清改什么/);
    assert.equal(ids(run(spec(repo, ex, { note: '确认后加一行提示' })), 'S17', 'error').length, 0);
  } finally { rmSync(repo, { recursive: true, force: true }); }
});

test('S17：file 不存在 → error；文件里没有这个类 → warn；路径越界当不存在', () => {
  const repo = mkRepo();
  try {
    const noFile = ids(run(spec(repo, { file: 'Modules/领料/Nope.swift', class: 'Nope', change: 'none' })), 'S17');
    assert.equal(noFile.filter((f) => f.level === 'error').length, 1);
    const noClass = ids(run(spec(repo, { file: FILE, class: 'GFOther', change: 'none' })), 'S17');
    assert.equal(noClass.filter((f) => f.level === 'warn').length, 1);
    assert.equal(noClass.filter((f) => f.level === 'error').length, 0);
    const escape = ids(run(spec(repo, { file: '../../etc/hosts', class: 'X', change: 'none' })), 'S17', 'error');
    assert.equal(escape.length, 1);
    // struct 也算
    assert.equal(ids(run(spec(repo, { file: FILE, class: 'Helper', change: 'none' })), 'S17', 'warn').length, 0);
  } finally { rmSync(repo, { recursive: true, force: true }); }
});

test('S17：change none 的已有页面出线到新页面 → warn；入线不报；modify 不报', () => {
  const repo = mkRepo();
  try {
    const s = spec(repo);
    s.links.push({ from: 'PickingSheet', trigger: '确定', action: 'push', to: 'A' });
    const w = ids(run(s), 'S17', 'warn');
    assert.equal(w.length, 1);
    assert.match(w[0].message, /改为「要改」或删掉连线/);
    assert.equal(ids(run(spec(repo)), 'S17', 'warn').length, 0);
    const m = spec(repo, { file: FILE, class: 'GFPickingSheetVC', change: 'modify' }, { note: '改跳转' });
    m.links.push({ from: 'PickingSheet', trigger: '确定', action: 'push', to: 'A' });
    assert.equal(ids(run(m), 'S17', 'warn').length, 0);
    // 出线到另一个已有页面不算
    const t = spec(repo);
    t.screens.push({ id: 'Other', existing: { file: FILE, class: 'GFPickingSheetVC', change: 'none' } });
    t.links.push({ from: 'PickingSheet', trigger: '点', action: 'push', to: 'Other' });
    assert.equal(ids(run(t), 'S17', 'warn').length, 0);
  } finally { rmSync(repo, { recursive: true, force: true }); }
});

test('S17 属 design 门：error 在 design 门计入', () => {
  const repo = mkRepo();
  try {
    const fs = run(spec(repo, { file: FILE, class: 'X' }), 'design');
    assert.equal(ids(fs, 'S17', 'error').length, 1);
  } finally { rmSync(repo, { recursive: true, force: true }); }
});

test('safeRepoPath：拒绝 .. / 绝对路径 / 符号链接逃逸', () => {
  const repo = mkRepo();
  const outside = mkdtempSync(join(tmpdir(), 'sc-out-'));
  try {
    writeFileSync(join(outside, 'secret.swift'), 'class Secret {}');
    symlinkSync(outside, join(repo, 'Modules/link'));
    assert.ok(safeRepoPath(repo, FILE));
    assert.equal(safeRepoPath(repo, '../x'), null);
    assert.equal(safeRepoPath(repo, 'Modules/../../x'), null);
    assert.equal(safeRepoPath(repo, '/etc/hosts'), null);
    assert.equal(safeRepoPath(repo, '~/x'), null);
    assert.equal(safeRepoPath(repo, ''), null);
    assert.equal(safeRepoPath(repo, 'Modules/link/secret.swift'), null);
  } finally { rmSync(repo, { recursive: true, force: true }); rmSync(outside, { recursive: true, force: true }); }
});

test('extractSwiftTypes：class / final class / struct，跳过 class func', () => {
  const src = [
    'public final class GFA: UIViewController {', '  class func make() {}', '  static var x = 1', '}',
    '@objc(GFB) open class GFB {}', 'struct GFC: View {}', '    private class Inner {}', '// class Commented', 'class GFA {}',
  ].join('\n');
  assert.deepEqual(extractSwiftTypes(src), ['GFA', 'GFB', 'GFC', 'Inner']);
});

test('extractObjcTypes：正常类、分类、类扩展、多个 @interface、注释', () => {
  const src = [
    '#import <UIKit/UIKit.h>', '@interface GFPickingVC : JLYBaseViewController <UITableViewDelegate>', '@property int a;', '@end',
    '@interface GFPickingVC (Private)', '@end', '@interface GFPickingVC ()', '@end',
    '@interface GFOther: NSObject', '@end', '// @interface Commented : NSObject', '/* @interface Block : NSObject */',
    '@interface GFBrace {', '}', '@end',
  ].join('\n');
  assert.deepEqual(extractObjcTypes(src), ['GFPickingVC', 'GFOther', 'GFBrace']);
  assert.deepEqual(extractTypeNames('a/B.h', src), ['GFPickingVC', 'GFOther', 'GFBrace']);
  assert.deepEqual(extractTypeNames('a/B.m', '@interface X : NSObject\n@end'), ['X']);
  assert.equal(extractTypeNames('a/B.md', 'x'), null);
});

test('S17：.h 文件按 @interface 判断类是否存在', () => {
  const repo = mkRepo();
  try {
    writeFileSync(join(repo, 'Modules/领料/GFOldVC.h'), '@interface GFOldVC : UIViewController\n@end\n@interface GFOldVC (Cat)\n@end\n@interface GFExt ()\n@end\n');
    const f = 'Modules/领料/GFOldVC.h';
    const ok = ids(run(spec(repo, { file: f, class: 'GFOldVC', change: 'none' })), 'S17');
    assert.equal(ok.filter((x) => x.level !== 'info').length, 0);
    const ext = ids(run(spec(repo, { file: f, class: 'GFExt', change: 'none' })), 'S17', 'warn');
    assert.equal(ext.length, 1);
    assert.match(ext[0].message, /@interface GFExt/);
    assert.equal(ids(run(spec(repo, { file: f, class: 'Nope', change: 'none' })), 'S17', 'warn').length, 1);
  } finally { rmSync(repo, { recursive: true, force: true }); }
});
