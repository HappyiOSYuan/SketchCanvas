import { existsSync, readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import { checkSpec } from '../../spec-core/src/index';
import { parse } from 'yaml';
import { bareMessage, findingTitle, plainMessage } from '../src/renderer/src/lib/findings';

const f = (id: string, message: string, screen?: string) => ({ id, level: 'error' as const, message, ...(screen ? { screen } : {}) });

describe('检查消息改写成大白话', () => {
  it('S02：还没选接口', () => {
    expect(plainMessage(f('S02', 'MainInput：必须写 apis 列表，或明确写 apis: none', 'MainInput'))).toBe('还没选这页调哪些接口（不调接口就点「本页没有接口」）');
  });

  it('S04：值 / 为空两种写法', () => {
    expect(plainMessage(f('S04', 'MainInput：noteSave 的 page 可能为 W39，但没有 when: page=W39 的连线，也没写进 ignore', 'MainInput')))
      .toBe('noteSave 返回 page=W39 时去哪页：拉一条连线，或标为忽略');
    expect(plainMessage(f('S04', 'MainInput：noteSave 的 page 可能为空（null），但没有 when: page 为空 的连线，也没写进 ignore', 'MainInput')))
      .toBe('noteSave 返回 page 为空时去哪页：拉一条连线，或标为忽略');
    expect(plainMessage(f('S04', 'A：ref 5 的 page 可能为 BF2，但没有 when: page=BF2 的连线，也没写进 ignore', 'A'))).toBe('ref 5 返回 page=BF2 时去哪页：拉一条连线，或标为忽略');
  });

  it('S04：声明了分支字段但文档没有这个字段 / 没列取值', () => {
    expect(plainMessage(f('S04', 'A：judge.do 的 branches 声明了 foo，但文档返回表里没有这个字段（也没写 values）', 'A'))).toContain('手填它的取值');
    expect(plainMessage(f('S04', 'A：judge.do 的 foo 被声明为分支字段，但文档未列出取值，请在 branches 里写 { field: foo, values: [...] }', 'A'))).toContain('手填取值');
  });

  it('S13：连线 / 忽略 / 跳过测试', () => {
    expect(plainMessage(f('S13', 'links[2]（MainInput）：deviation 没写原因', 'MainInput'))).toBe('这条连线要写原因（第 3 条的「偏离」说明）');
    expect(plainMessage(f('S13', 'A：judge.do 的 ignore BF39 没写原因（要带原因和出处）', 'A'))).toBe('这条忽略要写原因（judge.do 的 BF39）');
    expect(plainMessage(f('S13', 'module：tests_skip T08 没写原因'))).toBe('跳过测试 T08 要写原因');
  });

  it('S01：代码目录 / 必填项 / 连线', () => {
    expect(plainMessage(f('S01', 'module.dir 必填'))).toBe('代码目录要选 trunk 里的文件夹');
    expect(plainMessage(f('S01', 'A：dir 必须是非空的相对路径', 'A'))).toBe('代码目录要选 trunk 里的文件夹');
    expect(plainMessage(f('S01', 'A：dir「/abs/x」必须是相对 repo 的路径，且不能含 ..', 'A'))).toBe('代码目录要选 trunk 里的文件夹');
    expect(plainMessage(f('S01', 'module.prefix 必填'))).toBe('模块信息里还没填「类名前缀」');
    expect(plainMessage(f('S01', 'A：kind 必填', 'A'))).toBe('「页面类型」还没填');
    expect(plainMessage(f('S01', 'links[0]：trigger 必填', 'A'))).toBe('第 1 条连线要写触发（按钮名 / 行点击 / 失焦…）');
    expect(plainMessage(f('S01', 'links[1]（A）：push 必须写 to', 'A'))).toBe('第 2 条连线是 push，要选一个目标页');
    expect(plainMessage(f('S01', 'A：草稿图不存在：drafts/A.png', 'A'))).toContain('草稿图文件不见了');
    expect(plainMessage(f('S01', 'A：附图不存在：drafts/notes/20261217-101500-1.png', 'A'))).toBe('这页的附图找不到了：20261217-101500-1.png');
    expect(plainMessage(f('S01', '总览图不存在：drafts/overview/x.png'))).toBe('总览图找不到了');
    expect(plainMessage(f('S01', 'A：draft 必填', 'A'))).toBe('这页还没有草稿图：选一张图、粘贴一张，或标记「本页无草稿图」并写原因');
    expect(plainMessage(f('S01', 'screens 必须是非空列表'))).toBe('还没有页面：粘贴或拖入草稿图来建页面');
  });

  it('S03：没配文档 / 找不到接口', () => {
    expect(plainMessage(f('S03', '没有配置 module.sources.api_doc，无法核对接口'))).toBe('还没选接口文档：在「更多 › 接口与清单」里选');
    expect(plainMessage(f('S03', 'A：getX.do：接口文档里找不到 getX.do', 'A'))).toBe('接口文档里找不到 getX.do，换一个接口');
    expect(plainMessage(f('S03', 'A：getX.do：ref 3 对应的接口是 other.do，与 endpoint getX.do 不一致', 'A'))).toContain('对不上');
  });

  it('其余门的规则也是动作口吻', () => {
    expect(plainMessage(f('S05', 'A：on.back 必填（返回时数据怎么处理）', 'A'))).toBe('还没写返回时数据怎么处理');
    expect(plainMessage(f('S06', 'A：list 页必须写 states.empty', 'A'))).toBe('list 页要写「空态」时显示什么');
    expect(plainMessage(f('S08', 'T05（工作 / 便签）没挂到任何页面的 tests，也不在 tests_skip 里：选定的材料'))).toBe('测试 T05 还没挂到页面，也没标为跳过：选定的材料');
    expect(plainMessage(f('S09', 'flow draft：state countdown 缺 start'))).toBe('流程 draft 的「countdown」还没写从哪儿开始');
    expect(plainMessage(f('S12', 'MainInput 未决：taskId 从哪来（卡住：Requisition）', 'MainInput'))).toBe('未决问题：taskId 从哪来（卡住：Requisition）');
    expect(plainMessage(f('S14', 'A：输入「数量」带 judge_on_blur 会调接口，但本页没有接口', 'A'))).toBe('输入项「数量」失焦要调接口，但这页还没选接口');
    expect(plainMessage(f('S15', 'A：judge.do 返回 deadlineMinutes、countdown 未说明用途（写进 uses，或确认不用就列进 unused）', 'A'))).toContain('还没说明用途');
    expect(plainMessage(f('S16', 'A：judge.do 缺少必填入参 material、num，请在 params 里写清值从哪来', 'A'))).toBe('judge.do 的必填入参 material、num 还没写值从哪来');
    expect(plainMessage(f('S18', 'V：展示页必须写 when（什么情况下显示成这样）', 'V'))).toBe('要写清什么情况下显示成这样（例：接口返回 code=notAvailable）');
    expect(plainMessage(f('S18', 'V：variant_of 指向的页面「X」不存在', 'V'))).toBe('主页面「X」不存在，重新选一个');
    expect(plainMessage(f('S18', 'V：展示页的 kind 以主页面为准，这里写了不生效', 'V'))).toBe('展示页的「kind」以主页面为准，这里写了不生效');
  });

  it('没覆盖到的原样显示（去掉页面前缀和「留到 X 门」）', () => {
    expect(plainMessage(f('S99', 'A：一条没见过的话', 'A'))).toBe('一条没见过的话');
    expect(plainMessage(f('S05', '留到 code 门：A：on.back 必填（返回时数据怎么处理）', 'A'))).toBe('还没写返回时数据怎么处理');
    expect(plainMessage(f('S02', '奇怪的格式'))).toBe('还没选这页调哪些接口（不调接口就点「本页没有接口」）');
  });

  it('悬停提示带规则编号和原话', () => {
    expect(findingTitle(f('S02', 'A：必须写 apis 列表', 'A'))).toBe('规则 S02｜A：必须写 apis 列表');
    expect(bareMessage(f('S02', 'A：必须写 apis 列表', 'A'))).toBe('必须写 apis 列表');
  });

  const day0 = resolve(__dirname, '../../examples/_private/spec.day0.yaml');
  it.skipIf(!existsSync(day0))('day0 的设计门待办：全部改写，且读起来没有格式术语', () => {
    const raw = parse(readFileSync(day0, 'utf8'));
    const errs = checkSpec(raw, {}, { gate: 'design' }).filter((x) => x.level === 'error' && ['S02', 'S04', 'S13'].includes(x.id));
    expect(errs.length).toBeGreaterThan(0);
    for (const e of errs) {
      const t = plainMessage(e);
      expect(t, e.message).not.toBe(bareMessage(e));
      expect(t).not.toMatch(/apis|branches|ignore|deviation/);
    }
  });
});
