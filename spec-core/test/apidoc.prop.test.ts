import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import fc from 'fast-check';
import { parseApiDoc } from '../src/apidoc.js';
import { API_DOC_LOCK_FILE, diffApiDocs, readApiDocLock, sha256, writeApiDocLock } from '../src/apidiff.js';
import { readApiDocCached } from '../src/load.js';

const opts = { seed: 20261222, numRuns: 200 };
const path = fc.tuple(fc.constantFrom('sale', 'a', 'x_1'), fc.constantFrom('get', 'add', 'list2', 'b')).map(([a, b]) => `/${a}/${b}.do`);
const FRAGMENTS = ['# 1、标题', '### 12.1 子', '```', '', '简要描述：', '- 名称', '接口名1：查看', '请求方式：', '- POST', '返回参数说明', '返回', '| 参数 | 类型 | 说明 |', '| 参数 | 必选 | 说明 |', '|---|---|---|', '| page | s | 跳转 `W1` `W2` |', '| id | 是 | x |', '正文提到 /m/n.do'];
const doc = fc.array(fc.oneof(fc.constantFrom(...FRAGMENTS), path.map((p) => `- ${p}`)), { maxLength: 30 }).map((l) => l.join('\n'));

test('接口文档：CRLF 与 LF 解析相同；同一路径只出一条', () => {
  fc.assert(fc.property(doc, (md) => {
    const d = parseApiDoc(md);
    assert.deepEqual(parseApiDoc(md.replace(/\n/g, '\r\n')), d);
    assert.equal(new Set(d.entries.map((e) => e.endpoint)).size, d.entries.length);
  }), opts);
});

const STYLES: ((p: string) => string)[] = [
  (p) => `- ${p}`, (p) => `- \`${p}\`　方式：JSON`, (p) => `接口链接：${p}`, (p) => `接口地址: ${p}`, (p) => `<p>接口名:${p}</p>`,
  (p) => `**请求URL：** ${p}`, (p) => `**请求URL：**\n- ${p}`, (p) => `GET ${p}`, (p) => `> ${p}`, (p) => `\`${p}\` 安卓`, (p) => `接口：\`${p}\``, (p) => p,
];
test('接口文档：各种接口行写法得到同一路径；正文里另提到的路径不算', () => {
  fc.assert(fc.property(path, fc.constantFrom(...STYLES), (p, style) => {
    assert.deepEqual(parseApiDoc(`# 1、标题\n\n${style(p)}\n\n原 /old/gone.do 已下线\n`).entries.map((e) => e.endpoint), [p]);
  }), opts);
});

test('接口文档：代码围栏里的路径不算', () => {
  fc.assert(fc.property(doc.map((d) => d.replace(/```/g, '')), fc.constantFrom(...STYLES), fc.constantFrom('```', '~~~'), (md, style, f) => {
    const hidden = '/fenced/only.do';
    const d = parseApiDoc(`${md}\n${f}\n${style(hidden)}\n请求 ${hidden}\n${f}\n`);
    assert.ok(d.entries.every((e) => e.endpoint !== hidden));
  }), opts);
});

// ---------- 换版
interface Api { values: string[]; required: string[]; extra: string[] }
const api: fc.Arbitrary<Api> = fc.record({
  values: fc.uniqueArray(fc.constantFrom('W1', 'W2', 'W3', 'AK9'), { minLength: 2, maxLength: 3 }),
  required: fc.uniqueArray(fc.constantFrom('id', 'num'), { maxLength: 2 }),
  extra: fc.uniqueArray(fc.constantFrom('title', 'mode'), { maxLength: 2 }),
});
const model = fc.record({ apis: fc.array(api, { minLength: 2, maxLength: 4 }), used: fc.nat(), target: fc.nat() });
const render = (apis: Api[], names: string[]) => apis.map((a, i) => [
  `### ${i + 1}. 接口${i}`, `- /m/${names[i]}.do`, '', '| 参数 | 必填 | 说明 |', '|---|---|---|', ...a.required.map((r) => `| ${r} | 是 | x |`), '| opt | 否 | x |', '',
  '返回参数说明', '', '| 参数 | 类型 | 说明 |', '|---|---|---|', `| page | s | 跳转页面 ${a.values.map((v) => `\`${v}\``).join(' ')} |`, ...a.extra.map((e) => `| ${e} | s | n |`), '',
].join('\n')).join('\n');
const names = (n: number) => Array.from({ length: n }, (_, i) => `api${i}`);
const specUsing = (ids: string[]) => ({ screens: [{ id: 'A', apis: ids.map((n) => ({ endpoint: `${n}.do`, branches: ['page'] })) }] });

test('换版：自己对自己无变化；改引用接口的取值 / 必填 / 路径必被发现；没引用的怎么改都不报', () => {
  fc.assert(fc.property(model, fc.constantFrom('values', 'required', 'path'), fc.boolean(), ({ apis, used, target }, what, hitUsed) => {
    const n = names(apis.length);
    const u = used % apis.length;
    const t = hitUsed ? u : (u + 1 + (target % (apis.length - 1))) % apis.length;
    const next = apis.map((a) => ({ ...a }));
    const nn = [...n];
    if (what === 'values') next[t].values = [...next[t].values, 'ZZ9'];
    if (what === 'required') next[t].required = [...next[t].required, 'fresh'];
    if (what === 'path') nn[t] = 'renamed';
    const oldDoc = parseApiDoc(render(apis, n));
    const spec = specUsing([n[u]]);
    assert.deepEqual(diffApiDocs(oldDoc, parseApiDoc(render(apis, n)), spec), []);
    const changes = diffApiDocs(oldDoc, parseApiDoc(render(next, nn)), spec);
    if (!hitUsed) assert.deepEqual(changes, []);
    else assert.ok(changes.some((c) => c.kind === { values: 'branch_values_changed', required: 'param_required_added', path: 'moved' }[what] && c.endpoint === `${n[u]}.do`), JSON.stringify(changes));
  }), opts);
});

test('锁：写入再读出相同；坏锁当没有，且不让对比抛错', () => {
  const dir = mkdtempSync(join(tmpdir(), 'sc-lock-'));
  try {
    const junkEntry = fc.oneof(fc.jsonValue(), fc.record({ ref: fc.jsonValue(), endpointName: fc.string(), fields: fc.jsonValue(), params: fc.jsonValue() }, { requiredKeys: [] }));
    const junk = fc.oneof(fc.string(), fc.jsonValue().map((v) => JSON.stringify(v)), fc.array(junkEntry, { maxLength: 3 }).map((entries) => JSON.stringify({ version: 1, sha256: 'x', entries })));
    fc.assert(fc.property(doc, junk, (md, bad) => {
      writeApiDocLock(dir, 'api.md', '/p', md);
      const lock = readApiDocLock(dir)!;
      assert.equal(lock.sha256, sha256(md));
      assert.deepEqual(lock.entries, parseApiDoc(md).entries);
      writeFileSync(join(dir, API_DOC_LOCK_FILE), bad);
      const got = readApiDocLock(dir);
      if (got) diffApiDocs({ entries: got.entries }, parseApiDoc(md), specUsing(['get']));
    }), { ...opts, numRuns: 150 });
  } finally { rmSync(dir, { recursive: true, force: true }); }
});

test('解析缓存：和直接解析一致，内容一变就失效，返回值改不动', () => {
  const dir = mkdtempSync(join(tmpdir(), 'sc-cache-'));
  try {
    const file = join(dir, 'api.md');
    fc.assert(fc.property(fc.array(doc, { minLength: 1, maxLength: 4 }), (versions) => {
      for (const md of [...versions, versions[0]]) {
        writeFileSync(file, md);
        const got = readApiDocCached(file);
        assert.deepEqual(got.doc, parseApiDoc(md));
        assert.equal(got.sha, sha256(md));
        assert.throws(() => got.doc.entries.push(got.doc.entries[0]), TypeError);
        for (const e of got.doc.entries) assert.ok(Object.isFrozen(e) && Object.isFrozen(e.fields) && Object.isFrozen(e.params));
      }
    }), { ...opts, numRuns: 100 });
  } finally { rmSync(dir, { recursive: true, force: true }); }
});
