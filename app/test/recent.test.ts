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

  it('新的在最前、同路径去重、最多 10 条', () => {
    const d = mkdtempSync(join(tmpdir(), 'sa-recent-'));
    const f = join(d, 'sub', 'recent.json');
    for (let i = 0; i < 12; i++) addRecent(f, entry(`/p/${i}`, i));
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
