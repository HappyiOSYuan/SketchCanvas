import test from 'node:test';
import assert from 'node:assert/strict';
import { resolve } from 'node:path';
import { buildCheckContext, checkSpec } from '../src/check.js';
import { buildPlan, className, executionOrder } from '../src/plan.js';

// 计划里的绝对路径按当前平台算（win32 带盘符、用 /）
const abs = (p: string) => resolve(p).replaceAll('\\', '/');

function spec(extraVariants: any[] = [], mainExtra: any = {}): any {
  return {
    version: 1,
    module: { name: 'm', repo: '/nonexistent', dir: 'Modules/X', prefix: 'P', entries: [{ from: 'X', to: 'A' }] },
    screens: [
      { id: 'A', title: 'A', kind: 'form', draft: 'none', design: 'direct', note: 'n', apis: 'none', on: { back: 'keep', confirm: 'keep' }, ...mainExtra },
      { id: 'ScanResult', title: 'S', kind: 'swiftui', draft: 'drafts/S.png', design: 'direct', apis: 'none', on: { back: 'keep' } },
      { id: 'ScanResultNotAvailable', variant_of: 'ScanResult', when: '接口返回 code=notAvailable', draft: 'drafts/Page9.png', note: '红字提示', ...{} },
      ...extraVariants,
    ],
    links: [
      { from: 'A', trigger: '扫码', action: 'push', to: 'ScanResult' },
      { from: 'A', trigger: '扫码（不可领）', when: 'code=notAvailable', action: 'push', to: 'ScanResultNotAvailable' },
      { from: 'ScanResultNotAvailable', trigger: '点返回', action: 'pop' },
    ],
  };
}
const run = (s: any) => checkSpec(s, buildCheckContext(s, '/nonexistent'), { gate: 'design' });
const s18 = (fs: any[], level?: string) => fs.filter((f) => f.id === 'S18' && (!level || f.level === level));

test('S18：写法正确的展示页没有 error / warn，也不要求 kind/apis/states/on，id 不报 PageN', () => {
  const s = spec([{ id: 'Page9', variant_of: 'ScanResult', when: '已领够', draft: 'none', note: '图待补' }]);
  s.links.push({ from: 'A', trigger: 'x', action: 'push', to: 'Page9' });
  const fs = run(s);
  assert.equal(fs.filter((f) => f.level === 'error').length, 0, JSON.stringify(fs.filter((f) => f.level === 'error')));
  assert.equal(fs.filter((f) => f.screen === 'Page9' && f.level !== 'info').length, 0);
});

test('S18：指向不存在 / 指向自己 / 多层 → error', () => {
  const a = run(spec([{ id: 'V1', variant_of: 'Nope', when: 'w', draft: 'none', note: 'n' }]));
  assert.match(s18(a, 'error')[0].message, /不存在/);
  const b = run(spec([{ id: 'V2', variant_of: 'V2', when: 'w', draft: 'none', note: 'n' }]));
  assert.match(s18(b, 'error')[0].message, /自己/);
  const c = run(spec([{ id: 'V3', variant_of: 'ScanResultNotAvailable', when: 'w', draft: 'none', note: 'n' }]));
  assert.match(s18(c, 'error')[0].message, /多层/);
});

test('S18：when 为空 → error；draft 缺失 → error；draft none 无 note → error', () => {
  assert.equal(s18(run(spec([{ id: 'V', variant_of: 'ScanResult', when: '  ', draft: 'none', note: 'n' }])), 'error').length, 1);
  const fs = run(spec([{ id: 'V', variant_of: 'ScanResult', when: 'w' }]));
  assert.ok(fs.some((f) => f.id === 'S01' && f.level === 'error' && f.screen === 'V' && /draft/.test(f.message)));
  const fs2 = run(spec([{ id: 'V', variant_of: 'ScanResult', when: 'w', draft: 'none' }]));
  assert.ok(fs2.some((f) => f.id === 'S01' && f.level === 'error' && f.screen === 'V' && /note/.test(f.message)));
});

test('S18：写了不允许的字段 → warn，不是 error', () => {
  const fs = run(spec([{ id: 'V', variant_of: 'ScanResult', when: 'w', draft: 'none', note: 'n', kind: 'form', apis: 'none' }]));
  const w = s18(fs, 'warn');
  assert.equal(w.length, 2);
  assert.match(w[0].message, /以主页面为准，这里写了不生效/);
  assert.equal(s18(fs, 'error').length, 0);
});

test('S18：主页面是 existing 也允许', () => {
  const s = spec();
  s.screens[1] = { id: 'ScanResult', existing: { file: 'x.swift', class: 'GFScan', change: 'none' } };
  assert.equal(s18(run(s)).length, 0);
});

test('展示页连出的线算主页面的出线（S05 的 return_from_child 不用在展示页上要求）', () => {
  const s = spec();
  s.links.push({ from: 'ScanResultNotAvailable', trigger: '点详情', action: 'push', to: 'A' });
  const fs = run(s);
  assert.ok(fs.some((f) => f.id === 'S05' && f.screen === 'ScanResult' && /return_from_child/.test(f.message)));
  assert.ok(!fs.some((f) => f.screen === 'ScanResultNotAvailable' && f.id === 'S05'));
});

test('plan：展示页不进骨架 / 类名 / screens，类名 = 主页面；有「多种展示」小节', () => {
  const s = spec();
  const { planMd, screens } = buildPlan(s, { specDir: '/pkg' });
  assert.equal(className(s, 'ScanResultNotAvailable'), 'GFPScanResult');
  assert.ok(!planMd.includes('PScanResultNotAvailable'));
  assert.ok(!('ScanResultNotAvailable' in screens));
  assert.ok(planMd.includes('## 2b. 多种展示'));
  const md = screens.ScanResult;
  assert.ok(md.includes('## 多种展示'));
  assert.ok(md.includes(`- ScanResultNotAvailable：接口返回 code=notAvailable，图 ${abs('/pkg/drafts/Page9.png')}`));
  assert.ok(md.includes('进入：来自 A｜触发：扫码（不可领）'));
  assert.ok(md.includes('在这种展示下的出线：触发：点返回'));
  assert.ok(md.includes('以展示「ScanResultNotAvailable」出现'));
  assert.ok(screens.A.includes('push ScanResult（以「接口返回 code=notAvailable」展示）'));
});

test('plan：执行顺序里展示页不单独成步，经由展示页的连线仍让主页面可达', () => {
  const s = spec();
  s.links = [{ from: 'A', trigger: 't', action: 'push', to: 'ScanResultNotAvailable' }];
  const o = executionOrder(s);
  assert.deepEqual(o.reachable, ['A', 'ScanResult']);
  assert.deepEqual(o.unreachable, []);
});
