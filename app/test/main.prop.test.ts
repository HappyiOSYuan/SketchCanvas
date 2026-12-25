import { existsSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import fc from 'fast-check';
import { afterAll, describe, expect, it } from 'vitest';
import { parse } from 'yaml';
import { buildSkeleton, checkRepo, enclosingTrunk, inboxFiles, tildify, yamlStr } from '../src/main/create';
import { commitSave, discardUnsaved, markInboxDone, renameTracked, resetPending, writeTracked } from '../src/main/pending';
import { MAX_RECENT, addRecent, readRecent } from '../src/main/recent';
import type { RecentEntry } from '../src/shared/api';

const cfg = { seed: 20261222, numRuns: 100 };
const root = mkdtempSync(join(tmpdir(), 'sa-prop-'));
afterAll(() => rmSync(root, { recursive: true, force: true }));
let n = 0;
const fresh = () => { const d = join(root, String(++n)); mkdirSync(d, { recursive: true }); return d; };

/** 长得像 YAML 语法 / 数字 / 布尔的字符串，加上任意单行字符串 */
const line = fc.oneof(
  fc.string({ unit: 'binary', maxLength: 12 }),
  fc.string({ unit: fc.constantFrom(...'-+.~/_0123456789eExXobnulltrueyesnofaNI:#?&*!|>%@`\'"[]{}, 中'), maxLength: 8 }),
  fc.constantFrom('-', '--', '---', '...', '.', '..', '~', '.inf', '-.Inf', '.NaN', '1', '0x1F', '0o7', '1e3', '1_000', 'true', 'Null', 'off', 'y', '2026-12-22'),
).filter((s) => !/[\r\n]/.test(s));

describe('建包属性', () => {
  it('yamlStr：任意单行字符串写出去读回来相同', () => {
    fc.assert(fc.property(line, (s) => {
      expect(parse(`k: ${yamlStr(s)}\nz: 1\n`)).toEqual({ k: s, z: 1 });
      // 别的工具可能按 YAML 1.1 读（yes / on 会变布尔）
      expect((parse(`k: ${yamlStr(s)}\n`, { version: '1.1' }) as { k: unknown }).k).toBe(s);
    }), { ...cfg, numRuns: 500 });
  });

  it('模块名像数字 / 布尔 / null 也仍是字符串', () => {
    fc.assert(fc.property(line, line, (name, dir) => {
      const m = (parse(buildSkeleton({ repo: '/r', name, prefix: 'P', dir })) as { module: Record<string, unknown> }).module;
      expect(m).toEqual({ name, repo: '/r', dir, prefix: 'P' });
    }), { ...cfg, numRuns: 200 });
  });

  it('选到 trunk 任意深度的子目录都给出真正的根；根本身通过', () => {
    const seg = fc.constantFrom('a', 'Specs', 'Modules', '中 文', 'ModuleDocsX');
    fc.assert(fc.property(fc.array(seg, { minLength: 1, maxLength: 6 }), fc.boolean(), (segs, viaDocs) => {
      const trunk = fresh();
      mkdirSync(join(trunk, 'ModuleDocs'));
      const sub = join(trunk, ...(viaDocs ? ['ModuleDocs'] : []), ...segs);
      mkdirSync(sub, { recursive: true });
      expect(enclosingTrunk(sub)).toBe(trunk);
      // 界面显示和存下来的根目录走 tildify（win32 一律用 /）
      expect(checkRepo(sub)).toEqual({ state: 'inside', root: tildify(trunk) });
      expect(checkRepo(trunk)).toEqual({ state: 'ok' });
    }), { ...cfg, numRuns: 40 });
  });
});

describe('未落盘副作用属性', () => {
  const rel = fc.constantFrom('drafts/a.png', 'drafts/b.png', 'drafts/old.png', 'drafts/notes/c.png', 'drafts/overview/d.png');
  const op = fc.oneof(
    fc.record({ t: fc.constant('write' as const), a: rel, b: rel }),
    fc.record({ t: fc.constant('rename' as const), a: rel, b: rel }),
    fc.record({ t: fc.constant('done' as const), a: rel, b: rel }),
  );
  it('任意写 / 改名序列：不保存 = 新图全删、原有图和 inbox 不动；保存 = 新图都留、拆完的 inbox 才删', () => {
    fc.assert(fc.property(fc.array(op, { maxLength: 8 }), fc.boolean(), (ops, save) => {
      resetPending();
      const dir = fresh();
      mkdirSync(join(dir, 'drafts', 'inbox'), { recursive: true });
      for (const f of ['old.png', 'inbox/01.png', 'inbox/02.png']) writeFileSync(join(dir, 'drafts', f), 'x');
      const has = new Set(['drafts/old.png']);
      const made = new Set<string>(); // 本次新建、还在的文件
      let done = false;
      for (const o of ops) {
        if (o.t === 'write') {
          expect(writeTracked(dir, o.a, new Uint8Array([1]))).toBe(true);
          if (!has.has(o.a)) made.add(o.a);
          has.add(o.a);
        } else if (o.t === 'rename') {
          // 只看改名新图到空位置（画布改页面名的情况）
          if (!made.has(o.a) || has.has(o.b)) continue;
          expect(renameTracked(dir, o.a, o.b)).toBe(true);
          for (const s of [has, made]) { s.delete(o.a); s.add(o.b); }
        } else { markInboxDone(dir, '01.png'); done = true; }
      }
      if (save) commitSave(dir);
      else discardUnsaved(dir);
      expect(existsSync(join(dir, 'drafts', 'old.png'))).toBe(true);
      for (const f of made) expect(existsSync(join(dir, f))).toBe(save);
      expect(inboxFiles(dir)).toEqual(save && done ? ['02.png'] : ['01.png', '02.png']);
    }), { ...cfg, numRuns: 60 });
  });
});

describe('最近列表属性', () => {
  const add = fc.record({ p: fc.oneof(fc.nat({ max: 2 }), fc.nat({ max: 60 })), batch: fc.option(fc.constantFrom('b1', 'b2'), { nil: undefined }), page: fc.integer({ min: 1, max: 5 }) });
  it('任意打开序列：按路径去重、最新在前、不超过上限、批次号沿用', () => {
    fc.assert(fc.property(fc.array(add, { minLength: 1, maxLength: 50, size: 'max' }), (seq) => {
      const file = join(fresh(), 'recent.json');
      let model: { path: string; batch?: string; batchPage?: number }[] = [];
      for (const a of seq) {
        const path = `/p/${a.p}`;
        const entry: RecentEntry = { path, name: 'n', pages: 0, designErrors: 0, designWarns: 0, openedAt: 0, ...(a.batch ? { batch: a.batch, batchPage: a.page } : {}) };
        addRecent(file, entry);
        const prev = model.find((e) => e.path === path);
        const kept = a.batch ? { batch: a.batch, batchPage: a.page } : { batch: prev?.batch, batchPage: prev?.batchPage };
        model = [{ path, ...kept }, ...model.filter((e) => e.path !== path)].slice(0, MAX_RECENT);
      }
      const got = readRecent(file);
      expect(got.map((e) => [e.path, e.batch, e.batchPage])).toEqual(model.map((e) => [e.path, e.batch, e.batchPage]));
    }), { ...cfg, numRuns: 25 });
  });
});
