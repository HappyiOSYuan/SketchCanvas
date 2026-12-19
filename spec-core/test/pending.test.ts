import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { checkSpec } from '../src/check.js';
import { parseApiDoc } from '../src/apidoc.js';
import { buildPlan } from '../src/plan.js';

const apiDoc = parseApiDoc(readFileSync(new URL('./fixtures/api.md', import.meta.url), 'utf8'));

function base(apis: any[]): any {
  return {
    version: 1,
    module: { name: 'm', repo: '.', dir: 'd', prefix: 'P' },
    screens: [
      {
        id: 'A', title: 'A', kind: 'form', draft: 'none', design: 'direct', note: 'n',
        apis, states: { error: 'x', loading: 'y' }, on: { back: 'keep', return_from_child: 'keep' },
      },
      { id: 'B', title: 'B', kind: 'form', draft: 'none', design: 'direct', note: 'n', apis: 'none', on: { back: 'keep' } },
    ],
    links: [{ from: 'A', trigger: '确定', when: 'page=W39', action: 'push', to: 'B' }],
  };
}
const pending = (extra: any = {}) => ({ pending: '保存便签（文档还没给）', when: '点确定', ...extra });
const s19 = (fs: any[]) => fs.filter((f) => f.id === 'S19');

test('pending 接口：design 门 warn（留到 code 门），code / accept 门 error', () => {
  const sp = base([pending()]);
  const d = s19(checkSpec(sp, { apiDoc }, { gate: 'design' }));
  assert.ok(d.length >= 1 && d.every((f) => f.level === 'warn'));
  assert.ok(d.every((f) => /留到 code 门/.test(f.message)));
  for (const gate of ['code', 'accept'] as const) {
    const c = s19(checkSpec(sp, { apiDoc }, { gate }));
    assert.ok(c.length >= 1 && c.every((f) => f.level === 'error'));
  }
  assert.equal(checkSpec(sp, { apiDoc }, { gate: 'design' }).some((f) => f.level === 'error' && f.id === 'S03'), false);
});

test('没配 api_doc：design 门 S19 warn 且无 S03 error，code 门 S19 error', () => {
  const sp = base([{ ref: 2, endpoint: 'judge.do', params: { material: 1, num: 2 } }]);
  const d = checkSpec(sp, {}, { gate: 'design' });
  assert.ok(s19(d).some((f) => f.level === 'warn' && /没有配置 module\.sources\.api_doc/.test(f.message)));
  assert.equal(d.some((f) => f.id === 'S03' && f.level === 'error'), false);
  const c = checkSpec(sp, {}, { gate: 'code' });
  assert.ok(s19(c).some((f) => f.level === 'error'));
});

test('api_doc 配了但文件不存在：S19，消息含路径', () => {
  const sp = base([{ ref: 2, endpoint: 'judge.do', params: { material: 1, num: 2 } }]);
  const ctx = { apiDoc: null, apiDocPath: '/x/api.md' };
  const d = checkSpec(sp, ctx, { gate: 'design' });
  assert.ok(s19(d).some((f) => f.level === 'warn' && /\/x\/api\.md/.test(f.message)));
  assert.equal(d.some((f) => f.id === 'S03' && f.level === 'error'), false);
  assert.ok(s19(checkSpec(sp, ctx, { gate: 'code' })).some((f) => f.level === 'error' && /\/x\/api\.md/.test(f.message)));
});

test('pending 带 branches values：漏连线 S04 error，全覆盖无 S04；只写字段名 → S19', () => {
  const miss = base([pending({ branches: [{ field: 'page', values: ['W39', 'AK39'] }] })]);
  const fs = checkSpec(miss, {}, { gate: 'design' });
  assert.ok(fs.some((f) => f.id === 'S04' && f.level === 'error' && /AK39/.test(f.message)));
  assert.equal(fs.some((f) => f.id === 'S04' && /W39/.test(f.message)), false);

  const all = base([pending({ branches: [{ field: 'page', values: ['W39'] }] })]);
  assert.equal(checkSpec(all, {}, { gate: 'design' }).some((f) => f.id === 'S04'), false);

  const bare = base([pending({ branches: ['page'] })]);
  const b = checkSpec(bare, {}, { gate: 'design' });
  assert.ok(b.some((f) => f.id === 'S19' && /page 是分支字段，文档没到/.test(f.message)));
});

test('pending 接口不出 S15 / S16', () => {
  const fs = checkSpec(base([pending()]), { apiDoc });
  assert.equal(fs.some((f) => f.id === 'S15' || f.id === 'S16'), false);
});

test('pending 为空且无 ref / endpoint：S03 error；pending 与 ref 同写：S03 warn', () => {
  const empty = checkSpec(base([{ when: 'x' }]), { apiDoc });
  assert.ok(empty.some((f) => f.id === 'S03' && f.level === 'error' && /pending/.test(f.message)));
  const both = checkSpec(base([{ pending: '提交', ref: 2, endpoint: 'judge.do', params: { material: 1, num: 2 } }]), { apiDoc });
  assert.ok(both.some((f) => f.id === 'S03' && f.level === 'warn' && /pending 可以删掉/.test(f.message)));
  assert.equal(s19(both).some((f) => /接口待文档：/.test(f.message)), false);
});

test('文档在 + 手填 values 与文档不一致 → S04 warn；一致不报', () => {
  const sp = base([{ ref: 2, endpoint: 'judge.do', params: { material: 1, num: 2 }, unused: ['passed', 'mode', 'extra'], branches: [{ field: 'page', values: ['W39', 'ZZ9'] }], ignore: [{ value: 'ZZ9', reason: 'r' }, { value: 'AK39', reason: 'r' }, { value: 'BF2', reason: 'r' }, { value: 'null', reason: 'r' }] }]);
  const fs = checkSpec(sp, { apiDoc });
  assert.ok(fs.some((f) => f.id === 'S04' && f.level === 'warn' && /文档列出.*AK39.*手填 values 里没有/.test(f.message)));
  assert.ok(fs.some((f) => f.id === 'S04' && f.level === 'warn' && /手填的 ZZ9 文档里没有/.test(f.message)));
  assert.equal(fs.some((f) => f.id === 'S04' && f.level === 'error'), false);
});

test('plan：接口待文档一节与页面文件', () => {
  const sp = base([pending()]);
  const { planMd, screens } = buildPlan(sp, {});
  assert.match(planMd, /## 接口待文档[\s\S]*- A：保存便签（文档还没给）（点确定）/);
  assert.match(screens.A, /待文档：保存便签（文档还没给）（点确定）——骨架和界面先做，Interactor 里的请求等文档到了再写/);
  assert.equal(buildPlan(base('none' as any), {}).planMd.includes('接口待文档'), false);
});
