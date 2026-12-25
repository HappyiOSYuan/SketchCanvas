import test from 'node:test';
import assert from 'node:assert/strict';
import { resolve } from 'node:path';
import { readFileSync } from 'node:fs';
import { buildPlan, executionOrder, slashPath } from '../src/plan.js';
import { parseApiDoc } from '../src/apidoc.js';
import type { Spec } from '../src/types.js';

// 计划里的绝对路径按当前平台算（win32 带盘符、用 /）
const abs = (p: string) => resolve(p).replaceAll('\\', '/');

const apiDoc = parseApiDoc(readFileSync(new URL('./fixtures/api.md', import.meta.url), 'utf8'));

const sc = (id: string, extra: object = {}) => ({
  id, title: id, kind: 'form', draft: 'none', design: 'direct', note: 'n', apis: 'none', on: { back: 'keep' }, ...extra,
});

function spec(): Spec {
  return {
    version: 1,
    module: {
      name: '测试', repo: '/tmp/repo', dir: 'Modules/X', prefix: 'P',
      entries: [{ from: 'Router', trigger: '菜单', to: 'B', action: 'push' }],
      tests_skip: [{ id: 'T99', reason: '不做' }],
    },
    screens: [sc('A'), sc('B'), sc('C'), sc('D', { design: 'directions' }), sc('Lost')],
    links: [
      { from: 'B', trigger: '点行', action: 'push', to: 'D', pass: { id: '行 id' } },
      { from: 'B', trigger: '点按钮', action: 'present', to: 'A', present_style: 'full_screen' },
      { from: 'A', trigger: '确定', action: 'popTo', to: 'C' },
      { from: 'D', trigger: '点', action: 'push', to: 'C' },
      { from: 'Lost', trigger: '点', action: 'push', to: 'A' },
    ],
    decisions: [{ about: 'x', text: '决定', source: '用户' }],
  } as unknown as Spec;
}

test('附图与总览图写进计划', () => {
  const s = spec();
  s.module.overviews = ['drafts/overview/a.png'];
  s.screens[0].attachments = ['drafts/notes/a-1.png', 'drafts/notes/a-2.png'];
  const r = buildPlan(s, { specDir: '/pkg' });
  assert.ok(r.planMd.includes(`总览图：${abs('/pkg/drafts/overview/a.png')}（只作参考，以 spec 为准）`));
  assert.ok(r.screens.A.includes(`附图：${abs('/pkg/drafts/notes/a-1.png')}、${abs('/pkg/drafts/notes/a-2.png')}（需求说明截图，按图里文字理解）`));
  assert.doesNotMatch(r.screens.B, /附图/);
});

test('执行顺序：入口开始、按层、同层按 screens 顺序、不可达放最后', () => {
  const r = executionOrder(spec());
  assert.deepEqual(r.reachable, ['B', 'A', 'D', 'C']);
  assert.deepEqual(r.unreachable, ['Lost']);
  const { planMd } = buildPlan(spec());
  const lines = planMd.split('\n').filter((l) => /^\d+\. /.test(l));
  assert.match(lines[0], /^1\. B｜GFPB/);
  assert.match(lines[4], /^5\. Lost.*入口不可达/);
});

test('骨架命令：已存在的类跳过并从命令里去掉；全部存在写无需生成', () => {
  const some = buildPlan(spec(), { existing: ['GFPA', 'GFPB'] }).planMd;
  assert.ok(some.includes(`Tools/new_module_swift.sh PC,PD,PLost ${abs('/tmp/repo/Modules/X')}`));
  assert.match(some, /GFPA（已存在，跳过）/);
  const none = buildPlan(spec()).planMd;
  assert.match(none, /Tools\/new_module_swift\.sh PA,PB,PC,PD,PLost /);
  const all = buildPlan(spec(), { existing: ['GFPA', 'GFPB', 'GFPC', 'GFPD', 'GFPLost'] }).planMd;
  assert.match(all, /无需生成/);
  assert.doesNotMatch(all, /new_module_swift\.sh PA/);
});

test('方向门、决策、未就绪标记、测试跳过', () => {
  const ok = buildPlan(spec()).planMd;
  assert.match(ok, /## 4\. 方向门[\s\S]*- D（GFPD）/);
  assert.match(ok, /- x：决定（用户）/);
  assert.match(ok, /- T99：不做/);
  const bad = buildPlan(spec(), { errors: 3, warns: 1 }).planMd;
  assert.match(bad.split('## 1. 概况')[1], /^\s*未就绪：3 个 error，见 report\.md/);
});

test('页面文件：出边 / 入边', () => {
  const { screens } = buildPlan(spec());
  assert.match(screens.B, /^# B（GFPB）/);
  assert.match(screens.B, /## 出边[\s\S]*动作：push D[\s\S]*传参：id → 行 id/);
  assert.match(screens.B, /动作：present A（full_screen）/);
  assert.match(screens.D, /## 入边[\s\S]*来自 B｜触发：点行[\s\S]*本页接收参数：id → 行 id/);
  assert.match(screens.B, /入口：Router/);
  assert.match(screens.A, /草稿图：无草稿图/);
});

test('branches 每个取值对应连线或 ignore 原因', () => {
  const entry = apiDoc.entries.find((e) => /judge/.test(e.endpointName))!;
  const f = entry.fields.find((x) => /页面|跳转/.test(x.desc) && x.desc.includes('`'));
  assert.ok(f, '夹具里应有分支字段');
  const s = spec();
  const codes = [...f!.desc.matchAll(/`([A-Z]{1,3}\d{1,3})`/g)].map((m) => m[1]);
  assert.ok(codes.length >= 2);
  s.screens[0] = sc('A', {
    apis: [{
      ref: entry.ref, endpoint: entry.endpointName, when: '失焦', params: { material: 1 },
      branches: [f!.name],
      ignore: [{ value: codes[1], reason: '不做' }],
    }],
  }) as any;
  s.links!.push({ from: 'A', trigger: '失焦', when: `${f!.name}=${codes[0]}`, action: 'push', to: 'C' } as any);
  const md = buildPlan(s, { apiDoc }).screens.A;
  assert.match(md, new RegExp(`${f!.name}=${codes[0]} → push C`));
  assert.match(md, new RegExp(`${f!.name}=${codes[1]} → 忽略：不做`));
  assert.match(md, /请求方式：(JSON|表单|multipart)/);
});

test('提示原文含换行时照抄', () => {
  const s = spec();
  s.screens[0] = sc('A', { messages: [{ when: 'x', component: 'top_failed', text: '第一行\n第二行' }], tests: ['T1'] }) as any;
  const md = buildPlan(s, { tests: [{ id: 'T1', text: '清单原文', section: 's' }] }).screens.A;
  assert.match(md, /第一行\n\s*第二行/);
  assert.match(md, /T1 清单原文/);
});

test('无接口 / 无流程 / 无未决', () => {
  const { planMd, screens } = buildPlan(spec());
  assert.match(screens.A, /## 接口\n\n无接口/);
  assert.doesNotMatch(planMd, /第 0 步/);
  assert.match(planMd, /## 8\. 未决问题\n\n无/);
});

test('骨架命令：按 screen.dir ?? module.dir 分组，每个目录一条命令', () => {
  const sp = spec();
  (sp.screens[1] as any).dir = 'Modules/Other';
  (sp.screens[2] as any).dir = 'Modules/Other';
  const md = buildPlan(sp).planMd;
  assert.ok(md.includes(`Tools/new_module_swift.sh PA,PD,PLost ${abs('/tmp/repo/Modules/X')}\n`));
  assert.ok(md.includes(`Tools/new_module_swift.sh PB,PC ${abs('/tmp/repo/Modules/Other')}\n`));
  const some = buildPlan(sp, { existing: ['GFPB', 'GFPC'] }).planMd;
  assert.doesNotMatch(some, /Modules\/Other\n/);
});

function withExisting(change: 'none' | 'modify'): Spec {
  const s = spec();
  s.screens.push({
    id: 'Shared', draft: 'none', note: change === 'modify' ? '加一行提示' : undefined,
    existing: { file: 'Modules/领料/GFPickingSheetVC.swift', class: 'GFPickingSheetVC', change },
  } as any);
  s.links!.push({ from: 'C', trigger: '点领料', action: 'push', to: 'Shared' });
  return s;
}

test('已有页面：不进骨架命令，类名取 existing.class，另起一节列出', () => {
  const { planMd } = buildPlan(withExisting('none'));
  assert.match(planMd, /Tools\/new_module_swift\.sh PA,PB,PC,PD,PLost /);
  assert.doesNotMatch(planMd, /PShared|GFPShared/);
  assert.match(planMd, /- GFPickingSheetVC（工程里已有，不新建）/);
  assert.match(planMd, /## 2a\. 工程里已有的页面[\s\S]*- Shared → GFPickingSheetVC（Modules\/领料\/GFPickingSheetVC\.swift）｜只跳转/);
  assert.match(planMd, /\d+\. Shared｜GFPickingSheetVC｜工程里已有｜只跳转/);
  const modify = buildPlan(withExisting('modify')).planMd;
  assert.match(modify, /- Shared → GFPickingSheetVC（.*）｜要改：加一行提示/);
  assert.match(modify, /Shared｜GFPickingSheetVC｜工程里已有｜要改：加一行提示｜共用页面：停点 1 前不改代码/);
  assert.doesNotMatch(buildPlan(spec()).planMd, /2a\./);
});

test('已有页面：页面文件 none 一行说明，modify 写改动说明和停点 1 标记', () => {
  const none = buildPlan(withExisting('none')).screens.Shared;
  assert.match(none, /^# Shared（GFPickingSheetVC，工程里已有）/);
  assert.match(none, /只跳转，不改它的代码/);
  assert.doesNotMatch(none, /## 提示词|## states/);
  assert.match(none, /## 入边[\s\S]*来自 C｜触发：点领料/);
  const mod = buildPlan(withExisting('modify')).screens.Shared;
  assert.match(mod, /共用页面：停点 1 前不改代码/);
  assert.match(mod, /## 要改什么\n\n加一行提示/);
});

test('计划里的路径：win32 换成 /，其他平台原样', () => {
  assert.equal(slashPath('D:\\pkg\\drafts\\a.png', 'win32'), 'D:/pkg/drafts/a.png');
  assert.equal(slashPath('/pkg/a\\b.png', 'darwin'), '/pkg/a\\b.png');
});
