import { existsSync, readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import { checkSpec } from '../../spec-core/src/index';
import { parse } from 'yaml';
import { bareMessage, findingTitle, noteIdOfFinding, plainMessage } from '../src/renderer/src/lib/findings';

const f2 = (id: string, message: string, screen?: string) => ({ id, level: 'error' as const, message, ...(screen ? { screen } : {}) });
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
    expect(plainMessage(f('S07', 'MainInput：message 的 text 是转述（「同 MainInput」）：写原文，或写「按清单 Txx 原文」/「接口返回的 <字段> 原文」', 'MainInput'))).toBe('提示文字「同 MainInput」是转述，要写实际显示的原文（或「按清单 Txx 原文」「接口返回的 <字段> 原文」）');
    expect(plainMessage(f('S07', 'links[1]（A）的 text 是转述（「见上」）：写原文，或写「按清单 Txx 原文」/「接口返回的 <字段> 原文」', 'A'))).toBe('第 2 条连线的提示文字「见上」是转述，要写实际显示的原文');
    expect(plainMessage(f('S07', 'flow F interrupt I 的 text 是转述（「同上」）：写原文，或写「按清单 Txx 原文」/「接口返回的 <字段> 原文」'))).toBe('流程 F 的中断 I 的提示文字「同上」是转述，要写实际显示的原文');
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

describe('接口待文档（S19）/ 换版（S20）/ S04 手填核对', () => {
  it('S19：待文档接口（design 门前缀「接口待文档，留到 code 门：」要能去掉）', () => {
    const f = { id: 'S19', level: 'warn' as const, screen: 'A', message: '接口待文档，留到 code 门：A：接口待文档：保存便签（文档还没给）（点确定）' };
    expect(bareMessage(f)).toBe('接口待文档：保存便签（文档还没给）（点确定）');
    expect(plainMessage(f)).toBe('接口待文档：保存便签（文档还没给）（AI 会先做界面，文档到了再接请求）');
    expect(plainMessage(f2('S19', 'A：接口待文档：查库存（未写 when）', 'A'))).toBe('接口待文档：查库存（AI 会先做界面，文档到了再接请求）');
  });
  it('S19：没配文档 / 文件不存在 / 分支字段没手填取值', () => {
    expect(plainMessage(f2('S19', '接口待文档，留到 code 门：没有配置 module.sources.api_doc，接口待文档'))).toBe('还没有接口文档：可以先标「接口待文档」，写代码前要补上');
    expect(plainMessage(f2('S19', '没有配置 module.sources.api_doc，接口待文档'))).toBe('还没有接口文档：可以先标「接口待文档」，写代码前要补上');
    expect(plainMessage(f2('S19', '接口文档不存在：~/docs/api.md'))).toBe('接口文档找不到：~/docs/api.md（在「更多 › 接口与清单」里换一个）');
    expect(plainMessage(f2('S19', 'A：待文档「提交」 的 page 是分支字段，文档没到，请在 branches 写 values，或等文档', 'A'))).toBe('待文档「提交」 的「page」决定跳转，但文档还没到：手填它的取值，或等文档');
  });
  it('S20：四类变化各一句 + info 那条', () => {
    expect(plainMessage(f2('S20', '接口文档换版：gone.do 已从新版消失（影响：A、B）'))).toBe('接口 gone.do 新版文档里没有了（影响：A、B）：换一个接口，或向后端确认');
    expect(plainMessage(f2('S20', '接口文档换版：oldName.do 改了路径 oldName.do → newName.do（影响：B）', 'B'))).toBe('接口 oldName.do 改了路径，新版是 newName.do（影响：B）：把引用改成新路径');
    expect(plainMessage(f2('S20', '接口文档换版：judge.do 新增必填入参 orgId（影响：A、B；code 门 S16 会要求写进 params）'))).toBe('接口 judge.do 新增必填入参 orgId（影响：A、B）：写进 params，说明值从哪来');
    expect(plainMessage(f2('S20', '接口文档换版：judge.do page 取值 +BF3 −AK39（影响：A、B；S04 已按新版重新核对）'))).toBe('接口 judge.do 的「page」取值有变化：+BF3 −AK39（影响：A、B）：对照新取值补连线或忽略');
    expect(plainMessage(f2('S20', '接口文档换版：judge.do 返回字段 +foo −extra（影响：A、B）'))).toBe('接口 judge.do 返回字段有变化：+foo −extra（影响：A、B）：看看用到的字段还在不在');
    expect(plainMessage(f2('S20', '接口文档已换版（old.md → new.md）：确认改完后运行 check --accept-api-doc 记下这一版'))).toBe('接口文档换了版本，在「接口与清单」里查看变化并确认');
  });
  it('S04 warn：手填取值和文档不一致；S03 warn：pending 可以删', () => {
    expect(plainMessage(f2('S04', 'A：ref 3 的 page 文档列出 BF3、W39，手填 values 里没有：确认后补连线或写进 ignore', 'A'))).toBe('ref 3 的「page」文档列出了 BF3、W39，你手填的取值里没有：确认后补连线，或标为忽略');
    expect(plainMessage(f2('S04', 'A：ref 3 的 page 手填的 Z9 文档里没有', 'A'))).toBe('ref 3 的「page」你手填的 Z9 文档里没有：核对一下是不是写错了');
    expect(plainMessage(f2('S03', 'A：judge.do 已有 ref / endpoint，pending 可以删掉', 'A'))).toBe('judge.do 已经选了文档里的接口，「接口待文档」那行可以删掉');
    expect(plainMessage(f2('S03', 'A：apis 里有条目既没写 ref 也没写 endpoint（或写 pending: 用途）', 'A'))).toBe('有一个接口没选清楚，删掉后重新选');
  });
});

describe('说明条目的待办文案', () => {
  it('S21：没挂 / 编号对不上 / 自动关联 / 识别未确认', () => {
    expect(plainMessage(f('S21', '说明 29.6 没挂到任何页面：挂到页面 / 模块，或标「本期不做」「只是背景」并写原因（29.6 在B12点击过"归档"的数据）')))
      .toBe('说明 29.6 还没挂到页面：在「说明条目」里指定，或标本期不做');
    expect(plainMessage(f('S21', '说明 29.6 提到 B12，需求包里没有 code=B12 的页面：多半是包外的已有页面，加一页 existing（change: modify），或把这条标「本期不做」')))
      .toBe('说明 29.6 提到 B12，包里没有这个编号的页面');
    expect(plainMessage(f('S21', '说明 29.6 提到 A12，自动关联到 Detail', 'Detail'))).toBe('说明 29.6 自动关联到 Detail');
    expect(plainMessage(f('S21', '说明 29.6 的文字是识别出来的，还没确认（在画布里核对后改一下即可）'))).toBe('说明 29.6 的文字是识别的，核对一下');
    expect(plainMessage(f('S21', '说明 30.1：screens 里的「Foo」不是已有页面'))).toBe('说明 30.1 挂的页面「Foo」不存在，重新选');
  });
  it('S22：没落字段 / calc / display 不完整', () => {
    expect(plainMessage(f('S22', '说明 30.1 还没落到需求包字段（连线 / 提示 / 输入 / 状态 / 流程 / 展示 display / 计算 calc），没法结构化就写 manual（本次归档范围）')))
      .toBe('说明 30.1 还没落到具体字段（AI 会在写代码前问你）');
    expect(plainMessage(f('S22', 'Detail：calc[0]（本次归档范围） 的 examples 至少 2 个「给定 → 期望」（现在 1 个）', 'Detail'))).toContain('第 1 条计算规则');
    expect(plainMessage(f('S22', 'Detail：display[1] 是 default，必须写 value（默认文案）', 'Detail'))).toContain('第 2 条展示规则');
    expect(plainMessage(f('S22', 'links[3]：note「9.9」不是 module.notes 里的条目'))).toBe('links[3] 标记的说明「9.9」不存在');
  });
  it('noteIdOfFinding：说明消息取条目 id，别的消息 null', () => {
    expect(noteIdOfFinding(f('S21', '说明 29.6 没挂到任何页面：x'))).toBe('29.6');
    expect(noteIdOfFinding(f('S13', '说明 N1：skip 没写原因'))).toBe('N1');
    expect(noteIdOfFinding(f('S21', '说明 30.1：screens 里的「Foo」不是已有页面'))).toBe('30.1');
    expect(noteIdOfFinding(f('S01', '说明条目 id 重复：29.6'))).toBeNull();
    expect(noteIdOfFinding(f('S02', 'MainInput：必须写 apis'))).toBeNull();
  });
  it('S01 / S13：说明编号重复、skip 没写原因、页面编号重复', () => {
    expect(plainMessage(f('S01', '说明条目 id 重复：29.6'))).toBe('说明编号 29.6 重复了，改一个');
    expect(plainMessage(f('S13', '说明 29.6：skip 没写原因'))).toBe('说明 29.6 标了「本期不做 / 只是背景」，要写原因');
    expect(plainMessage(f('S01', '页面 code 重复：A12（A、B）'))).toBe('文档编号 A12 重复了（A、B）');
  });
});
