/// <reference path="../src/preload/index.d.ts" />
import fc from 'fast-check';
import { beforeAll, describe, expect, it, vi } from 'vitest';
import { parse } from 'yaml';
import { History } from '../src/renderer/src/lib/history';
import type { HistEntry, Snap } from '../src/renderer/src/lib/history';
import type { SpecPatch } from '../src/main/saveSpec';

const cfg = { seed: 20261222, numRuns: 200 };
const snap = (n: number): Snap => ({ text: `t${n}`, positions: { a: { x: n, y: n } } });

describe('撤销 / 重做属性', () => {
  const step = fc.record({ key: fc.option(fc.constantFrom('k1', 'k2'), { nil: undefined }), gap: fc.constantFrom(0, 100, 1199, 1200, 5000) });
  it('任意编辑序列（含合并、超上限）：撤销到底再重做回原状，每一步首尾相接', () => {
    fc.assert(fc.property(fc.array(step, { maxLength: 30 }), fc.integer({ min: 1, max: 8 }), (steps, limit) => {
      const h = new History(limit);
      let t = 0;
      steps.forEach((s, i) => { t += s.gap; h.push({ label: `${i}`, before: snap(i), after: snap(i + 1), key: s.key, t }); });
      expect(h.undoStack.length).toBeLessThanOrEqual(limit);
      const undone: HistEntry[] = [];
      let cur = snap(steps.length);
      for (let e = h.takeUndo(); e; e = h.takeUndo()) { expect(e.after).toEqual(cur); cur = e.before; undone.push(e); }
      // 没超上限时能一直退回最初
      if (steps.length <= limit) expect(cur).toEqual(snap(0));
      for (let e = h.takeRedo(); e; e = h.takeRedo()) { expect(e.before).toEqual(cur); cur = e.after; }
      expect(cur).toEqual(snap(steps.length));
      expect(h.undoStack).toEqual(undone.reverse());
    }), cfg);
  });
});

describe('store.commit：写不进去就什么都不动', () => {
  let S: typeof import('../src/renderer/src/store');
  beforeAll(async () => {
    vi.stubGlobal('location', { search: '' });
    vi.stubGlobal('window', { sa: { checkText: async () => null } });
    S = await import('../src/renderer/src/store');
  });

  // 锚点被别处引用：删掉 / 改掉带锚点的值会写出解析不了的文本
  const BASE = 'module:\n  name: &n 演示\n  repo: *n\n  dir: d\nscreens: []\n';
  const bad = fc.constantFrom<SpecPatch>(
    { op: 'delete' as const, path: ['module', 'name'] },
    { path: ['module', 'name'], value: '别的名字' },
    { path: ['screens', 3], value: 'x' },
    { path: ['module', 'dir', 'deep'], value: 1 },
  );
  it('返回 false、提示、内存和历史不变', () => {
    fc.assert(fc.property(bad, fc.boolean(), (patch, after) => {
      S.store.pkg = { dir: '/pkg', readOnly: false } as never;
      S.store.specText = BASE;
      S.store.spec = parse(BASE);
      S.store.dirty = false;
      S.store.toast = null;
      const undoN = S.store.undoN;
      const good = { path: ['module', 'dir'], value: 'e' };
      const patches = patch.path[0] === 'screens' && after ? [good, patch] : [patch];
      expect(S.commit('x', patches)).toBe(false);
      expect(S.store.specText).toBe(BASE);
      expect(S.store.spec).toEqual(parse(BASE));
      expect(S.store.dirty).toBe(false);
      expect(S.store.undoN).toBe(undoN);
      expect(S.store.toast).toContain('写不进');
    }), { ...cfg, numRuns: 100 });
  });
});
