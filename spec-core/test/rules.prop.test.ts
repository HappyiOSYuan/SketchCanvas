import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { spawnSync } from 'node:child_process';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import fc from 'fast-check';
import { buildCheckContext, checkGates, checkSpec } from '../src/check.js';
import { parseApiDoc } from '../src/apidoc.js';
import { GATES } from '../src/types.js';
import { spec as anySpec } from './spec.arb.js';

const opts = { seed: 20261222, numRuns: 200 };
const screen = (id: string, extra: object = {}) => ({ id, title: 't', kind: 'form', draft: 'none', design: 'direct', note: 'n', apis: 'none', on: { back: 'keep' }, ...extra });
const specOf = (screens: object[], extra: object = {}) => ({ version: 1, module: { name: 'm', repo: '.', dir: 'd', prefix: 'P' }, screens, ...extra });

test('S01：PageN 必报未起名，其他合法 id 不报', () => {
  const unnamed = (id: string) => checkSpec(specOf([screen(id)])).some((f) => f.id === 'S01' && f.message.includes('还没起名'));
  fc.assert(fc.property(fc.nat(100000), fc.stringMatching(/^[A-Z][A-Za-z0-9]{0,10}$/), (n, id) => {
    assert.ok(unnamed(`Page${n}`));
    assert.equal(unnamed(id), /^Page\d+$/.test(id));
    assert.equal(unnamed(`Page${n}X`), false);
    assert.equal(unnamed(`My${'Page'}${n}`), false);
  }), opts);
});

test('S01：module.dir 任意深度（≤8）有 .swift 才 warn', () => {
  const repo = mkdtempSync(join(tmpdir(), 'sc-dir-'));
  let k = 0;
  try {
    fc.assert(fc.property(fc.array(fc.constantFrom('a', 'b', '子'), { maxLength: 8 }), fc.constantFrom('X.swift', 'X.m', 'swift.txt', null), (parts, file) => {
      const dir = `m${k++}`;
      const deep = join(repo, dir, ...parts);
      mkdirSync(deep, { recursive: true });
      if (file) writeFileSync(join(deep, file), '');
      const s = specOf([screen('A')], { module: { name: 'm', repo, dir, prefix: 'P' } });
      const warned = checkSpec(s, buildCheckContext(s, repo)).some((f) => f.level === 'warn' && f.message.includes('已有代码'));
      assert.equal(warned, file === 'X.swift');
    }), { ...opts, numRuns: 100 });
  } finally { rmSync(repo, { recursive: true, force: true }); }
});

test('S15：ignore 里不带 field 的 "*" 使该接口不追问返回字段', () => {
  const doc = parseApiDoc('### 1. a\n- /a/x.do\n\n返回参数说明\n\n| 参数 | 类型 | 说明 |\n|---|---|---|\n| alpha | s | |\n| beta | s | |\n| page | s | 跳转 `W1` `W2` |\n');
  const ignore = fc.array(fc.record({ value: fc.constantFrom('*', 'W1', 'x'), field: fc.constantFrom(undefined, '', 'page', 'alpha'), reason: fc.constantFrom(undefined, '原因') }), { maxLength: 3 });
  fc.assert(fc.property(ignore, fc.subarray(['alpha', 'beta', 'page']), (ig, unused) => {
    const s = specOf([screen('A', { apis: [{ endpoint: 'x.do', ignore: ig, unused }] })]);
    const got = checkSpec(s, { apiDoc: doc }).some((f) => f.id === 'S15');
    const whole = ig.some((x) => x.value === '*' && !x.field);
    assert.equal(got, !whole && unused.length < 3);
  }), opts);
});

test('S07：转述写法（见… / 同… / 参见…）必报，「同步…」和原文不误报', () => {
  const s07 = (text: string) => checkSpec(specOf([screen('A', { messages: [{ component: 'toast', text }] })])).filter((f) => f.id === 'S07').length;
  fc.assert(fc.property(fc.constantFrom('见', '同', '参见', '参考', '如上', '同上'), fc.string(), fc.constantFrom('', ' ', '\n'), (head, tail, pad) => {
    const relay = head === '同' && tail.startsWith('步') ? `同上${tail}` : head + tail;
    assert.equal(s07(pad + relay), 1);
    assert.equal(s07(`${pad}同步${tail}`), 0);
  }), opts);
  fc.assert(fc.property(fc.string({ unit: 'grapheme', minLength: 1 }).filter((t) => t.trim() !== '' && !/^[见同参如]/.test(t.trim())), (t) => {
    assert.equal(s07(t), 0);
  }), opts);
});

test('三道门单调：同一条 finding 级别只升不降、条数相同、S12 不受门影响；合并接口与逐门一致', () => {
  const rank = { info: 0, warn: 1, error: 2 };
  fc.assert(fc.property(anySpec, (s) => {
    const all = checkGates(s);
    for (const g of GATES) assert.deepEqual(all[g], checkSpec(s, {}, { gate: g }));
    for (let k = 0; k < 2; k++) {
      const lo = all[GATES[k]];
      const hi = all[GATES[k + 1]];
      assert.equal(lo.length, hi.length);
      lo.forEach((f, i) => {
        assert.equal(f.id, hi[i].id);
        assert.equal(f.screen, hi[i].screen);
        assert.ok(rank[f.level] <= rank[hi[i].level]);
        assert.ok(hi[i].message.endsWith(f.message.replace(/^.*?门：/, '')));
        if (f.id === 'S12') assert.deepEqual(f, hi[i]);
      });
    }
  }), opts);
});

test('check --no-write 不产生任何文件', () => {
  const cli = fileURLToPath(new URL('../src/cli.ts', import.meta.url));
  const tsx = fileURLToPath(new URL('../node_modules/tsx/dist/cli.mjs', import.meta.url));
  // 每次要起一个进程，runs 只取很少几组参数
  fc.assert(fc.property(fc.subarray(['--json', '--suggest-tests']), fc.constantFrom('design', 'code', 'accept'), (flags, gate) => {
    const dir = mkdtempSync(join(tmpdir(), 'sc-nw-'));
    try {
      writeFileSync(join(dir, 'api.md'), '- /a/x.do\n');
      writeFileSync(join(dir, 'spec.yaml'), 'version: 1\nmodule: { name: m, repo: ., dir: d, prefix: P, sources: { api_doc: api.md } }\nscreens: [{ id: A }]\n');
      const r = spawnSync(process.execPath, [tsx, cli, join(dir, 'spec.yaml'), '--no-write', '--gate', gate, ...flags], { encoding: 'utf8' });
      assert.ok(r.stdout.length > 0, r.stderr);
      assert.deepEqual(readdirSync(dir).sort(), ['api.md', 'spec.yaml']);
    } finally { rmSync(dir, { recursive: true, force: true }); }
  }), { seed: opts.seed, numRuns: 4 });
});
