import { mkdtempSync, existsSync, mkdirSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { defaultRows, rowDir, rowErrors } from '../src/renderer/src/lib/pdfImport';
import { createPackageWithInbox, takeInbox } from '../src/main/create';

describe('多页 PDF 导入', () => {
  it('默认：画布里且当前包空 → 第 1 页导入当前包；开始页全部新建', () => {
    expect(defaultRows(3, '领料', true).map((r) => r.target)).toEqual(['current', 'new', 'new']);
    expect(defaultRows(2, '领料', false).map((r) => r.target)).toEqual(['new', 'new']);
    expect(defaultRows(2, null, false).map((r) => r.target)).toEqual(['new', 'new']);
  });

  it('rowErrors：模块名必填、不重复、前缀合法；跳过和导入当前不检查', () => {
    expect(rowErrors([
      { target: 'new', name: '', prefix: 'A', dir: null },
      { target: 'new', name: '拆包', prefix: 'Split', dir: null },
      { target: 'new', name: '拆包', prefix: 'Split2', dir: null },
      { target: 'new', name: '标签', prefix: '9x', dir: null },
      { target: 'skip', name: '', prefix: '', dir: null },
      { target: 'current', name: '', prefix: '', dir: null },
    ])).toEqual(['填模块名', '模块名重复', '模块名重复', '前缀只能含字母和数字，以字母开头', '', '']);
  });

  it('每页的代码目录各自独立：默认 Modules/<模块名>，可改；不能重复、不能是绝对路径', () => {
    const a = { target: 'new' as const, name: '拆包', prefix: 'Split', dir: null };
    expect(rowDir(a)).toBe('Modules/拆包');
    expect(rowErrors([a, { target: 'new', name: '标签', prefix: 'Label', dir: 'Modules/Warehouse/Label' }])).toEqual(['', '']);
    expect(rowErrors([a, { target: 'new', name: '标签', prefix: 'Label', dir: 'Modules/拆包' }])).toEqual(['代码目录和别的页重复', '代码目录和别的页重复']);
    expect(rowErrors([{ target: 'new', name: '标签', prefix: 'Label', dir: '/abs' }])).toEqual(['代码目录必须是 trunk 下的相对路径']);
  });

  it('建包时页面图放进 drafts/inbox，打开时按顺序取出并删掉', () => {
    const repo = mkdtempSync(join(tmpdir(), 'sa-pdfimport-'));
    const png = (n: number) => new Uint8Array([0x89, 0x50, 0x4e, 0x47, n]);
    const r = createPackageWithInbox({ repo, name: '拆包', prefix: 'Split', dir: 'Modules/拆包' }, [png(1), png(2)]);
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    expect(existsSync(join(r.dir, 'spec.yaml'))).toBe(true);
    const got = takeInbox(r.dir);
    expect(got.map((b) => b[4])).toEqual([1, 2]);
    expect(existsSync(join(r.dir, 'drafts', 'inbox'))).toBe(false);
    expect(takeInbox(r.dir)).toEqual([]);
    // 同名已存在且非空：不建
    expect(createPackageWithInbox({ repo, name: '拆包', prefix: 'Split', dir: 'Modules/拆包' }, [png(3)]).ok).toBe(false);
  });
});

describe('建包的保护', () => {
  it('模块名像数字 / 布尔时加引号，读回来仍是字符串', async () => {
    const { yamlStr } = await import('../src/main/create');
    expect(yamlStr('1')).toBe('"1"');
    expect(yamlStr('true')).toBe('"true"');
    expect(yamlStr('领料')).toBe('领料');
    expect(yamlStr('Page1')).toBe('Page1');
  });

  it('选了 trunk 里的子目录当根目录：拒绝并给出真正的根目录', () => {
    const trunk = mkdtempSync(join(tmpdir(), 'sa-trunk-'));
    mkdirSync(join(trunk, 'ModuleDocs'));
    mkdirSync(join(trunk, 'Modules'));
    const r = createPackageWithInbox({ repo: join(trunk, 'Modules'), name: '拆包', prefix: 'Split', dir: 'Modules/拆包' }, []);
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.message).toContain('子目录');
    expect(existsSync(join(trunk, 'Modules', 'ModuleDocs'))).toBe(false);
    expect(createPackageWithInbox({ repo: trunk, name: '拆包', prefix: 'Split', dir: 'Modules/拆包' }, []).ok).toBe(true);
  });
});
