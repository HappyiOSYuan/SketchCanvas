import { mkdirSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { MAX_RECENT, addRecent, listRecent, readRecent } from '../src/main/recent';

const entry = (path: string, n = 0) => ({ path, name: path, pages: n, designErrors: 0, designWarns: 0, openedAt: n });

describe('recent.json', () => {
  it('不存在或坏文件读成空列表', () => {
    const d = mkdtempSync(join(tmpdir(), 'sa-recent-'));
    expect(readRecent(join(d, 'recent.json'))).toEqual([]);
    writeFileSync(join(d, 'bad.json'), '{oops');
    expect(readRecent(join(d, 'bad.json'))).toEqual([]);
  });

  it('新的在最前、同路径去重、最多 MAX_RECENT（30）条', () => {
    const d = mkdtempSync(join(tmpdir(), 'sa-recent-'));
    const f = join(d, 'sub', 'recent.json');
    expect(MAX_RECENT).toBe(30);
    for (let i = 0; i < MAX_RECENT + 2; i++) addRecent(f, entry(`/p/${i}`, i));
    addRecent(f, entry('/p/5', 99));
    const list = readRecent(f);
    expect(list).toHaveLength(MAX_RECENT);
    expect(list[0].path).toBe('/p/5');
    expect(list.filter((e) => e.path === '/p/5')).toHaveLength(1);
    expect(JSON.parse(readFileSync(f, 'utf8'))).toHaveLength(MAX_RECENT);
  });

  it('路径失效（没有 spec.yaml）的标 exists=false', () => {
    const d = mkdtempSync(join(tmpdir(), 'sa-recent-'));
    const good = join(d, 'good');
    mkdirSync(good);
    writeFileSync(join(good, 'spec.yaml'), 'version: 1\n');
    const f = join(d, 'recent.json');
    addRecent(f, entry(good));
    addRecent(f, entry(join(d, 'gone')));
    const list = listRecent(f);
    expect(list.find((e) => e.path === good)!.exists).toBe(true);
    expect(list.find((e) => e.path.endsWith('gone'))!.exists).toBe(false);
  });
});

describe('PDF 批次', () => {
  it('batch 字段读写保留；重新打开（不带 batch）沿用原批次', () => {
    const d = mkdtempSync(join(tmpdir(), 'sa-recent-'));
    const f = join(d, 'recent.json');
    addRecent(f, { ...entry('/p/a', 1), batch: '111' });
    expect(readRecent(f)[0].batch).toBe('111');
    addRecent(f, entry('/p/a', 2));
    expect(readRecent(f)[0].batch).toBe('111');
    addRecent(f, entry('/p/b', 3));
    expect(readRecent(f).find((e) => e.path === '/p/b')!.batch).toBeUndefined();
  });

  it('listRecent：批次里的包现读页数、看 inbox 里还有没有图（pendingSplit）；没批次的不带', () => {
    const d = mkdtempSync(join(tmpdir(), 'sa-recent-'));
    const mk = (n: string, screens: string, inbox: boolean) => {
      const p = join(d, n);
      mkdirSync(join(p, 'drafts', 'inbox'), { recursive: true });
      writeFileSync(join(p, 'spec.yaml'), `version: 1\nscreens:${screens}\n`);
      if (inbox) writeFileSync(join(p, 'drafts', 'inbox', '01.png'), 'x');
      return p;
    };
    const a = mk('a', ' []', true);
    const b = mk('b', '\n  - id: P1\n  - id: P2', false);
    const c = mk('c', ' []', false);
    const f = join(d, 'recent.json');
    addRecent(f, { ...entry(a), batch: '5' });
    addRecent(f, { ...entry(b, 9), batch: '5' });
    addRecent(f, entry(c));
    const list = listRecent(f);
    const get = (p: string) => list.find((e) => e.path === p)!;
    expect(get(a).pendingSplit).toBe(true);
    expect(get(b).pendingSplit).toBe(false);
    expect(get(b).pages).toBe(2);
    expect(get(c).pendingSplit).toBeUndefined();
  });

  it('pdfBatchGroup：取最近批次，有待拆才分组，同批次不在 rest 里重复', async () => {
    const { pdfBatchGroup } = await import('../src/renderer/src/lib/recentBatch');
    const e = (p: string, batch: string | undefined, pending: boolean | undefined, t: number) => ({ ...entry(p, 0), openedAt: t, batch, pendingSplit: pending, exists: true });
    const list = [e('/n1', '200', false, 3), e('/n2', '200', true, 2), e('/o', '100', true, 1), e('/x', undefined, undefined, 0)];
    const r = pdfBatchGroup(list);
    expect(r.group!.items.map((i) => i.path)).toEqual(['/n2', '/n1']);
    expect(r.group!.total).toBe(2);
    expect(r.group!.done).toBe(1);
    expect(r.group!.next!.path).toBe('/n2');
    expect(r.rest.map((i) => i.path)).toEqual(['/o', '/x']);
    const done = pdfBatchGroup([e('/n1', '200', false, 3), e('/x', undefined, undefined, 0)]);
    expect(done.group).toBeNull();
    expect(done.rest).toHaveLength(2);
  });
});

describe('pdfBatchGroup 顺序', () => {
  it('按 PDF 页序排，重新打开（openedAt 变大）不打乱，且页序跨 addRecent 保留', async () => {
    const { pdfBatchGroup } = await import('../src/renderer/src/lib/recentBatch');
    const e = (name: string, batchPage: number, openedAt: number) => ({ path: `/p/${name}`, name, pages: 0, designErrors: 0, designWarns: 0, openedAt, batch: '100', batchPage, pendingSplit: true });
    const r = pdfBatchGroup([e('c', 3, 50), e('a', 1, 40), e('b', 2, 10)]);
    expect(r.group?.items.map((x) => x.name)).toEqual(['a', 'b', 'c']);
    const { mkdtempSync } = await import('node:fs');
    const { tmpdir } = await import('node:os');
    const { join } = await import('node:path');
    const { addRecent, readRecent } = await import('../src/main/recent');
    const f = join(mkdtempSync(join(tmpdir(), 'sa-recent-')), 'recent.json');
    addRecent(f, { path: '/p/a', name: 'a', pages: 0, designErrors: 0, designWarns: 0, openedAt: 1, batch: '100', batchPage: 2 });
    addRecent(f, { path: '/p/a', name: 'a', pages: 3, designErrors: 0, designWarns: 0, openedAt: 2 });
    expect(readRecent(f)[0]).toMatchObject({ batch: '100', batchPage: 2, pages: 3 });
  });
});

import { checkTrashable, removeRecent } from '../src/main/recent';
import { homedir } from 'node:os';

describe('移除 / 删除检查', () => {
  it('removeRecent 只去掉那一条并写盘', () => {
    const d = mkdtempSync(join(tmpdir(), 'sa-recent-'));
    const f = join(d, 'recent.json');
    addRecent(f, entry('/p/a', 1));
    addRecent(f, entry('/p/b', 2));
    const list = removeRecent(f, '/p/a');
    expect(list.map((e) => e.path)).toEqual(['/p/b']);
    expect(readRecent(f).map((e) => e.path)).toEqual(['/p/b']);
    expect(removeRecent(f, '/p/none')).toHaveLength(1);
  });

  it('checkTrashable：无 spec.yaml / 不在列表 / 家目录 / 根目录拒绝，正常通过', () => {
    const d = mkdtempSync(join(tmpdir(), 'sa-recent-'));
    const pkg = join(d, 'pkg');
    mkdirSync(pkg);
    const bare = join(d, 'bare');
    mkdirSync(bare);
    writeFileSync(join(pkg, 'spec.yaml'), 'version: 1\n');
    const list = [entry(pkg), entry(bare), entry(homedir()), entry('/')];
    expect(checkTrashable(pkg, list, homedir())).toEqual({ ok: true });
    expect(checkTrashable(bare, list, homedir()).ok).toBe(false);
    expect(checkTrashable(join(d, 'other'), list, homedir()).ok).toBe(false);
    expect(checkTrashable(pkg, [], homedir()).ok).toBe(false);
    expect(checkTrashable(homedir(), list, homedir()).ok).toBe(false);
    expect(checkTrashable('/', list, homedir()).ok).toBe(false);
  });
});
