import { locale, t } from './i18n';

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

// 下面几张表在显示时才取译文（语言可能在运行中切换）
const moduleField = (k: string) => ({ name: t('模块名'), repo: t('trunk 路径'), dir: t('代码目录'), prefix: t('类名前缀') } as Record<string, string>)[k] ?? k;
const screenField = (k: string) => ({ id: t('页面名称'), kind: t('页面类型'), draft: t('草稿图'), design: t('设计方式'), title: t('导航标题') } as Record<string, string>)[k] ?? k;
const stateName = (k: string) => ({ loading: t('加载中'), empty: t('空态'), error: t('出错') } as Record<string, string>)[k] ?? k;
// 检查器认的写法（写进 spec 的内容），英文界面里也原样给出
const FROM_LIST = '按清单 Txx 原文';
const FROM_LIST_T26 = '按清单 T26 原文';
const FROM_API = '接口返回的 <字段> 原文';
const dirHint = () => t('代码目录要选 trunk 里的文件夹');

// 检查消息里夹着的固定中文片段；中文界面下都原样返回
/** 「、」分隔的清单 */
const list = (s: string) => s.replace(/、/g, t('、'));
/** 接口名：待文档的接口叫「待文档「用途」」 */
function apiName(s: string): string {
  const r = /^待文档「(.*)」$/.exec(s);
  return r ? t('待文档「{use}」', { use: r[1] }) : s;
}
/** 「影响：A、B」 */
function affected(s: string): string {
  if (locale.value === 'zh') return s;
  const rest = s.replace(/^影响：/, '');
  return t('影响：{ids}', { ids: rest.startsWith('（未找到引用页面') ? t('（未找到引用页面）') : list(rest) });
}
/** S12：问题后面跟着「（卡住：…）」 */
function openQuestion(s: string): string {
  const r = /^([\s\S]*)（卡住：([^（）]*)）$/.exec(s);
  if (!r) return s;
  return t('{question}（卡住：{pages}）', { question: r[1], pages: r[2] === '全部页面' ? t('全部页面') : list(r[2]) });
}
/** 没带路径时，消息里写的是「接口文档」「测试清单」 */
const docPath = (s: string) => (s === '接口文档' ? t('接口文档') : s === '测试清单' ? t('测试清单|消息') : s);
const unwritten = (s: string) => (s === '未写 when' ? t('未写 when') : s);

/** 去掉「留到 X 门：」和「<页面>：」前缀，只留规则本身说的话。 */
export function bareMessage(f: PlainFinding): string {
  const m = f.message.replace(/^(?:接口待文档，)?留到 \w+ 门：/, '');
  return f.screen && m.startsWith(`${f.screen}：`) ? m.slice(f.screen.length + 1) : m;
}

function rewrite(id: string, m: string): string | null {
  let r: RegExpExecArray | null;
  switch (id) {
    case 'S01':
      if (/^(module\.)?dir 必填$/.test(m) || /^dir 必须是非空的相对路径/.test(m) || /^dir「.*」必须是相对 repo/.test(m)) return dirHint();
      if ((r = /^module\.(\w+) 必填$/.exec(m))) return t('模块信息里还没填「{field}」', { field: moduleField(r[1]) });
      if (m === 'draft 必填') return t('这页还没有草稿图：选一张图、粘贴一张，或标记「本页无草稿图」并写原因');
      if ((r = /^(id|kind|draft|design|title) 必填$/.exec(m))) return t('「{field}」还没填', { field: screenField(r[1]) });
      if (/^页面还没起名（会成为类名/.test(m)) return t('这页还叫 PageN，给它起个名字（会成为类名）');
      if (/^module\.dir .* 已有代码/.test(m)) return t('代码目录里已经有这个模块的代码，新页面会建进去；要做新模块就换个目录');
      if (m === '有页面缺少 id') return t('有一张页面还没起名字');
      if ((r = /^页面 id 重复：(.+)$/.exec(m))) return t('页面名称 {id} 重复了，改一个', { id: r[1] });
      if (m === 'screens 必须是非空列表') return t('还没有页面：粘贴或拖入草稿图来建页面');
      if (m === 'version 必须为 1') return t('需求包版本号要写 version: 1');
      if (m === 'spec.yaml 顶层必须是一个映射') return t('spec.yaml 的结构不对，用文本编辑器打开检查');
      if ((r = /^kind「(.+?)」不在枚举/.exec(m))) return t('页面类型「{kind}」不在可选范围里，重新选一个', { kind: r[1] });
      if (/^design 只能是/.test(m)) return t('设计方式只能是 direct（照草稿做）或 directions（先出方向）');
      if (/^draft: none 时必须在 note 说明原因/.test(m)) return t('这页没有草稿图，要在备注里写原因');
      if ((r = /^草稿图不存在：(.+)$/.exec(m))) return t('草稿图文件不见了（{path}）：重新选择，或粘贴替换', { path: r[1] });
      if ((r = /^附图不存在：(.+)$/.exec(m))) return t('这页的附图找不到了：{file}', { file: r[1].split('/').pop() ?? '' });
      if (/^附图不在 drafts\/ 下/.test(m)) return t('这页的附图要放在 drafts/ 里');
      if (/^总览图不存在：/.test(m)) return t('总览图找不到了');
      if (/^总览图不在 drafts\/ 下/.test(m)) return t('总览图要放在 drafts/ 里');
      if ((r = /^on\.(\w+) 的值「(.+?)」/.exec(m))) return t('返回行为里「{key}」写成了「{value}」，要从列表里选', { key: r[1], value: r[2] });
      if (/^on\.return_from_child 只能是/.test(m)) return t('子页返回本页时只能选 keep / refresh / writeback');
      if ((r = /^links\[(\d+)\]：trigger 必填$/.exec(m))) return t('第 {n} 条连线要写触发（按钮名 / 行点击 / 失焦…）', { n: Number(r[1]) + 1 });
      if ((r = /^links\[(\d+)\]：from「(.*)」不是已有页面/.exec(m))) return t('第 {n} 条连线的起点页「{page}」不存在', { n: Number(r[1]) + 1, page: r[2] });
      if ((r = /^links\[(\d+)\]：action「(.*)」不在枚举/.exec(m))) return t('第 {n} 条连线的动作「{action}」不在可选范围里', { n: Number(r[1]) + 1, action: r[2] });
      if ((r = /^links\[(\d+)\]（.*）：(\w+) 必须写 to$/.exec(m))) return t('第 {n} 条连线是 {action}，要选一个目标页', { n: Number(r[1]) + 1, action: r[2] });
      if ((r = /^links\[(\d+)\]（.*）：to「(.*)」不是已有页面/.exec(m))) return t('第 {n} 条连线的目标页「{page}」不存在，重新选', { n: Number(r[1]) + 1, page: r[2] });
      if ((r = /^links\[(\d+)\]（.*）：present_style 仅用于 present/.exec(m))) return t('第 {n} 条连线的弹出样式只能用在 present 上，且要从列表里选', { n: Number(r[1]) + 1 });
      if ((r = /^flow (\S+)：screens 里的「(.*)」不是已有页面/.exec(m))) return t('流程 {flow} 里的页面「{page}」不存在', { flow: r[1], page: r[2] });
      if ((r = /^flow (\S+)：interrupt (\S+) 的 then\.to「(.*)」不是已有页面/.exec(m))) return t('流程 {flow} 的中断 {id} 要去的页面「{page}」不存在', { flow: r[1], id: r[2], page: r[3] });
      if ((r = /^entries：to「(.*)」不是已有页面/.exec(m))) return t('入口指向的页面「{page}」不存在', { page: r[1] });
      if ((r = /^flow id 重复：(.+)$/.exec(m))) return t('流程 {flow} 重复了，改一个名字', { flow: r[1] });
      if ((r = /^说明条目 id 重复：(.+)$/.exec(m))) return t('说明编号 {id} 重复了，改一个', { id: r[1] });
      if (/^module\.notes\[\d+\] 缺少 id$/.test(m)) return t('有一条说明还没有编号');
      if ((r = /^说明 (\S+)：图片(?:不存在|不在 drafts\/ 下)/.exec(m))) return t('说明 {id} 的来源图找不到了', { id: r[1] });
      if ((r = /^页面 code 重复：(\S+)（(.+)）$/.exec(m))) return t('文档编号 {code} 重复了（{pages}）', { code: r[1], pages: list(r[2]) });
      if (/^code 必须是非空字符串/.test(m)) return t('文档编号不能留空（不写就删掉）');
      return null;
    case 'S02':
      return t('还没选这页调哪些接口（不调接口就点「本页没有接口」）');
    case 'S03':
      if (m.startsWith('没有配置 module.sources.api_doc')) return t('还没选接口文档：在「更多 › 接口与清单」里选');
      if ((r = /^源文件不存在：(.+)$/.exec(m))) return t('接口文档找不到：{path}（在「更多 › 接口与清单」里换一个）', { path: docPath(r[1]) });
      if (/^apis 里有条目既没写 ref 也没写 endpoint/.test(m)) return t('有一个接口没选清楚，删掉后重新选');
      if ((r = /^(.+?)：接口文档里找不到 (.+)$/.exec(m))) return t('接口文档里找不到 {api}，换一个接口', { api: r[2] });
      if ((r = /^(.+?)：接口文档里没有第 (.+) 条$/.exec(m))) return t('接口文档里没有第 {ref} 条，重新选接口', { ref: r[2] });
      if ((r = /^(.+?)：ref (.+?) 对应的接口是 (.+?)，与 endpoint (.+?) 不一致$/.exec(m))) return t('接口编号 {ref} 对应的是 {actual}，和 {endpoint} 对不上，重新选接口', { ref: r[2], actual: r[3], endpoint: r[4] });
      if ((r = /^(.+?)：(.+) 在文档里出现 \d+ 处/.exec(m))) return t('{api} 在接口文档里有好几条，重新选一次来指定哪一条', { api: r[2] });
      if ((r = /^(.+?)：没有写 ref 或 endpoint$/.exec(m))) return t('有一个接口没选清楚，删掉后重新选');
      if ((r = /^(.+?) 已有 ref \/ endpoint，pending 可以删掉/.exec(m))) return t('{api} 已经选了文档里的接口，「接口待文档」那行可以删掉', { api: apiName(r[1]) });
      return null;
    case 'S04':
      if ((r = /^(.+?) 的 (\S+) 可能为空（null），但没有/.exec(m))) return t('{api} 返回 {field} 为空时去哪页：拉一条连线，或标为忽略', { api: apiName(r[1]), field: r[2] });
      if ((r = /^(.+?) 的 (\S+) 可能为 (\S+)，但没有/.exec(m))) return t('{api} 返回 {field}={value} 时去哪页：拉一条连线，或标为忽略', { api: apiName(r[1]), field: r[2], value: r[3] });
      if ((r = /^(.+?) 的 branches 声明了 (\S+)，但文档返回表里没有/.exec(m))) return t('{api} 的返回里没有「{field}」这个字段：手填它的取值，或取消「这个字段决定跳转」', { api: apiName(r[1]), field: r[2] });
      if ((r = /^(.+?) 的 (\S+) 被声明为分支字段，但文档(?:未给出返回字段表|未列出取值)/.exec(m))) return t('{api} 的「{field}」文档没列出取值：手填取值，或取消「这个字段决定跳转」', { api: apiName(r[1]), field: r[2] });
      if ((r = /^(.+?) 的 (\S+) 文档列出 (.+?)，手填 values 里没有/.exec(m))) return t('{api} 的「{field}」文档列出了 {values}，你手填的取值里没有：确认后补连线，或标为忽略', { api: apiName(r[1]), field: r[2], values: list(r[3]) });
      if ((r = /^(.+?) 的 (\S+) 手填的 (.+?) 文档里没有/.exec(m))) return t('{api} 的「{field}」你手填的 {values} 文档里没有：核对一下是不是写错了', { api: apiName(r[1]), field: r[2], values: list(r[3]) });
      return null;
    case 'S13':
      if ((r = /^links\[(\d+)\]（.*）：deviation 没写原因$/.exec(m))) return t('这条连线要写原因（第 {n} 条的「偏离」说明）', { n: Number(r[1]) + 1 });
      if ((r = /^(.+?) 的 ignore (.*?) 没写原因/.exec(m))) return t('这条忽略要写原因（{api} 的 {value}）', { api: apiName(r[1]), value: r[2] || t('这个取值') });
      if ((r = /^(.+?)：tests_skip (\S+) 没写原因$/.exec(m))) return t('跳过测试 {test} 要写原因', { test: r[2] });
      if ((r = /^说明 (\S+)：skip 没写原因$/.exec(m))) return t('说明 {id} 标了「本期不做 / 只是背景」，要写原因', { id: r[1] });
      return null;
    case 'S05':
      if (m.startsWith('on.back')) return t('还没写返回时数据怎么处理');
      if (m.startsWith('有「确定」类触发的连线')) return t('这页有「确定」类按钮，还没写点确定后数据怎么处理');
      if (m.startsWith('本页有 push / present 出去的子页')) return t('还没写从子页回到本页时数据怎么处理（保留 / 刷新 / 写回）');
      return null;
    case 'S06':
      if ((r = /^(\w+) 页必须写 states\.(\w+)$/.exec(m))) return t('{kind} 页要写「{state}」时显示什么', { kind: r[1], state: stateName(r[2]) });
      if (m === '有接口的页面必须写 states.error') return t('这页有接口，要写接口出错时显示什么');
      if ((r = /^states\.(\w+) 用的是默认值$/.exec(m))) return t('「{state}」还是默认写法，确认一下', { state: stateName(r[1]) });
      return null;
    case 'S07':
      if ((r = /^(.+?) 的 component「(.*)」不在枚举/.exec(m))) return t('提示文案的样式「{style}」不在可选范围里，重新选', { style: r[2] });
      if (/的 text 不能为空/.test(m)) return t('有一条提示文案没写内容');
      if ((r = /^message 的 text 是转述（「([\s\S]*)」）：写原文/.exec(m))) return t('提示文字「{text}」是转述，要写实际显示的原文（或「{list}」「{api}」）', { text: r[1], list: FROM_LIST, api: FROM_API });
      if ((r = /^links\[(\d+)\]（.*?）的 text 是转述（「([\s\S]*)」）：写原文/.exec(m))) return t('第 {n} 条连线的提示文字「{text}」是转述，要写实际显示的原文', { n: Number(r[1]) + 1, text: r[2] });
      if ((r = /^flow (\S+) interrupt (\S+) 的 text 是转述（「([\s\S]*)」）：写原文/.exec(m))) return t('流程 {flow} 的中断 {id} 的提示文字「{text}」是转述，要写实际显示的原文', { flow: r[1], id: r[2], text: r[3] });
      return null;
    case 'S08':
      if ((r = /^源文件不存在：(.+)$/.exec(m))) return t('测试清单找不到：{path}（在「更多 › 接口与清单」里换一个）', { path: docPath(r[1]) });
      if ((r = /^(T\d+)（.*?）没挂到任何页面的 tests，也不在 tests_skip 里：(.*)$/.exec(m))) return t('测试 {test} 还没挂到页面，也没标为跳过：{text}', { test: r[1], text: r[2] });
      if ((r = /^tests 里的 (\S+) 不在清单/.exec(m))) return t('页面上挂的测试 {test} 不在清单里', { test: r[1] });
      return null;
    case 'S09':
      if ((r = /^flow (\S+)：state (\S+) 缺 start$/.exec(m))) return t('流程 {flow} 的「{key}」还没写从哪儿开始', { flow: r[1], key: r[2] });
      if ((r = /^flow (\S+)：state (\S+) 缺 show_on$/.exec(m))) return t('流程 {flow} 的「{key}」还没写在哪些页面显示', { flow: r[1], key: r[2] });
      if ((r = /^flow (\S+)：interrupt (\S+) 缺 then\.action$/.exec(m))) return t('流程 {flow} 的中断 {id} 还没写之后做什么', { flow: r[1], id: r[2] });
      if ((r = /^flow (\S+)：exit\.api (\S+) 在接口文档里找不到$/.exec(m))) return t('流程 {flow} 退出时调的接口 {api} 在接口文档里找不到', { flow: r[1], api: r[2] });
      return null;
    case 'S10':
      if ((r = /^links\[(\d+)\]：(\S+) popTo (\S+)，但/.exec(m))) return t('第 {n} 条连线：{from} 返回到 {to}，但从入口走不到那里，检查一下', { n: Number(r[1]) + 1, from: r[2], to: r[3] });
      if ((r = /^links\[(\d+)\]（.*）：returns 缺 via$/.exec(m))) return t('第 {n} 条连线写了回传，但没写通过什么回调', { n: Number(r[1]) + 1 });
      return null;
    case 'S11':
      if ((r = /^entries：在 module\.repo 下找不到 (\S+)\.swift/.exec(m))) return t('在 trunk 里找不到入口类 {name}，检查类名', { name: r[1] });
      return null;
    case 'S12':
      if ((r = /^\S+ 未决：(.*)$/.exec(m))) return t('未决问题：{question}', { question: openQuestion(r[1]) });
      return null;
    case 'S14':
      if ((r = /^输入「(.*)」带 judge_on_blur 会调接口，但本页没有接口$/.exec(m))) return t('输入项「{field}」失焦要调接口，但这页还没选接口', { field: r[1] });
      return null;
    case 'S15':
      if ((r = /^(.+?) 返回 (.+?) 未说明用途/.exec(m))) return t('{api} 返回的 {fields} 还没说明用途（写进「用途」，或标为不用）', { api: apiName(r[1]), fields: list(r[2]) });
      return null;
    case 'S16':
      if ((r = /^(.+?) 缺少必填入参 (.+?)，请在 params/.exec(m))) return t('{api} 的必填入参 {params} 还没写值从哪来', { api: apiName(r[1]), params: list(r[2]) });
      return null;
    case 'S19':
      if ((r = /^接口待文档：(.+)（([^（）]*)）$/.exec(m))) return t('接口待文档：{use}（AI 会先做界面，文档到了再接请求）', { use: r[1] });
      if (m.startsWith('没有配置 module.sources.api_doc')) return t('还没有接口文档：可以先标「接口待文档」，写代码前要补上');
      if ((r = /^接口文档不存在：(.+)$/.exec(m))) return t('接口文档找不到：{path}（在「更多 › 接口与清单」里换一个）', { path: docPath(r[1]) });
      if ((r = /^(.+?) 的 (\S+) 是分支字段，文档没到/.exec(m))) return t('{api} 的「{field}」决定跳转，但文档还没到：手填它的取值，或等文档', { api: apiName(r[1]), field: r[2] });
      return null;
    case 'S20':
      if (m.startsWith('接口文档已换版')) return t('接口文档换了版本，在「接口与清单」里查看变化并确认');
      if ((r = /^接口文档换版：(\S+) 已从新版消失（(影响：[^）]*)）$/.exec(m))) return t('接口 {api} 新版文档里没有了（{affected}）：换一个接口，或向后端确认', { api: r[1], affected: affected(r[2]) });
      if ((r = /^接口文档换版：(\S+) 改了路径 \S+ → (\S+)（(影响：[^）]*)）$/.exec(m))) return t('接口 {api} 改了路径，新版是 {next}（{affected}）：把引用改成新路径', { api: r[1], next: r[2], affected: affected(r[3]) });
      if ((r = /^接口文档换版：(\S+) 新增必填入参 (.+?)（(影响：[^；）]*)/.exec(m))) return t('接口 {api} 新增必填入参 {params}（{affected}）：写进 params，说明值从哪来', { api: r[1], params: list(r[2]), affected: affected(r[3]) });
      if ((r = /^接口文档换版：(\S+) (\S+) 取值 (.+?)（(影响：[^；）]*)/.exec(m))) return t('接口 {api} 的「{field}」取值有变化：{change}（{affected}）：对照新取值补连线或忽略', { api: r[1], field: r[2], change: list(r[3]), affected: affected(r[4]) });
      if ((r = /^接口文档换版：(\S+) 返回字段 (.+?)（(影响：[^；）]*)）$/.exec(m))) return t('接口 {api} 返回字段有变化：{change}（{affected}）：看看用到的字段还在不在', { api: r[1], change: list(r[2]), affected: affected(r[3]) });
      return null;
    case 'S18':
      if (m === 'variant_of 必须是主页面的 id') return t('这是某页的另一种展示，还没选主页面');
      if (m === '不能是自己的另一种展示') return t('不能设成自己的另一种展示，换一个主页面');
      if ((r = /^variant_of 指向的页面「(.*)」不存在$/.exec(m))) return t('主页面「{page}」不存在，重新选一个', { page: r[1] });
      if ((r = /^「(.*)」本身也是展示页/.exec(m))) return t('「{page}」本身也是另一页的展示，不能再套一层：主页面选它的主页面', { page: r[1] });
      if (m.startsWith('展示页必须写 when')) return t('要写清什么情况下显示成这样（例：接口返回 code=notAvailable）');
      if ((r = /^展示页的 (\S+) 以主页面为准/.exec(m))) return t('展示页的「{key}」以主页面为准，这里写了不生效', { key: r[1] });
      return null;
    case 'S21':
      if ((r = /^说明 (\S+) 没挂到任何页面/.exec(m))) return t('说明 {id} 还没挂到页面：在「说明条目」里指定，或标本期不做', { id: r[1] });
      if ((r = /^说明 (\S+) 提到 (.+?)，需求包里没有 code=/.exec(m))) return t('说明 {id} 提到 {codes}，包里没有这个编号的页面', { id: r[1], codes: list(r[2]) });
      if ((r = /^说明 (\S+) 提到 (\S+)，自动关联到 (\S+)$/.exec(m))) return t('说明 {id} 自动关联到 {page}', { id: r[1], page: r[3] });
      if ((r = /^说明 (\S+) 的文字是识别出来的/.exec(m))) return t('说明 {id} 的文字是识别的，核对一下', { id: r[1] });
      if ((r = /^说明 (\S+)：screens 里的「(.*)」不是已有页面/.exec(m))) return t('说明 {id} 挂的页面「{page}」不存在，重新选', { id: r[1], page: r[2] });
      if ((r = /^说明 (\S+)：skip\.kind/.exec(m))) return t('说明 {id} 的「本期不做 / 只是背景」类型不对，重新选', { id: r[1] });
      if ((r = /^说明 (\S+)：scope 只能是 module/.exec(m))) return t('说明 {id} 的适用范围不对：只能是整个模块', { id: r[1] });
      return null;
    case 'S22':
      if ((r = /^说明 (\S+) 还没落到需求包字段/.exec(m))) return t('说明 {id} 还没落到具体字段（AI 会在写代码前问你）', { id: r[1] });
      if ((r = /^说明 (\S+)：lands/.exec(m))) return t('说明 {id} 的「落到哪个字段」写法不对（页面要存在，字段是 states 或 on）', { id: r[1] });
      if ((r = /^(.+?)：note「(.+?)」不是 module\.notes 里的条目/.exec(m))) return t('{where} 标记的说明「{id}」不存在', { where: r[1], id: r[2] });
      if ((r = /^calc\[(\d+)\]/.exec(m))) return t('第 {n} 条计算规则写得不完整（要有名称、输入、输出和至少 2 个「给定 → 期望」的例子）', { n: Number(r[1]) + 1 });
      if ((r = /^display\[(\d+)\]/.exec(m))) return t('第 {n} 条展示规则写得不完整（要有类型、对象；默认文案要写内容）', { n: Number(r[1]) + 1 });
      if (/^(display|calc) 必须是列表/.test(m)) return t('{key} 要写成列表', { key: m.slice(0, m.indexOf(' ')) });
      return null;
    default:
      return null;
  }
}

// ---------- 没改写的消息（spec-core 原话）的英文 ----------

type Raw = [RegExp, (r: RegExpExecArray) => string];
const n1 = (s: string) => Number(s) + 1;

/** spec-core/src/check.ts（及它用到的 apidoc / apidiff / load）的消息模板，顺序从具体到笼统。只在英文界面用。 */
const RAW: Raw[] = [
  // S01 结构
  [/^spec\.yaml 顶层必须是一个映射$/, () => t('spec.yaml 顶层必须是一个映射')],
  [/^spec\.yaml 解析失败：([\s\S]*)$/, (r) => t('spec.yaml 解析失败：{reason}', { reason: r[1] })],
  [/^module\.(\w+) 必填$/, (r) => t('module.{key} 必填', { key: r[1] })],
  [/^version 必须为 1$/, () => t('version 必须为 1')],
  [/^screens 必须是非空列表$/, () => t('screens 必须是非空列表')],
  [/^有页面缺少 id$/, () => t('有页面缺少 id')],
  [/^页面 id 重复：(.+)$/, (r) => t('页面 id 重复：{id}', { id: r[1] })],
  [/^module\.dir (.+) 已有代码：开工后新页面会建进这个已有模块，若是新模块请换目录或改 module\.name$/, (r) => t('module.dir {dir} 已有代码：开工后新页面会建进这个已有模块，若是新模块请换目录或改 module.name', { dir: r[1] })],
  [/^(id|kind|draft|design|title) 必填$/, (r) => t('{key} 必填', { key: r[1] })],
  [/^dir 必须是非空的相对路径$/, () => t('dir 必须是非空的相对路径')],
  [/^dir「(.*)」必须是相对 repo 的路径，且不能含 \.\.$/, (r) => t('dir「{dir}」必须是相对 repo 的路径，且不能含 ..', { dir: r[1] })],
  [/^目录 (.+) 不存在，将新建目录$/, (r) => t('目录 {dir} 不存在，将新建目录', { dir: r[1] })],
  [/^页面还没起名（会成为类名 (.+)）$/, (r) => t('页面还没起名（会成为类名 {name}）', { name: r[1] })],
  [/^title 缺省，导航标题用模块名「(.*)」$/, (r) => t('title 缺省，导航标题用模块名「{name}」', { name: r[1] })],
  [/^kind「(.*)」不在枚举 (.+) 内$/, (r) => t('kind「{value}」不在枚举 {list} 内', { value: r[1], list: r[2] })],
  [/^design 只能是 direct 或 directions$/, () => t('design 只能是 direct 或 directions')],
  [/^draft: none 时必须在 note 说明原因$/, () => t('draft: none 时必须在 note 说明原因')],
  [/^草稿图不存在：(.+)$/, (r) => t('草稿图不存在：{path}', { path: r[1] })],
  [/^附图不在 drafts\/ 下：(.+)$/, (r) => t('附图不在 drafts/ 下：{path}', { path: r[1] })],
  [/^附图不存在：(.+)$/, (r) => t('附图不存在：{path}', { path: r[1] })],
  [/^on\.return_from_child 只能是 keep\/refresh\/writeback$/, () => t('on.return_from_child 只能是 keep/refresh/writeback')],
  [/^on\.(.+?) 的值「(.*)」不在枚举 (.+) 内$/, (r) => t('on.{key} 的值「{value}」不在枚举 {list} 内', { key: r[1], value: r[2], list: r[3] })],
  [/^总览图不在 drafts\/ 下：(.+)$/, (r) => t('总览图不在 drafts/ 下：{path}', { path: r[1] })],
  [/^总览图不存在：(.+)$/, (r) => t('总览图不存在：{path}', { path: r[1] })],
  [/^links\[(\d+)\]：from「(.*)」不是已有页面$/, (r) => t('links[{i}]：from「{page}」不是已有页面', { i: r[1], page: r[2] })],
  [/^links\[(\d+)\]：trigger 必填$/, (r) => t('links[{i}]：trigger 必填', { i: r[1] })],
  [/^links\[(\d+)\]：action「(.*)」不在枚举 (.+) 内$/, (r) => t('links[{i}]：action「{value}」不在枚举 {list} 内', { i: r[1], value: r[2], list: r[3] })],
  [/^links\[(\d+)\]（(.*?)）：to「(.*)」不是已有页面$/, (r) => t('links[{i}]（{from}）：to「{page}」不是已有页面', { i: r[1], from: r[2], page: r[3] })],
  [/^links\[(\d+)\]（(.*?)）：present_style 仅用于 present，取值 (.+)$/, (r) => t('links[{i}]（{from}）：present_style 仅用于 present，取值 {list}', { i: r[1], from: r[2], list: r[3] })],
  [/^links\[(\d+)\]（(.*?)）：(\S+) 必须写 to$/, (r) => t('links[{i}]（{from}）：{action} 必须写 to', { i: r[1], from: r[2], action: r[3] })],
  [/^flows 有条目缺少 id$/, () => t('flows 有条目缺少 id')],
  [/^flow id 重复：(.+)$/, (r) => t('flow id 重复：{id}', { id: r[1] })],
  [/^flow (.+?)：screens 里的「(.*)」不是已有页面$/, (r) => t('flow {flow}：screens 里的「{page}」不是已有页面', { flow: r[1], page: r[2] })],
  [/^flow (.+?)：interrupt (.+?) 的 then\.to「(.*)」不是已有页面$/, (r) => t('flow {flow}：interrupt {id} 的 then.to「{page}」不是已有页面', { flow: r[1], id: r[2], page: r[3] })],
  [/^entries：to「(.*)」不是已有页面$/, (r) => t('entries：to「{page}」不是已有页面', { page: r[1] })],
  [/^code 必须是非空字符串（文档里的页面编号）$/, () => t('code 必须是非空字符串（文档里的页面编号）')],
  [/^页面 code 重复：(.+?)（(.+)）$/, (r) => t('页面 code 重复：{code}（{pages}）', { code: r[1], pages: list(r[2]) })],
  [/^module\.notes\[(\d+)\] 必须是映射$/, (r) => t('module.notes[{i}] 必须是映射', { i: r[1] })],
  [/^module\.notes\[(\d+)\] 缺少 id$/, (r) => t('module.notes[{i}] 缺少 id', { i: r[1] })],
  [/^说明条目 id 重复：(.+)$/, (r) => t('说明条目 id 重复：{id}', { id: r[1] })],
  [/^说明 (.+?)：图片不在 drafts\/ 下：(.+)$/, (r) => t('说明 {id}：图片不在 drafts/ 下：{path}', { id: r[1], path: r[2] })],
  [/^说明 (.+?)：图片不存在：(.+)$/, (r) => t('说明 {id}：图片不存在：{path}', { id: r[1], path: r[2] })],
  // S02 / S03 / S19 接口
  [/^必须写 apis 列表，或明确写 apis: none$/, () => t('必须写 apis 列表，或明确写 apis: none')],
  [/^apis 里有条目既没写 ref 也没写 endpoint（或写 pending: 用途）$/, () => t('apis 里有条目既没写 ref 也没写 endpoint（或写 pending: 用途）')],
  [/^接口文档里没有第 (.+) 条$/, (r) => t('接口文档里没有第 {ref} 条', { ref: r[1] })],
  [/^ref (.+?) 对应的接口是 (.+?)，与 endpoint (.+) 不一致$/, (r) => t('ref {ref} 对应的接口是 {actual}，与 endpoint {endpoint} 不一致', { ref: r[1], actual: r[2], endpoint: r[3] })],
  [/^没有写 ref 或 endpoint$/, () => t('没有写 ref 或 endpoint')],
  [/^接口文档里找不到 (.+)$/, (r) => t('接口文档里找不到 {api}', { api: r[1] })],
  [/^([^：]+?) 在文档里出现 (\d+) 处（第 (.*) 条），请用 ref 指定$/, (r) => t('{api} 在文档里出现 {n} 处（第 {refs} 条），请用 ref 指定', { api: r[1], n: r[2], refs: list(r[3]) })],
  [/^(.+?)：请求方式 (.+?)（文档(?:第 (.+?) 条|无编号)）$/, (r) => {
    const method = r[2] === '文档未给出' ? t('文档未给出|请求方式') : r[2];
    return r[3] ? t('{api}：请求方式 {method}（文档第 {ref} 条）', { api: r[1], method, ref: r[3] }) : t('{api}：请求方式 {method}（文档无编号）', { api: r[1], method });
  }],
  [/^(.+?) 已有 ref \/ endpoint，pending 可以删掉$/, (r) => t('{api} 已有 ref / endpoint，pending 可以删掉', { api: r[1] })],
  [/^接口待文档：([\s\S]*)（([^（）]*)）$/, (r) => t('接口待文档：{use}（{when}）', { use: r[1], when: unwritten(r[2]) })],
  [/^没有配置 module\.sources\.api_doc，接口待文档$/, () => t('没有配置 module.sources.api_doc，接口待文档')],
  [/^接口文档不存在：(.+)$/, (r) => t('接口文档不存在：{path}', { path: docPath(r[1]) })],
  // S04 分支
  [/^(.+?) 的 (\S+) 文档列出 (.+?)，手填 values 里没有：确认后补连线或写进 ignore$/, (r) => t('{api} 的 {field} 文档列出 {values}，手填 values 里没有：确认后补连线或写进 ignore', { api: apiName(r[1]), field: r[2], values: list(r[3]) })],
  [/^(.+?) 的 (\S+) 手填的 (.+?) 文档里没有$/, (r) => t('{api} 的 {field} 手填的 {values} 文档里没有', { api: apiName(r[1]), field: r[2], values: list(r[3]) })],
  [/^(.+?) 的 (\S+) 是分支字段，文档没到，请在 branches 写 values，或等文档$/, (r) => t('{api} 的 {field} 是分支字段，文档没到，请在 branches 写 values，或等文档', { api: apiName(r[1]), field: r[2] })],
  [/^(.+?) 的 branches 声明了 (\S+)，但文档返回表里没有这个字段（也没写 values）$/, (r) => t('{api} 的 branches 声明了 {field}，但文档返回表里没有这个字段（也没写 values）', { api: apiName(r[1]), field: r[2] })],
  [/^(.+?) 的 (\S+) 被声明为分支字段，但文档未给出返回字段表，也没写 values$/, (r) => t('{api} 的 {field} 被声明为分支字段，但文档未给出返回字段表，也没写 values', { api: apiName(r[1]), field: r[2] })],
  [/^(.+?) 的 (\S+) 被声明为分支字段，但文档未列出取值，请在 branches 里写 \{ field: .*, values: \[\.\.\.\] \}$/, (r) => t('{api} 的 {field} 被声明为分支字段，但文档未列出取值，请在 branches 里写 { field: {field}, values: [...] }', { api: apiName(r[1]), field: r[2] })],
  [/^(.+?) 的 (\S+) 像是决定跳转（取值 (.+)），如果是，在 branches 里声明$/, (r) => t('{api} 的 {field} 像是决定跳转（取值 {values}），如果是，在 branches 里声明', { api: apiName(r[1]), field: r[2], values: list(r[3]) })],
  [/^(.+?) 的 (\S+) 可能为空（null），但没有 when: .* 为空 的连线，也没写进 ignore$/, (r) => t('{api} 的 {field} 可能为空（null），但没有 when: {when} 的连线，也没写进 ignore', { api: apiName(r[1]), field: r[2], when: whenFor(r[2], 'null') })],
  [/^(.+?) 的 (\S+) 可能为 (.+?)，但没有 when: .* 的连线，也没写进 ignore$/, (r) => t('{api} 的 {field} 可能为 {value}，但没有 when: {field}={value} 的连线，也没写进 ignore', { api: apiName(r[1]), field: r[2], value: r[3] })],
  // S13 原因
  [/^(.+?) 的 ignore (.*?) 没写原因（要带原因和出处）$/, (r) => t('{api} 的 ignore {value} 没写原因（要带原因和出处）', { api: apiName(r[1]), value: r[2] })],
  [/^links\[(\d+)\]（(.*?)）：deviation 没写原因$/, (r) => t('links[{i}]（{from}）：deviation 没写原因', { i: r[1], from: r[2] })],
  [/^module：tests_skip (.+) 没写原因$/, (r) => t('module：tests_skip {test} 没写原因', { test: r[1] })],
  [/^tests_skip (.+) 没写原因$/, (r) => t('tests_skip {test} 没写原因', { test: r[1] })],
  [/^说明 (.+?)：skip 没写原因$/, (r) => t('说明 {id}：skip 没写原因', { id: r[1] })],
  // S15 / S16
  [/^文档未给出 (.+?) 的返回字段表，不检查返回字段用途$/, (r) => t('文档未给出 {api} 的返回字段表，不检查返回字段用途', { api: apiName(r[1]) })],
  [/^(.+?) 返回 (.+?) 未说明用途（写进 uses，或确认不用就列进 unused）$/, (r) => t('{api} 返回 {fields} 未说明用途（写进 uses，或确认不用就列进 unused）', { api: apiName(r[1]), fields: list(r[2]) })],
  [/^文档未给出 (.+?) 的入参表（含必选 \/ 必填列），不检查必填入参$/, (r) => t('文档未给出 {api} 的入参表（含必选 / 必填列），不检查必填入参', { api: apiName(r[1]) })],
  [/^(.+?) 缺少必填入参 (.+?)，请在 params 里写清值从哪来$/, (r) => t('{api} 缺少必填入参 {params}，请在 params 里写清值从哪来', { api: apiName(r[1]), params: list(r[2]) })],
  // S05 / S06 / S14
  [/^on\.back 必填（返回时数据怎么处理）$/, () => t('on.back 必填（返回时数据怎么处理）')],
  [/^有「确定」类触发的连线，on\.confirm 必填$/, () => t('有「确定」类触发的连线，on.confirm 必填')],
  [/^本页有 push \/ present 出去的子页，on\.return_from_child 必填（keep\/refresh\/writeback）$/, () => t('本页有 push / present 出去的子页，on.return_from_child 必填（keep/refresh/writeback）')],
  [/^states\.(\w+) 用的是默认值$/, (r) => t('states.{key} 用的是默认值', { key: r[1] })],
  [/^有接口的( swiftui )?页面必须写 states\.(\w+)$/, (r) => (r[1] ? t('有接口的 swiftui 页面必须写 states.{key}', { key: r[2] }) : t('有接口的页面必须写 states.{key}', { key: r[2] }))],
  [/^输入「(.*)」带 judge_on_blur 会调接口，但本页没有接口$/, (r) => t('输入「{field}」带 judge_on_blur 会调接口，但本页没有接口', { field: r[1] })],
  // S07 提示文案（前面的 where 另译）
  [/^(.+?) 的 component「(.*)」不在枚举 (.+) 内$/, (r) => t('{where} 的 component「{value}」不在枚举 {list} 内', { where: where(r[1]), value: r[2], list: r[3] })],
  [/^(.+?) 的 text 不能为空（可写「按清单 T26 原文」）$/, (r) => t('{where} 的 text 不能为空（可写「{list}」）', { where: where(r[1]), list: FROM_LIST_T26 })],
  [/^(.+?) 的 text 是转述（「([\s\S]*)」）：写原文，或写「按清单 Txx 原文」\/「接口返回的 <字段> 原文」$/, (r) => t('{where} 的 text 是转述（「{text}」）：写原文，或写「{list}」/「{api}」', { where: where(r[1]), text: r[2], list: FROM_LIST, api: FROM_API })],
  // S08 测试清单
  [/^源文件不存在：(.+)$/, (r) => t('源文件不存在：{path}', { path: docPath(r[1]) })],
  [/^(\S+?)（(.*?)）没挂到任何页面的 tests，也不在 tests_skip 里：([\s\S]*)$/, (r) => t('{test}（{section}）没挂到任何页面的 tests，也不在 tests_skip 里：{text}', { test: r[1], section: r[2], text: r[3] })],
  [/^tests 里的 (.+?) 不在清单（已按 tests_sections 过滤）中$/, (r) => t('tests 里的 {test} 不在清单（已按 tests_sections 过滤）中', { test: r[1] })],
  // S09 / S10 / S11 / S12
  [/^flow (.+?)：state (.+?) 缺 (start|show_on)$/, (r) => t('flow {flow}：state {key} 缺 {field}', { flow: r[1], key: r[2], field: r[3] })],
  [/^flow (.+?)：interrupt (.+?) 缺 then\.action$/, (r) => t('flow {flow}：interrupt {id} 缺 then.action', { flow: r[1], id: r[2] })],
  [/^flow (.+?)：exit\.api (.+?) 在接口文档里找不到$/, (r) => t('flow {flow}：exit.api {api} 在接口文档里找不到', { flow: r[1], api: r[2] })],
  [/^links\[(\d+)\]：(\S+) popTo (\S+)，但 .* 的上游（沿 push\/present 从入口到不了）$/, (r) => t('links[{i}]：{from} popTo {to}，但 {to} 不在 {from} 的上游（沿 push/present 从入口到不了）', { i: r[1], from: r[2], to: r[3] })],
  [/^links\[(\d+)\]（(.*?)）：returns 缺 via$/, (r) => t('links[{i}]（{from}）：returns 缺 via', { i: r[1], from: r[2] })],
  [/^module\.repo 不存在，跳过 (.+) 的查找$/, (r) => t('module.repo 不存在，跳过 {name} 的查找', { name: r[1] })],
  [/^entries：查找 (.+) 超时（5s），未能确认$/, (r) => t('entries：查找 {name} 超时（5s），未能确认', { name: r[1] })],
  [/^entries：在 module\.repo 下找不到 (.+)\.swift \/ \.m$/, (r) => t('entries：在 module.repo 下找不到 {name}.swift / .m', { name: r[1] })],
  [/^(\S+) 未决：([\s\S]*)$/, (r) => t('{page} 未决：{question}', { page: r[1], question: openQuestion(r[2]) })],
  // S17 已有页面
  [/^existing 必须是 \{ file, class, change \}$/, () => t('existing 必须是 { file, class, change }')],
  [/^existing\.file 必填（从工程文件树选）$/, () => t('existing.file 必填（从工程文件树选）')],
  [/^existing\.class 必填$/, () => t('existing.class 必填')],
  [/^existing\.change 必须是 (.+)（只跳转 \/ 要改）$/, (r) => t('existing.change 必须是 {list}（只跳转 / 要改）', { list: r[1].replace(/ 或 /g, ` ${t('或')} `) })],
  [/^要改的已有页面要写清改什么（note）$/, () => t('要改的已有页面要写清改什么（note）')],
  [/^existing\.file (.+) 在 module\.repo 里不存在$/, (r) => t('existing.file {file} 在 module.repo 里不存在', { file: r[1] })],
  [/^(.+?) 里找不到 (@interface|class \/ struct) (.+)$/, (r) => t('{file} 里找不到 {type} {name}', { file: r[1], type: r[2], name: r[3] })],
  [/^从已有页面跳到新页面（(.+)）要改它的代码，改为「要改」或删掉连线$/, (r) => t('从已有页面跳到新页面（{pages}）要改它的代码，改为「要改」或删掉连线', { pages: list(r[1]) })],
  // S18 展示页
  [/^variant_of 必须是主页面的 id$/, () => t('variant_of 必须是主页面的 id')],
  [/^不能是自己的另一种展示$/, () => t('不能是自己的另一种展示')],
  [/^variant_of 指向的页面「(.*)」不存在$/, (r) => t('variant_of 指向的页面「{page}」不存在', { page: r[1] })],
  [/^「(.*)」本身也是展示页，不能多层；请直接指向主页面「(.*)」$/, (r) => t('「{page}」本身也是展示页，不能多层；请直接指向主页面「{main}」', { page: r[1], main: r[2] })],
  [/^展示页必须写 when（什么情况下显示成这样）$/, () => t('展示页必须写 when（什么情况下显示成这样）')],
  [/^展示页的 (.+?) 以主页面为准，这里写了不生效$/, (r) => t('展示页的 {key} 以主页面为准，这里写了不生效', { key: r[1] })],
  // S20 接口文档换版
  [/^接口文档换版：(\S+) 已从新版消失（(影响：[\s\S]*)）$/, (r) => t('接口文档换版：{api} 已从新版消失（{affected}）', { api: r[1], affected: affected(r[2]) })],
  [/^接口文档换版：(\S+) 改了路径 \S+ → (\S+)（(影响：[\s\S]*)）$/, (r) => t('接口文档换版：{api} 改了路径 {api} → {next}（{affected}）', { api: r[1], next: r[2], affected: affected(r[3]) })],
  [/^接口文档换版：(\S+) 新增必填入参 (.+?)（(影响：[\s\S]*)；code 门 S16 会要求写进 params）$/, (r) => t('接口文档换版：{api} 新增必填入参 {params}（{affected}；code 门 S16 会要求写进 params）', { api: r[1], params: list(r[2]), affected: affected(r[3]) })],
  [/^接口文档换版：(\S+) (\S+) 取值 (.+?)（(影响：[\s\S]*)；S04 已按新版重新核对）$/, (r) => t('接口文档换版：{api} {field} 取值 {change}（{affected}；S04 已按新版重新核对）', { api: r[1], field: r[2], change: list(r[3]), affected: affected(r[4]) })],
  [/^接口文档换版：(\S+) 返回字段 (.+?)（(影响：[\s\S]*)）$/, (r) => t('接口文档换版：{api} 返回字段 {change}（{affected}）', { api: r[1], change: list(r[2]), affected: affected(r[3]) })],
  [/^接口文档已换版（(.*) → (.*)）：确认改完后运行 check --accept-api-doc 记下这一版$/, (r) => t('接口文档已换版（{from} → {to}）：确认改完后运行 check --accept-api-doc 记下这一版', { from: r[1], to: r[2] === '当前文档' ? t('当前文档') : r[2] })],
  // S21 / S22 说明条目、展示与计算
  [/^说明 (.+?)：skip\.kind 只能是 (.+)（本期不做 \/ 只是背景）$/, (r) => t('说明 {id}：skip.kind 只能是 {list}（本期不做 / 只是背景）', { id: r[1], list: r[2] })],
  [/^说明 (.+?)：scope 只能是 module$/, (r) => t('说明 {id}：scope 只能是 module', { id: r[1] })],
  [/^说明 (.+?)：screens 里的「(.*)」不是已有页面$/, (r) => t('说明 {id}：screens 里的「{page}」不是已有页面', { id: r[1], page: r[2] })],
  [/^说明 (.+?) 提到 (\S+)，自动关联到 (.+)$/, (r) => t('说明 {id} 提到 {code}，自动关联到 {page}', { id: r[1], code: r[2], page: r[3] })],
  [/^说明 (.+?) 提到 (.+?)，需求包里没有 code=(.+) 的页面：多半是包外的已有页面，加一页 existing（change: modify），或把这条标「本期不做」$/, (r) => t('说明 {id} 提到 {codes}，需求包里没有 code={code} 的页面：多半是包外的已有页面，加一页 existing（change: modify），或把这条标「本期不做」', { id: r[1], codes: list(r[2]), code: r[3] })],
  [/^说明 (.+?) 的文字是识别出来的，还没确认（在画布里核对后改一下即可）$/, (r) => t('说明 {id} 的文字是识别出来的，还没确认（在画布里核对后改一下即可）', { id: r[1] })],
  [/^说明 (.+?) 没挂到任何页面：挂到页面 \/ 模块，或标「本期不做」「只是背景」并写原因（([\s\S]*)）$/, (r) => t('说明 {id} 没挂到任何页面：挂到页面 / 模块，或标「本期不做」「只是背景」并写原因（{text}）', { id: r[1], text: r[2] })],
  [/^说明 (.+?) 还没落到需求包字段（连线 \/ 提示 \/ 输入 \/ 状态 \/ 流程 \/ 展示 display \/ 计算 calc），没法结构化就写 manual（([\s\S]*)）$/, (r) => t('说明 {id} 还没落到需求包字段（连线 / 提示 / 输入 / 状态 / 流程 / 展示 display / 计算 calc），没法结构化就写 manual（{text}）', { id: r[1], text: r[2] })],
  [/^说明 (.+?)：lands 要写 \{ screen: 已有页面, field: states 或 on \}$/, (r) => t('说明 {id}：lands 要写 { screen: 已有页面, field: states 或 on }', { id: r[1] })],
  [/^(.+?)：note「(.*)」不是 module\.notes 里的条目$/, (r) => t('{where}：note「{id}」不是 module.notes 里的条目', { where: r[1], id: r[2] })],
  [/^(display|calc) 必须是列表$/, (r) => t('{key} 必须是列表', { key: r[1] })],
  [/^(display\[\d+\]|calc\[\d+\](?:（.*?）)?) 必须是映射$/, (r) => t('{tag} 必须是映射', { tag: tag(r[1]) })],
  [/^(display\[\d+\]) 的 kind「(.*)」不在枚举 (.+) 内$/, (r) => t('{tag} 的 kind「{value}」不在枚举 {list} 内', { tag: r[1], value: r[2], list: r[3] })],
  [/^(display\[\d+\]) 缺 target（展示的是什么）$/, (r) => t('{tag} 缺 target（展示的是什么）', { tag: r[1] })],
  [/^(display\[\d+\]) 是 default，必须写 value（默认文案）$/, (r) => t('{tag} 是 default，必须写 value（默认文案）', { tag: r[1] })],
  [/^(calc\[\d+\](?:（.*?）)?) 缺 name$/, (r) => t('{tag} 缺 name', { tag: tag(r[1]) })],
  [/^(calc\[\d+\](?:（.*?）)?) 缺 inputs（写清输入）$/, (r) => t('{tag} 缺 inputs（写清输入）', { tag: tag(r[1]) })],
  [/^(calc\[\d+\](?:（.*?）)?) 缺 output（写清输出）$/, (r) => t('{tag} 缺 output（写清输出）', { tag: tag(r[1]) })],
  [/^(calc\[\d+\](?:（.*?）)?) 的 examples 至少 2 个「给定 → 期望」（现在 (\d+) 个）$/, (r) => t('{tag} 的 examples 至少 2 个「给定 → 期望」（现在 {n} 个）', { tag: tag(r[1]), n: r[2] })],
  [/^(calc\[\d+\](?:（.*?）)?) 的 (examples\[\d+\]) 要有 given 和 expect$/, (r) => t('{tag} 的 {item} 要有 given 和 expect', { tag: tag(r[1]), item: r[2] })],
  // 接口查找失败：「<接口>：<原因>」
  [/^(.+?)：((?:接口文档里|ref |没有写 ref|.+ 在文档里出现 \d+ 处)[\s\S]*)$/, (r) => t('{a}：{b}', { a: r[1], b: rawEnglish(r[2]) })],
];

/** calc 规则的标签「calc[0]（名称）」 */
const tag = (s: string) => s.replace(/（(.*)）$/, (_, name: string) => t('（{name}）', { name }));
/** S07 消息里的出处 */
function where(s: string): string {
  let r: RegExpExecArray | null;
  if ((r = /^links\[(\d+)\]（(.*)）$/.exec(s))) return t('第 {n} 条连线（{from}）', { n: n1(r[1]), from: r[2] });
  if ((r = /^flow (.+?) interrupt (.+)$/.exec(s))) return t('流程 {flow} 的中断 {id}', { flow: r[1], id: r[2] });
  return s;
}

function rawEnglish(body: string): string {
  for (const [re, fn] of RAW) {
    const r = re.exec(body);
    if (r) return fn(r);
  }
  return body;
}

/** spec-core 原话：中文界面一字不改，英文界面按上面的对照翻译（认不出的原样显示）。 */
const original = (body: string) => (locale.value === 'en' ? rawEnglish(body) : body);

/** 检查结果给用户看的话：按规则编号 + 消息模式改写；没覆盖到的显示检查器原话（去掉页面前缀）。 */
export function plainMessage(f: PlainFinding): string {
  const body = bareMessage(f);
  return rewrite(f.id, body) ?? original(body);
}

/** 完整原话（含「留到 X 门」和页面前缀）的英文 */
function fullEnglish(f: PlainFinding): string {
  const gate = /^(接口待文档，)?留到 (\w+) 门：/.exec(f.message);
  const afterGate = gate ? f.message.slice(gate[0].length) : f.message;
  const lead = !gate ? '' : gate[1] ? t('接口待文档，留到 {gate} 门：', { gate: gate[2] }) : t('留到 {gate} 门：', { gate: gate[2] });
  const page = f.screen && afterGate.startsWith(`${f.screen}：`) ? `${f.screen}${t('：')}` : '';
  return `${lead}${page}${rawEnglish(bareMessage(f))}`;
}

/** 悬停提示：规则编号 + 检查器的原话。 */
export function findingTitle(f: PlainFinding): string {
  return t('规则 {id}｜{message}', { id: f.id, message: locale.value === 'en' ? fullEnglish(f) : f.message });
}
