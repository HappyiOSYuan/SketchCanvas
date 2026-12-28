import { mkdtempSync, existsSync, mkdirSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { closePdfImport, defaultRows, filterRows, openPdfImport, pdfImport, rowDir, rowErrors, rowStates, summarize } from '../src/renderer/src/lib/pdfImport';
import { clearInboxItem, createPackageWithInbox, peekInbox, readThumb } from '../src/main/create';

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

  it('建包时页面图放进 drafts/inbox；peek 不删，clear 一张一张删，空了删目录；缩略图另存', () => {
    const repo = mkdtempSync(join(tmpdir(), 'sa-pdfimport-'));
    const png = (n: number) => new Uint8Array([0x89, 0x50, 0x4e, 0x47, n]);
    const r = createPackageWithInbox({ repo, name: '拆包', prefix: 'Split', dir: 'Modules/拆包' }, [png(1), png(2)], (p) => new Uint8Array([9, p[4]]));
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    expect(existsSync(join(r.dir, 'spec.yaml'))).toBe(true);
    expect([...readThumb(r.dir)!]).toEqual([9, 1]);
    const got = peekInbox(r.dir);
    expect(got.map((b) => b.png[4])).toEqual([1, 2]);
    expect(got.map((b) => b.file)).toEqual(['01.png', '02.png']);
    // 取消拆图 = 不 clear：下次还在
    expect(peekInbox(r.dir)).toHaveLength(2);
    clearInboxItem(r.dir, '../../spec.yaml');
    expect(existsSync(join(r.dir, 'spec.yaml'))).toBe(true);
    clearInboxItem(r.dir, '01.png');
    expect(peekInbox(r.dir).map((b) => b.file)).toEqual(['02.png']);
    clearInboxItem(r.dir, '02.png');
    expect(existsSync(join(r.dir, 'drafts', 'inbox'))).toBe(false);
    expect(peekInbox(r.dir)).toEqual([]);
    // 没有 thumb 函数就不写缩略图
    const r2 = createPackageWithInbox({ repo, name: '标签', prefix: 'Label', dir: 'Modules/标签' }, [png(3)]);
    if (r2.ok) expect(readThumb(r2.dir)).toBeNull();
    // 同名已存在且非空：不建
    expect(createPackageWithInbox({ repo, name: '拆包', prefix: 'Split', dir: 'Modules/拆包' }, [png(3)]).ok).toBe(false);
  });
});

describe('汇总与筛选', () => {
  const rows = [
    { target: 'new' as const, name: '拆包', prefix: 'Split', dir: null },
    { target: 'new' as const, name: '', prefix: '', dir: null },
    { target: 'skip' as const, name: '', prefix: '', dir: null },
    { target: 'current' as const, name: '', prefix: '', dir: null },
  ];
  it('summarize：新建 / 跳过 / 导入当前 / 有错的个数', () => {
    // 第 2 行只是还没填（不算错）
    expect(summarize(rows, rowErrors(rows))).toEqual({ created: 2, skipped: 1, current: 1, errors: 0, todo: 1 });
    const dup = [{ target: 'new' as const, name: 'a', prefix: 'A', dir: null }, { target: 'new' as const, name: 'a', prefix: 'B', dir: null }];
    expect(summarize(dup, rowErrors(dup))).toMatchObject({ errors: 2, todo: 0 });
    expect(rowStates(dup, rowErrors(dup))).toEqual(['err', 'err']);
    expect(rowStates(rows, rowErrors(rows))).toEqual(['ok', 'todo', 'skip', 'cur']);
  });
  it('filterRows：全部 / 新建 / 跳过 / 有错', () => {
    const errs = rowErrors(rows);
    expect(filterRows(rows, errs, 'all')).toEqual([0, 1, 2, 3]);
    expect(filterRows(rows, errs, 'new')).toEqual([0, 1]);
    expect(filterRows(rows, errs, 'skip')).toEqual([2]);
    expect(filterRows(rows, errs, 'err')).toEqual([]);
    const dup = [{ target: 'new' as const, name: 'a', prefix: 'A', dir: null }, { target: 'new' as const, name: 'a', prefix: 'B', dir: null }];
    expect(filterRows(dup, rowErrors(dup), 'err')).toEqual([0, 1]);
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

describe('checkRepo', () => {
  it('空 / 不存在 / 子目录 / 正常', async () => {
    const { checkRepo } = await import('../src/main/create');
    const trunk = mkdtempSync(join(tmpdir(), 'sa-trunk-'));
    mkdirSync(join(trunk, 'ModuleDocs'));
    mkdirSync(join(trunk, 'Modules'));
    expect(checkRepo('  ').state).toBe('empty');
    expect(checkRepo(join(trunk, 'nope')).state).toBe('missing');
    const r = checkRepo(join(trunk, 'Modules'));
    expect(r.state).toBe('inside');
    expect(r.root && join(trunk).replace(/\\/g, '/').endsWith(r.root.replace(/^~/, ''))).toBe(true);
    expect(checkRepo(trunk).state).toBe('ok');
  });
});

describe('弹窗关闭时机', () => {
  const open = () => openPdfImport({ pages: [], total: 0, currentName: null, currentEmpty: false });

  it('open-first 返回结果后弹窗留着，closePdfImport 才关', async () => {
    const p = open();
    pdfImport.state!.resolve({ current: [], created: [], action: 'open-first' });
    expect((await p)?.action).toBe('open-first');
    expect(pdfImport.state).not.toBeNull();
    closePdfImport();
    expect(pdfImport.state).toBeNull();
  });

  it('其它结果当场关', async () => {
    for (const r of [null, { current: [], created: [], action: 'back' as const }, { current: [0], created: [], action: null }]) {
      const p = open();
      pdfImport.state!.resolve(r);
      expect(await p).toEqual(r);
      expect(pdfImport.state).toBeNull();
    }
  });
});
