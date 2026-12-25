import { mkdirSync, mkdtempSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { resolveDraftPath } from '../src/main/draft';

describe('sa-draft 协议路径', () => {
  const root = mkdtempSync(join(tmpdir(), 'sa-draft-'));
  const pkg = join(root, 'pkg');
  mkdirSync(join(pkg, 'drafts'), { recursive: true });
  writeFileSync(join(pkg, 'drafts', 'A.png'), 'x');
  writeFileSync(join(pkg, 'spec.yaml'), 'version: 1\n');
  writeFileSync(join(root, 'secret.png'), 'x');
  symlinkSync(join(root, 'secret.png'), join(pkg, 'drafts', 'link.png'));

  it('包内图片可读（含中文名与 URL 编码）', () => {
    expect(resolveDraftPath(pkg, '/drafts/A.png')).toMatch(/drafts[\\/]A\.png$/);
    writeFileSync(join(pkg, 'drafts', '便签.png'), 'x');
    expect(resolveDraftPath(pkg, '/drafts/' + encodeURIComponent('便签.png'))).toMatch(/便签\.png$/);
  });

  it('包外路径一律拒绝：.. 穿越、编码的 ..、绝对路径、符号链接', () => {
    expect(resolveDraftPath(pkg, '/../secret.png')).toBeNull();
    expect(resolveDraftPath(pkg, '/drafts/..%2F..%2Fsecret.png')).toBeNull();
    expect(resolveDraftPath(pkg, '/drafts/%2e%2e/%2e%2e/secret.png')).toBeNull();
    expect(resolveDraftPath(pkg, '//' + join(root, 'secret.png'))).toBeNull();
    expect(resolveDraftPath(pkg, '/drafts/link.png')).toBeNull();
  });

  it('非图片、不存在、没打开需求包都拒绝', () => {
    expect(resolveDraftPath(pkg, '/spec.yaml')).toBeNull();
    expect(resolveDraftPath(pkg, '/drafts/none.png')).toBeNull();
    expect(resolveDraftPath(null, '/drafts/A.png')).toBeNull();
    expect(resolveDraftPath(pkg, '/')).toBeNull();
  });
});
