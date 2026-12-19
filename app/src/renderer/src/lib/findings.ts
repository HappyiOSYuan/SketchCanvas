/** S04 的消息里取出「哪个字段、哪个取值缺连线」；取值为空（null）时 value 为 'null'。 */
export function parseS04(message: string): { field: string; value: string } | null {
  const m = /的 (\S+) 可能(?:为 (\S+)，但没有|为空（null）)/.exec(message);
  return m ? { field: m[1], value: m[2] ?? 'null' } : null;
}

/** 条件文字：null 取值写成「字段 为空」（检查器认得这种写法），其余写成「字段=值」。 */
export function whenFor(field: string, value: string): string {
  return value === 'null' ? `${field} 为空` : `${field}=${value}`;
}

/** 说明条目相关的检查消息（「说明 30.1 …」）里的条目 id；不是说明消息返回 null。 */
export function noteIdOfFinding(f: { message: string }): string | null {
  const m = /^说明 ([^\s：]+)/.exec(f.message.replace(/^(?:接口待文档，)?留到 \w+ 门：/, ''));
  return m ? m[1] : null;
}

// ---------- 检查消息改写成大白话 ----------

export interface PlainFinding { id: string; screen?: string; message: string }

const MODULE_FIELD: Record<string, string> = { name: '模块名', repo: 'trunk 路径', dir: '代码目录', prefix: '类名前缀' };
const SCREEN_FIELD: Record<string, string> = { id: '页面名称', kind: '页面类型', draft: '草稿图', design: '设计方式', title: '导航标题' };
const STATE_NAME: Record<string, string> = { loading: '加载中', empty: '空态', error: '出错' };
export const DIR_HINT = '代码目录要选 trunk 里的文件夹';

/** 去掉「留到 X 门：」和「<页面>：」前缀，只留规则本身说的话。 */
export function bareMessage(f: PlainFinding): string {
  const m = f.message.replace(/^(?:接口待文档，)?留到 \w+ 门：/, '');
  return f.screen && m.startsWith(`${f.screen}：`) ? m.slice(f.screen.length + 1) : m;
}

function rewrite(id: string, m: string): string | null {
  let r: RegExpExecArray | null;
  switch (id) {
    case 'S01':
      if (/^(module\.)?dir 必填$/.test(m) || /^dir 必须是非空的相对路径/.test(m) || /^dir「.*」必须是相对 repo/.test(m)) return DIR_HINT;
      if ((r = /^module\.(\w+) 必填$/.exec(m))) return `模块信息里还没填「${MODULE_FIELD[r[1]] ?? r[1]}」`;
      if (m === 'draft 必填') return '这页还没有草稿图：选一张图、粘贴一张，或标记「本页无草稿图」并写原因';
      if ((r = /^(id|kind|draft|design|title) 必填$/.exec(m))) return `「${SCREEN_FIELD[r[1]]}」还没填`;
      if (/^页面还没起名（会成为类名/.test(m)) return '这页还叫 PageN，给它起个名字（会成为类名）';
      if (/^module\.dir .* 已有代码/.test(m)) return '代码目录里已经有这个模块的代码，新页面会建进去；要做新模块就换个目录';
      if (m === '有页面缺少 id') return '有一张页面还没起名字';
      if ((r = /^页面 id 重复：(.+)$/.exec(m))) return `页面名称 ${r[1]} 重复了，改一个`;
      if (m === 'screens 必须是非空列表') return '还没有页面：粘贴或拖入草稿图来建页面';
      if (m === 'version 必须为 1') return '需求包版本号要写 version: 1';
      if (m === 'spec.yaml 顶层必须是一个映射') return 'spec.yaml 的结构不对，用文本编辑器打开检查';
      if ((r = /^kind「(.+?)」不在枚举/.exec(m))) return `页面类型「${r[1]}」不在可选范围里，重新选一个`;
      if (/^design 只能是/.test(m)) return '设计方式只能是 direct（照草稿做）或 directions（先出方向）';
      if (/^draft: none 时必须在 note 说明原因/.test(m)) return '这页没有草稿图，要在备注里写原因';
      if ((r = /^草稿图不存在：(.+)$/.exec(m))) return `草稿图文件不见了（${r[1]}）：重新选择，或粘贴替换`;
      if ((r = /^附图不存在：(.+)$/.exec(m))) return `这页的附图找不到了：${r[1].split('/').pop()}`;
      if (/^附图不在 drafts\/ 下/.test(m)) return '这页的附图要放在 drafts/ 里';
      if (/^总览图不存在：/.test(m)) return '总览图找不到了';
      if (/^总览图不在 drafts\/ 下/.test(m)) return '总览图要放在 drafts/ 里';
      if ((r = /^on\.(\w+) 的值「(.+?)」/.exec(m))) return `返回行为里「${r[1]}」写成了「${r[2]}」，要从列表里选`;
      if (/^on\.return_from_child 只能是/.test(m)) return '子页返回本页时只能选 keep / refresh / writeback';
      if ((r = /^links\[(\d+)\]：trigger 必填$/.exec(m))) return `第 ${Number(r[1]) + 1} 条连线要写触发（按钮名 / 行点击 / 失焦…）`;
      if ((r = /^links\[(\d+)\]：from「(.*)」不是已有页面/.exec(m))) return `第 ${Number(r[1]) + 1} 条连线的起点页「${r[2]}」不存在`;
      if ((r = /^links\[(\d+)\]：action「(.*)」不在枚举/.exec(m))) return `第 ${Number(r[1]) + 1} 条连线的动作「${r[2]}」不在可选范围里`;
      if ((r = /^links\[(\d+)\]（.*）：(\w+) 必须写 to$/.exec(m))) return `第 ${Number(r[1]) + 1} 条连线是 ${r[2]}，要选一个目标页`;
      if ((r = /^links\[(\d+)\]（.*）：to「(.*)」不是已有页面/.exec(m))) return `第 ${Number(r[1]) + 1} 条连线的目标页「${r[2]}」不存在，重新选`;
      if ((r = /^links\[(\d+)\]（.*）：present_style 仅用于 present/.exec(m))) return `第 ${Number(r[1]) + 1} 条连线的弹出样式只能用在 present 上，且要从列表里选`;
      if ((r = /^flow (\S+)：screens 里的「(.*)」不是已有页面/.exec(m))) return `流程 ${r[1]} 里的页面「${r[2]}」不存在`;
      if ((r = /^flow (\S+)：interrupt (\S+) 的 then\.to「(.*)」不是已有页面/.exec(m))) return `流程 ${r[1]} 的中断 ${r[2]} 要去的页面「${r[3]}」不存在`;
      if ((r = /^entries：to「(.*)」不是已有页面/.exec(m))) return `入口指向的页面「${r[1]}」不存在`;
      if ((r = /^flow id 重复：(.+)$/.exec(m))) return `流程 ${r[1]} 重复了，改一个名字`;
      if ((r = /^说明条目 id 重复：(.+)$/.exec(m))) return `说明编号 ${r[1]} 重复了，改一个`;
      if (/^module\.notes\[\d+\] 缺少 id$/.test(m)) return '有一条说明还没有编号';
      if ((r = /^说明 (\S+)：图片(?:不存在|不在 drafts\/ 下)/.exec(m))) return `说明 ${r[1]} 的来源图找不到了`;
      if ((r = /^页面 code 重复：(\S+)（(.+)）$/.exec(m))) return `文档编号 ${r[1]} 重复了（${r[2]}）`;
      if (/^code 必须是非空字符串/.test(m)) return '文档编号不能留空（不写就删掉）';
      return null;
    case 'S02':
      return '还没选这页调哪些接口（不调接口就点「本页没有接口」）';
    case 'S03':
      if (m.startsWith('没有配置 module.sources.api_doc')) return '还没选接口文档：在「更多 › 接口与清单」里选';
      if ((r = /^源文件不存在：(.+)$/.exec(m))) return `接口文档找不到：${r[1]}（在「更多 › 接口与清单」里换一个）`;
      if (/^apis 里有条目既没写 ref 也没写 endpoint/.test(m)) return '有一个接口没选清楚，删掉后重新选';
      if ((r = /^(.+?)：接口文档里找不到 (.+)$/.exec(m))) return `接口文档里找不到 ${r[2]}，换一个接口`;
      if ((r = /^(.+?)：接口文档里没有第 (.+) 条$/.exec(m))) return `接口文档里没有第 ${r[2]} 条，重新选接口`;
      if ((r = /^(.+?)：ref (.+?) 对应的接口是 (.+?)，与 endpoint (.+?) 不一致$/.exec(m))) return `接口编号 ${r[2]} 对应的是 ${r[3]}，和 ${r[4]} 对不上，重新选接口`;
      if ((r = /^(.+?)：(.+) 在文档里出现 \d+ 处/.exec(m))) return `${r[2]} 在接口文档里有好几条，重新选一次来指定哪一条`;
      if ((r = /^(.+?)：没有写 ref 或 endpoint$/.exec(m))) return '有一个接口没选清楚，删掉后重新选';
      if ((r = /^(.+?) 已有 ref \/ endpoint，pending 可以删掉/.exec(m))) return `${r[1]} 已经选了文档里的接口，「接口待文档」那行可以删掉`;
      return null;
    case 'S04':
      if ((r = /^(.+?) 的 (\S+) 可能为空（null），但没有/.exec(m))) return `${r[1]} 返回 ${r[2]} 为空时去哪页：拉一条连线，或标为忽略`;
      if ((r = /^(.+?) 的 (\S+) 可能为 (\S+)，但没有/.exec(m))) return `${r[1]} 返回 ${r[2]}=${r[3]} 时去哪页：拉一条连线，或标为忽略`;
      if ((r = /^(.+?) 的 branches 声明了 (\S+)，但文档返回表里没有/.exec(m))) return `${r[1]} 的返回里没有「${r[2]}」这个字段：手填它的取值，或取消「这个字段决定跳转」`;
      if ((r = /^(.+?) 的 (\S+) 被声明为分支字段，但文档(?:未给出返回字段表|未列出取值)/.exec(m))) return `${r[1]} 的「${r[2]}」文档没列出取值：手填取值，或取消「这个字段决定跳转」`;
      if ((r = /^(.+?) 的 (\S+) 文档列出 (.+?)，手填 values 里没有/.exec(m))) return `${r[1]} 的「${r[2]}」文档列出了 ${r[3]}，你手填的取值里没有：确认后补连线，或标为忽略`;
      if ((r = /^(.+?) 的 (\S+) 手填的 (.+?) 文档里没有/.exec(m))) return `${r[1]} 的「${r[2]}」你手填的 ${r[3]} 文档里没有：核对一下是不是写错了`;
      return null;
    case 'S13':
      if ((r = /^links\[(\d+)\]（.*）：deviation 没写原因$/.exec(m))) return `这条连线要写原因（第 ${Number(r[1]) + 1} 条的「偏离」说明）`;
      if ((r = /^(.+?) 的 ignore (.*?) 没写原因/.exec(m))) return `这条忽略要写原因（${r[1]} 的 ${r[2] || '这个取值'}）`;
      if ((r = /^(.+?)：tests_skip (\S+) 没写原因$/.exec(m))) return `跳过测试 ${r[2]} 要写原因`;
      if ((r = /^说明 (\S+)：skip 没写原因$/.exec(m))) return `说明 ${r[1]} 标了「本期不做 / 只是背景」，要写原因`;
      return null;
    case 'S05':
      if (m.startsWith('on.back')) return '还没写返回时数据怎么处理';
      if (m.startsWith('有「确定」类触发的连线')) return '这页有「确定」类按钮，还没写点确定后数据怎么处理';
      if (m.startsWith('本页有 push / present 出去的子页')) return '还没写从子页回到本页时数据怎么处理（保留 / 刷新 / 写回）';
      return null;
    case 'S06':
      if ((r = /^(\w+) 页必须写 states\.(\w+)$/.exec(m))) return `${r[1]} 页要写「${STATE_NAME[r[2]] ?? r[2]}」时显示什么`;
      if (m === '有接口的页面必须写 states.error') return '这页有接口，要写接口出错时显示什么';
      if ((r = /^states\.(\w+) 用的是默认值$/.exec(m))) return `「${STATE_NAME[r[1]] ?? r[1]}」还是默认写法，确认一下`;
      return null;
    case 'S07':
      if ((r = /^(.+?) 的 component「(.*)」不在枚举/.exec(m))) return `提示文案的样式「${r[2]}」不在可选范围里，重新选`;
      if (/的 text 不能为空/.test(m)) return '有一条提示文案没写内容';
      if ((r = /^message 的 text 是转述（「([\s\S]*)」）：写原文/.exec(m))) return `提示文字「${r[1]}」是转述，要写实际显示的原文（或「按清单 Txx 原文」「接口返回的 <字段> 原文」）`;
      if ((r = /^links\[(\d+)\]（.*?）的 text 是转述（「([\s\S]*)」）：写原文/.exec(m))) return `第 ${Number(r[1]) + 1} 条连线的提示文字「${r[2]}」是转述，要写实际显示的原文`;
      if ((r = /^flow (\S+) interrupt (\S+) 的 text 是转述（「([\s\S]*)」）：写原文/.exec(m))) return `流程 ${r[1]} 的中断 ${r[2]} 的提示文字「${r[3]}」是转述，要写实际显示的原文`;
      return null;
    case 'S08':
      if ((r = /^源文件不存在：(.+)$/.exec(m))) return `测试清单找不到：${r[1]}（在「更多 › 接口与清单」里换一个）`;
      if ((r = /^(T\d+)（.*?）没挂到任何页面的 tests，也不在 tests_skip 里：(.*)$/.exec(m))) return `测试 ${r[1]} 还没挂到页面，也没标为跳过：${r[2]}`;
      if ((r = /^tests 里的 (\S+) 不在清单/.exec(m))) return `页面上挂的测试 ${r[1]} 不在清单里`;
      return null;
    case 'S09':
      if ((r = /^flow (\S+)：state (\S+) 缺 start$/.exec(m))) return `流程 ${r[1]} 的「${r[2]}」还没写从哪儿开始`;
      if ((r = /^flow (\S+)：state (\S+) 缺 show_on$/.exec(m))) return `流程 ${r[1]} 的「${r[2]}」还没写在哪些页面显示`;
      if ((r = /^flow (\S+)：interrupt (\S+) 缺 then\.action$/.exec(m))) return `流程 ${r[1]} 的中断 ${r[2]} 还没写之后做什么`;
      if ((r = /^flow (\S+)：exit\.api (\S+) 在接口文档里找不到$/.exec(m))) return `流程 ${r[1]} 退出时调的接口 ${r[2]} 在接口文档里找不到`;
      return null;
    case 'S10':
      if ((r = /^links\[(\d+)\]：(\S+) popTo (\S+)，但/.exec(m))) return `第 ${Number(r[1]) + 1} 条连线：${r[2]} 返回到 ${r[3]}，但从入口走不到那里，检查一下`;
      if ((r = /^links\[(\d+)\]（.*）：returns 缺 via$/.exec(m))) return `第 ${Number(r[1]) + 1} 条连线写了回传，但没写通过什么回调`;
      return null;
    case 'S11':
      if ((r = /^entries：在 module\.repo 下找不到 (\S+)\.swift/.exec(m))) return `在 trunk 里找不到入口类 ${r[1]}，检查类名`;
      return null;
    case 'S12':
      if ((r = /^\S+ 未决：(.*)$/.exec(m))) return `未决问题：${r[1]}`;
      return null;
    case 'S14':
      if ((r = /^输入「(.*)」带 judge_on_blur 会调接口，但本页没有接口$/.exec(m))) return `输入项「${r[1]}」失焦要调接口，但这页还没选接口`;
      return null;
    case 'S15':
      if ((r = /^(.+?) 返回 (.+?) 未说明用途/.exec(m))) return `${r[1]} 返回的 ${r[2]} 还没说明用途（写进「用途」，或标为不用）`;
      return null;
    case 'S16':
      if ((r = /^(.+?) 缺少必填入参 (.+?)，请在 params/.exec(m))) return `${r[1]} 的必填入参 ${r[2]} 还没写值从哪来`;
      return null;
    case 'S19':
      if ((r = /^接口待文档：(.+)（([^（）]*)）$/.exec(m))) return `接口待文档：${r[1]}（AI 会先做界面，文档到了再接请求）`;
      if (m.startsWith('没有配置 module.sources.api_doc')) return '还没有接口文档：可以先标「接口待文档」，写代码前要补上';
      if ((r = /^接口文档不存在：(.+)$/.exec(m))) return `接口文档找不到：${r[1]}（在「更多 › 接口与清单」里换一个）`;
      if ((r = /^(.+?) 的 (\S+) 是分支字段，文档没到/.exec(m))) return `${r[1]} 的「${r[2]}」决定跳转，但文档还没到：手填它的取值，或等文档`;
      return null;
    case 'S20':
      if (m.startsWith('接口文档已换版')) return '接口文档换了版本，在「接口与清单」里查看变化并确认';
      if ((r = /^接口文档换版：(\S+) 已从新版消失（(影响：[^）]*)）$/.exec(m))) return `接口 ${r[1]} 新版文档里没有了（${r[2]}）：换一个接口，或向后端确认`;
      if ((r = /^接口文档换版：(\S+) 改了路径 \S+ → (\S+)（(影响：[^）]*)）$/.exec(m))) return `接口 ${r[1]} 改了路径，新版是 ${r[2]}（${r[3]}）：把引用改成新路径`;
      if ((r = /^接口文档换版：(\S+) 新增必填入参 (.+?)（(影响：[^；）]*)/.exec(m))) return `接口 ${r[1]} 新增必填入参 ${r[2]}（${r[3]}）：写进 params，说明值从哪来`;
      if ((r = /^接口文档换版：(\S+) (\S+) 取值 (.+?)（(影响：[^；）]*)/.exec(m))) return `接口 ${r[1]} 的「${r[2]}」取值有变化：${r[3]}（${r[4]}）：对照新取值补连线或忽略`;
      if ((r = /^接口文档换版：(\S+) 返回字段 (.+?)（(影响：[^；）]*)）$/.exec(m))) return `接口 ${r[1]} 返回字段有变化：${r[2]}（${r[3]}）：看看用到的字段还在不在`;
      return null;
    case 'S18':
      if (m === 'variant_of 必须是主页面的 id') return '这是某页的另一种展示，还没选主页面';
      if (m === '不能是自己的另一种展示') return '不能设成自己的另一种展示，换一个主页面';
      if ((r = /^variant_of 指向的页面「(.*)」不存在$/.exec(m))) return `主页面「${r[1]}」不存在，重新选一个`;
      if ((r = /^「(.*)」本身也是展示页/.exec(m))) return `「${r[1]}」本身也是另一页的展示，不能再套一层：主页面选它的主页面`;
      if (m.startsWith('展示页必须写 when')) return '要写清什么情况下显示成这样（例：接口返回 code=notAvailable）';
      if ((r = /^展示页的 (\S+) 以主页面为准/.exec(m))) return `展示页的「${r[1]}」以主页面为准，这里写了不生效`;
      return null;
    case 'S21':
      if ((r = /^说明 (\S+) 没挂到任何页面/.exec(m))) return `说明 ${r[1]} 还没挂到页面：在「说明条目」里指定，或标本期不做`;
      if ((r = /^说明 (\S+) 提到 (.+?)，需求包里没有 code=/.exec(m))) return `说明 ${r[1]} 提到 ${r[2]}，包里没有这个编号的页面`;
      if ((r = /^说明 (\S+) 提到 (\S+)，自动关联到 (\S+)$/.exec(m))) return `说明 ${r[1]} 自动关联到 ${r[3]}`;
      if ((r = /^说明 (\S+) 的文字是识别出来的/.exec(m))) return `说明 ${r[1]} 的文字是识别的，核对一下`;
      if ((r = /^说明 (\S+)：screens 里的「(.*)」不是已有页面/.exec(m))) return `说明 ${r[1]} 挂的页面「${r[2]}」不存在，重新选`;
      if ((r = /^说明 (\S+)：skip\.kind/.exec(m))) return `说明 ${r[1]} 的「本期不做 / 只是背景」类型不对，重新选`;
      if ((r = /^说明 (\S+)：scope 只能是 module/.exec(m))) return `说明 ${r[1]} 的适用范围不对：只能是整个模块`;
      return null;
    case 'S22':
      if ((r = /^说明 (\S+) 还没落到需求包字段/.exec(m))) return `说明 ${r[1]} 还没落到具体字段（AI 会在写代码前问你）`;
      if ((r = /^说明 (\S+)：lands/.exec(m))) return `说明 ${r[1]} 的「落到哪个字段」写法不对（页面要存在，字段是 states 或 on）`;
      if ((r = /^(.+?)：note「(.+?)」不是 module\.notes 里的条目/.exec(m))) return `${r[1]} 标记的说明「${r[2]}」不存在`;
      if ((r = /^calc\[(\d+)\]/.exec(m))) return `第 ${Number(r[1]) + 1} 条计算规则写得不完整（要有名称、输入、输出和至少 2 个「给定 → 期望」的例子）`;
      if ((r = /^display\[(\d+)\]/.exec(m))) return `第 ${Number(r[1]) + 1} 条展示规则写得不完整（要有类型、对象；默认文案要写内容）`;
      if (/^(display|calc) 必须是列表/.test(m)) return `${m.slice(0, m.indexOf(' '))} 要写成列表`;
      return null;
    default:
      return null;
  }
}

/** 检查结果给用户看的话：按规则编号 + 消息模式改写；没覆盖到的原样（去掉页面前缀）显示。 */
export function plainMessage(f: PlainFinding): string {
  const body = bareMessage(f);
  return rewrite(f.id, body) ?? body;
}

/** 悬停提示：规则编号 + 检查器的原话。 */
export function findingTitle(f: PlainFinding): string {
  return `规则 ${f.id}｜${f.message}`;
}
