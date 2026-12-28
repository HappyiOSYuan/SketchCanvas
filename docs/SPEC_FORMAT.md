# 需求包格式 v1（spec.yaml）

适用：给 iOS 工程新建模块用的需求包。示例均为虚构的「便签」模块（仓库里的 `examples/demo/`）。

## 原则
1. **只录 AI 推不出来的业务决定**。能推导的不录：类名（`GF` + 前缀 + 页面 id，前缀按你工程的习惯）、VIPER 骨架、请求方式（文档写了）、组件尺寸、工程自己的开发规则。
2. 一个模块一个包，放 `<repo>/ModuleDocs/Specs/<模块>/`：
   ```
   spec.yaml          # 唯一真相源（画布读写它）
   drafts/<页面id>.png
   report.md          # 就绪检查输出（自动生成，别手改）
   api_doc.lock.json  # 接口文档基线（自动生成，别手改）
   plan/tests.json    # 测试用例（执行计划时自动生成，别手改；另有 plan/tests.md 给人读）
   ```
3. 引用不抄写：接口引用文档条目号，测试引用 T 编号，规则引用工程的开发规范。
4. 写不出来的就写进 `open`（未决问题），不要编；检查会算出它卡住哪些页面。

## 结构

```yaml
version: 1

module:
  name: 便签                         # 中文模块名
  repo: ~/path/to/your/ios-repo
  dir: Modules/便签                  # 新页面默认生成到这里（页面可用 screen.dir 另选）
  prefix: Memo                       # 类名 = GF + prefix + 页面 id
  legacy: ~/path/to/old/impl         # 可选：旧实现参考
  services: [noteSave]               # 需注册的服务，可选
  overviews: [drafts/overview/20261217-101500.png]   # 可选：总览图（贴进来的原始拼图），只作参考，页面和连线以 spec 为准
  sources:
    api_doc: api.md                 # 接口文档（相对包目录 / repo，或绝对路径）；可选：没给时页面接口写 pending，见下
    tests: ModuleDocs/TestChecklists/便签测试清单.md
    tests_sections: [便签 / 列表, 便签 / 编辑]   # 只核对标题含这些文字的小节；省略 = 全部（清单常覆盖多个模块）
  entries:                           # 从现有代码进入本模块
    - from: HomeRouter               # 现有类名
      trigger: 首页 › 便签 菜单
      to: NoteList
      action: push
  tests_skip:                        # 本模块明确不做的测试条目
    - { id: T08, reason: 分享功能本期不做 }
  notes:                             # 说明条目：需求文档里的说明（多为截图）转成的文字；每条要有归属、要落到字段
    - id: "3.1"                      # 文档里的编号；没有编号时画布给 N1、N2…；模块内唯一
      text: |                        # 原文（画布用文字识别得来，可改）
        3.1 字数统计：去掉空白后数字符，超过 500 字时提示
      image: drafts/notes/20261217-101500-2.png   # 可选：出自哪张图
      ocr: true                      # 可选：识别文字还没人改过 / 确认过；画布里一改就去掉
      screens: [NoteEdit]            # 归属页面（可多个）；scope: module = 整个模块都适用
    - id: "3.2"
      text: 3.2 G7 列表里没有便签时，标题显示「无标题」
      # 没写 screens：正文提到的 G7 等于某页的 code，自动关联到那页；对不上任何页面的编号 → warn
      lands: [{ screen: NoteList, field: states }]   # states / on 是映射没法打标记，用 lands 声明落到它们
    - id: "3.3"
      text: 3.3 便签行的间距、字号按图
      manual: 纯视觉，按图验收          # 没法结构化：进人工检查（停点 2 验收清单）
    - id: "3.4"
      text: 3.4 便签分享入口
      skip: { kind: out_of_scope, reason: 本期不做 }   # 或 kind: background（只是背景）；写了 skip 就不要求归属和落字段

run:
  stop_at: [direction_gate, final]   # 一句话执行时只在这两处停

screens:
  - id: NoteList                     # → GFMemoNoteList
    title: 便签                      # 导航标题
    code: G7                         # 可选：文档里的页面编号；模块内唯一；说明条目里出现这个编号就自动关联到本页
    kind: swiftui                    # swiftui | form | jlybase
    draft: drafts/NoteList.png       # 没有图写 draft: none 并在 note 说明
    attachments: [drafts/notes/20261217-101500-1.png]   # 可选：附图 = 这页的需求说明截图（drafts/ 下），执行时和草稿一起看，图里文字按需求理解
    dir: Modules/便签/List           # 可选：本页代码目录（相对 repo），缺省 = module.dir；画布里从工程文件夹树选，不手打
    design: direct                   # direct（照草稿做）| directions（先出方向，走方向门）
    prompts:
      do:   [最近更新的排在最上面]
      dont: [不加草稿没有的说明文字]
    apis:
      - ref: 1                       # 接口文档条目号
        endpoint: /note/list.do      # 用于核对；方式由文档决定
        when: 首次进入；每次从下级页返回
        params: { pageNo: 当前页码 }
        uses:                        # 返回字段 → 界面（只写要用的）
          list[].title: 行标题
          status: status=0 时整行置灰
        branches: [status]           # 可选：用户确认「这个字段决定跳转」才写；文档列了取值就用文档的
        # 文档没列取值时写成：branches: [{ field: status, values: ["0", "1"] }]
        # 没有 branches = 本页跳转不看接口返回值（多数页面如此），不做分支覆盖检查
        ignore:
          - { value: "2", reason: 已归档的便签不进详情，只在回收站里看 }
        unused: [pageSize]           # 确认不用的返回字段
    # 没有接口的页面写 apis: none
    # 文档还没给的接口写成待定：- { pending: 提交（文档还没给）, when: 点确定 }，见「接口待文档」
    inputs:
      - field: 标题
        rules: [single_select]
    messages:
      - when: status=2 且保存失败
        component: top_failed        # top_warning | top_failed | top_success | inline_red | alert | toast | empty_state
        text: "便签已被删除，无法保存。\n请返回列表刷新。"
    states:
      loading: skeleton              # skeleton | hud | none
      empty: 空态插图 + 「还没有便签」
      error: 顶部失败条显示接口 message
    tests: [T05, T06, T07]
    tests_skip:
      - { id: T26, reason: 列表页不做右上「搜索」 }
    on:                              # 状态表：这一页遇到这些动作时数据怎么处理
      back:    "revoke: 调 /note/discard.do(id) 后返回"
      swipe:   same_as_back
      close:   n/a
      confirm: n/a
      return_from_child: keep        # 子页返回本页时：keep | refresh | writeback
    open:
      - { q: 列表的 pageSize 默认取多少, blocks: [NoteList] }
    display:                         # 可选：展示规则（kind: sort | default | format）
      - { kind: sort, target: 便签列表, rule: 按更新时间倒序, note: "3.2", examples: [{ given: { 更新时间: [10:00, 12:00] }, expect: { 顺序: [12:00, 10:00] } }] }
      - { kind: default, target: 标题, value: 无标题, rule: 标题为空时显示, note: "3.2" }
    calc:                            # 可选：计算规则；写清 inputs / output，examples 至少 2 个「给定 → 期望」
      - name: 字数统计
        inputs: { 正文: 便签正文 }
        output: 字数
        rule: 去掉空白后数字符
        examples:
          - { given: { 正文: "ab c" }, expect: { 字数: 3 } }
          - { given: { 正文: "" }, expect: { 字数: 0 } }
        note: "3.1"                  # 「落到」标记：写在被落到的条目上，指向 notes 的 id
    note: 自由备注

  # 工程里已有、和别处共用的页面：不新建，类名取 existing.class
  - id: PickingSheet                 # 画布里的名字，仍要唯一、用于连线；不拿它生成类名
    existing:
      file: Modules/便签/GFMemoTagSheetVC.swift   # .swift / .h / .m，相对 module.repo；画布从工程文件树选，不手打
      class: GFMemoTagSheetVC                     # 从文件读出的类名（文件里有多个类时由用户选）
      change: none                                # none = 只跳转，不改它的代码 | modify = 要改
    note: …                          # change: modify 时必填：要改什么
    draft: drafts/PickingSheet.png   # 可选：参考截图

  # 某页的另一种展示：同一个类、同一个文件，只是按条件显示成另一个样子
  - id: ScanResultNotAvailable       # 画布里的名字，唯一、用于连线；不当类名
    variant_of: ScanResult           # 主页面（必须是普通页或 existing 页，不能是另一个展示页）
    when: 扫码接口返回 code=notAvailable   # 什么情况下显示成这样（必填）
    draft: drafts/Page9.png          # 这种展示的图（必填，规则同普通页，可 none + note）
    note: 可选，和主页面的差异补充

links:
  - from: NoteList
    trigger: 点击行                  # 按钮名 / 行点击 / 失焦 / 导航栏确定 / 自动
    when: status=0                   # 省略 = 无条件
    action: push                     # push | present | pop | popTo | dismiss | stay | replace_root
    present_style: full_screen       # 仅 present：full_screen | page_sheet | form_sheet | over_full_screen
    to: NoteDetail                   # stay 时省略
    pass: { id: 行的便签 id }
    returns: { via: onEdited, data: 最新标题 }   # 回传给起点页
    message: { component: inline_red, text: 显示 status 对应的红字 }   # stay 时常用
    deviation: 可选：偏离接口文档 / 清单的说明（必须带原因和出处）

flows:
  - id: edit
    name: 编辑草稿
    screens: [NoteDetail, NoteEdit]
    state:
      - key: countdown
        start: NoteEdit 第一次保存失败；之后再保存不重置
        show_on: flow 内除 NoteDetail 外所有页面的导航子标题
        rule: 剩余 ≤ 60 秒才显示「还剩 X 秒」，最后 10 秒变红
    interrupts:
      - id: timeout
        when: 倒计时归零
        message: { component: top_failed, text: "编辑已超时，未保存的内容已清空。" }
        then: { action: popTo, to: NoteDetail, after: 提示消失后, clear: [标题, 内容], keep: [便签 id] }
    exit:
      - { trigger: NoteEdit 返回或 X, api: /note/discard.do }

decisions:                           # 偏离文档 / 清单、口径变更的决定日志（完成后写进工程的项目记忆）
  - { about: countdown, text: 只在第一次保存失败时起算，不按每次保存重置, source: 产品确认 }
```

### 工程里已有的页面（`existing`）
- 有 `existing` 的页面：`kind`、`dir`、`design`、`title` 不要求也不生成；类名 = `existing.class`；不进骨架命令；`apis` 不要求；不检查 `on` / `states` / `messages`；页面 id 不当类名，不报「还是 PageN」。
- `change: none`：只跳转，执行时一行都不改；`change: modify`：共用页面，`note` 写清要改什么，执行时停点 1 列出要改的文件和改动点，用户确认后才改。
- 任务计划：骨架命令只列新建页面；另有「工程里已有的页面」一节（id → 类（文件）｜只跳转 / 要改：…）；`plan/screens/<id>.md` 对 none 只写一段说明，对 modify 写改动说明并标「共用页面：停点 1 前不改代码」。

### 某页的另一种展示（`variant_of`）
- 展示页只允许写：`id`、`variant_of`、`when`、`draft`、`attachments`、`note`、`prompts`、`messages`、`display`。`kind` / `dir` / `design` / `title` / `apis` / `states` / `on` / `inputs` / `tests` / `existing` 不写也不检查，全部以主页面为准；类名 = 主页面类名；不进骨架命令，不单独出 `plan/screens/<id>.md`；id 不报「还是 PageN」。
- 连线可以 `to: <展示页 id>`（含义：跳到主页面，并以这种展示出现），也可以从展示页连出（含义：主页面在这种展示下的出线；主页面的 S04 覆盖、S05 要求都把这些出线算进去）。
- 任务计划：plan.md 有「多种展示」一节；主页面（或 existing 页）的 screens 文件下有「多种展示」小节：每种一行「<id>：<when>，图 <draft>」，并列出进入这种展示的连线；连线表里指向展示页的连线写成「→ 主页面（以「when」展示）」。生成代码时要求在主页面里按 when 分支显示。
- 画布上每种展示仍是独立卡片，用虚线框圈在一起。

### 说明条目（`notes`）
说明图（需求文档截图）里的**文字**要进需求包，不能只当附图：不然图里的规则没人读、挂不上页面就整条漏掉。
- 来源：导入拆分时，说明图用文字识别出文字，按编号（3.1、3.2…）切成条目，存进 `module.notes`，原图保留（`image`）；文字带 `ocr: true`，画布里核对 / 修改后保存即去掉。没有编号的画布给 N1、N2…。
- 归属（S21，design 门）：每条必须挂到页面（`screens`）或模块（`scope: module`），或标 `skip: { kind: out_of_scope | background, reason }`（本期不做 / 只是背景，必须写原因，S13）。没挂 → error。
- 编号自动关联：条目正文里出现页面编号（`[A-Z]{1,3}\d{1,3}`，不含 `T\d+` 测试编号），等于某页的 `code` → 自动关联到那页（info）；对不上任何页面 `code` → warn（多半是包外的已有页面：加一页 `existing`（`change: modify`），或标「本期不做」）。页面 `code` 在模块内唯一（S01）。
- 落字段（S22，code 门）：每条没 skip 的条目必须落到结构化字段，否则 error：在被落到的条目上写 `note: "<条目 id>"`（字符串或列表）——`links[]`、`messages[]`、`inputs[]`、`display[]`、`calc[]`、`flows[].state[]`、`flows[].interrupts[]` 都可以；`states` / `on` 是映射，用条目自己的 `lands: [{ screen, field: states | on }]`；没法结构化的写 `manual`（进人工检查）。`note` 指向不存在的条目 → error。
- 新增两类字段：`display`（排序 / 默认文案 / 颜色格式；`kind` 取 sort / default / format，`target` 必填，`default` 必须有 `value`，`examples` 可选）、`calc`（计算规则：`name`、`inputs`、`output` 必填，`examples` 至少 2 个 `given → expect`）。展示页（`variant_of`）可以写 `display`，不能写 `calc`。
- 落字段由执行流程起草：AI 按原文推断，标「推断」，停点 1 当选择题问用户；用户确认的才写进 spec（推断不直接进包）。
- 任务计划：`plan/screens/<id>.md` 的「需求说明（来自说明图）」逐条写全文、图片路径、识别未确认标记和落到哪里；有 `display` / `calc` 各写一节；`plan.md` 的「说明条目」列未挂、未落字段、跳过、编号对不上的。测试用例：`calc` 的每个 example 生成一条 `rule` 用例，`display` 的默认文案 / examples 生成 `display` 用例，来源写 `notes.<id>`；没法生成用例的进人工检查。

### 枚举
- `screen.kind`：swiftui（SwiftUI 宿主页，新建默认）、form（GFForm）、jlybase（JLYBaseViewController）
- `link.action`：push、present、pop、popTo、dismiss、stay、replace_root
- `message.component`：top_warning（showMessageWarning）、top_failed（JLYTopBanner failed）、top_success、inline_red、alert、toast、empty_state
- `on.*`：keep、clear、writeback、revoke、refresh、same_as_back、n/a；写成 `值: 说明` 也可以（冒号前是枚举）
- `inputs.rules`：integer、decimal、right_align、judge_on_blur、skip_same_value、single_select、multi_select，或自由文本

## 就绪检查（spec-core check）

| 编号 | 级别 | 检查 |
|---|---|---|
| S01 | error | 结构与必填项；id 唯一；`link.to`、`flows.screens`、`popTo` 目标、`entries.to` 都指向存在的页面；页面 id 不能还是 `PageN`（会成为类名）；module.dir 在 repo 里已有 `.swift` 代码时报 warn（新页面会建进已有模块）；`attachments` / `overviews` 的文件不存在、或路径不在 `drafts/` 下报 warn |
| S02 | error | 每个页面有 `apis` 或明确写 `apis: none` |
| S03 | error | 每个 `ref` / `endpoint` 能在接口文档里找到，两者对得上；请求方式从文档读出（JSON / 表单），写进报告。文档没配 / 不存在不在这里报（见 S19） |
| S04 | error | **跳转分支覆盖（只对 `branches` 里用户确认的字段）**：它的每个取值（文档列出的，含 null；或 `values` 手填的）在这一页都要有 `when: 字段=值` 的连线，或写进 `ignore` 并给原因。声明了字段但文档没列取值、也没写 `values` → error。程序自动识别出的「疑似跳转字段」（说明里含页面 / 跳转且列了 ≥2 个码）只出 info 提示，不报 error（按返回值跳转只是少数模块的情况）。文档没到时（待文档接口 / 没配文档）可用 `values` 手填取值照常检查；文档到了后，手填与文档不一致报 warn |
| S05 | error | 状态表：每页 `on.back` 必填；有 `confirm` 触发的连线时 `on.confirm` 必填；有子页（本页 push 出去的连线）时 `return_from_child` 必填 |
| S06 | error | 有接口的页面必须写 `states.loading` 和 `states.error`；其中 swiftui 页还要写 `states.empty`（form 页的空态可写「n/a: 说明」） |
| S07 | error | 每条 message 的 `component` 在枚举内、`text` 非空（可写「按清单 T26 原文」）；`text` 不能是转述（以「见 / 同 / 参见 / 参考 / 如上 / 同上」开头，或「见 X.messages」）：写原文，或「按清单 Txx 原文」/「接口返回的 <字段> 原文」 |
| S08 | error | 测试清单里每条 iOS 条目都挂到某个页面的 `tests`，或在页面 / 模块的 `tests_skip` 里给出原因 |
| S09 | error | flows：每个 state 有 `start` 和 `show_on`；每个 interrupt 有 `then.action`；`exit.api` 能在文档里找到 |
| S10 | warn | `popTo` 目标不在起点页的上游；`returns` 缺 `via` |
| S11 | warn | `entries.from` 的类在 repo 里找不到 |
| S12 | warn | 未决问题，列出它卡住的页面；`blocks: all` 升为 error |
| S13 | error | `deviation` 或 `ignore` 没写原因 |
| S14 | error | 带 `judge_on_blur` 之类会调接口的输入规则，所在页面必须有对应接口 |
| S15 | warn | 页面用到的接口，其返回字段里**没在本页 `uses` / `branches` / flows 里出现、也没列进 `unused`** 的，逐个列出（例：「/note/detail.do 返回 id、updateTime 未说明用途」）。`apis[].unused: [字段]` 表示确认不用 |
| S16 | error | 接口文档入参表里「必填 = 是」的参数，必须出现在该接口的 `params` 里（写清值从哪来） |
| S17 | error / warn | 工程里已有的页面（`existing`）：`file` / `class` / `change` 缺失、`change` 不是 none / modify → error；`change: modify` 但 `note` 为空 → error；repo 可读时 `file` 不存在 → error，文件里找不到类 → warn（.swift 找 `class` / `struct <class>`；.h / .m 找 `@interface <class> :`，分类和类扩展不算）；`change: none` 的已有页面有出线到新页面 → warn（从已有页面跳到新页面要改它的代码，改为「要改」或删掉连线）；入线（跳到它）正常 |
| S18 | error / warn | 展示页（`variant_of`）：指向的页面不存在 / 指向自己 / 指向的也是展示页（不允许多层）→ error；`when` 为空 → error；写了不允许的字段（kind、apis、on 等）→ warn「展示页的 X 以主页面为准，这里写了不生效」；展示页的 `draft` 按普通页规则检查（S01）。主页面是 existing 页也允许 |
| S19 | error（design 门降为 warn） | 接口待文档：页面里有 `pending` 接口、或页面有接口而 `module.sources.api_doc` 没配 / 文件不存在 → code / accept 门 error，design 门 warn「接口待文档，留到 code 门」；待文档接口的分支字段只写了字段名没写 `values` 也是 S19 |
| S20 | error / warn / info | 接口文档换版（内容 sha256 与 `api_doc.lock.json` 不同）：本包引用的接口消失或改路径 → error；新增必填入参、跳转字段取值增减、返回字段增减 → warn；另有一条 info。不受三道门影响，见「接口文档换版」 |
| S21 | error / warn / info | 说明条目归属：没挂到页面 / 模块、也没 `skip`，且正文编号也没关联上页面 → error；`screens` 里的页面不存在、`skip.kind` 不合法 → error；正文编号对不上任何页面 `code` → warn；`ocr: true`（识别文字未确认）→ warn；自动关联成功 → info。`skip` 没写原因走 S13 |
| S22 | error | 说明条目落字段：没 skip 的条目没有任何 `note` 标记 / `lands` / `manual` → error；`note` 指向不存在的条目、`calc` 缺 name / inputs / output 或 examples < 2、`display` 的 kind 不合法 / 缺 target / default 缺 value → error |

### 三道门
`--gate design|code|accept`，默认 accept（全部）。门之外的规则不报 error，降为 info「留到 <门>」。

| 门 | 用途 | 计 error 的规则 |
|---|---|---|
| design | 建模块文件 + 开始设计 | S01、S02、S03、S04、S13、S17、S18、S21（S12 `blocks: all` 照旧升为 error） |
| code | 开始写代码 | design 的全部 + S05、S06、S07、S09、S14、S16、S19（design 门报 warn）、S22 |
| accept | 最终验收前 | code 的全部 + S08 |

warn 级规则（S10、S11、S12、S15）各门都照常报 warn。`title` 缺省 = 模块名（不再报 S01）。S19 在 code 门之前是 warn（不是 info）。S20 不在任何门里，按自身级别报。

### 接口待文档（`pending`）
新模块开工时接口文档常常还没有。页面的 `apis` 里可以先写一条待定接口，`module.sources.api_doc` 也可以不写：

```yaml
apis:
  - pending: 保存便签（文档还没给）     # 一句用途
    when: 点确定
    branches: [{ field: page, values: [W39, AK39] }]   # 可选：文档没到时手填跳转字段的取值
```

- 判定：`pending` 是非空字符串，且没有 `ref` / `endpoint` → 待文档接口。`pending` 和 `ref` / `endpoint` 同时写 → 按正常接口处理，S03 报 warn「pending 可以删掉」。既没 `ref` / `endpoint` 也没 `pending` → S03 error。
- design 门：待文档接口、没配 `api_doc`、`api_doc` 文件不存在，都是 S19 **warn**（「接口待文档，留到 code 门」），不挡建文件和出设计。
- code / accept 门：仍有待文档接口，或接口文档没配 / 不存在 → S19 **error**。
- S15 / S16 跳过待文档接口（和文档缺席时的所有接口）。
- S04：待文档接口、或文档缺席时的接口，`branches` 里写了 `values` 就照常做覆盖检查（漏连线报 error）；只写字段名没写 `values` → S19（design 门 warn）。文档到了以后，手填的 `values` 仍优先用于覆盖检查，另外和文档列出的取值比对：文档有而手填没有、或手填有而文档没有 → S04 warn。
- 文档到了：把 `api_doc` 设为文档路径，把每条 `pending` 换成 `ref` / `endpoint`（补 `params` / `uses`），重跑 `--gate code` 到 0 error。

### 接口文档换版（`api_doc.lock.json`）
接口文档会改好几版。包目录下的 `api_doc.lock.json` 记录「已确认的那一版」：路径、内容 sha256、当时解析出的全部接口。由程序维护，别手改。

- 谁写：检查时发现文档读得到、但还没有锁 → 自动写（第一次见到文档 = 基线，不出对比）；`check --accept-api-doc`（或画布「更换接口文档」确认）→ 覆盖写，并重新检查。有锁且文档变了时**不**自动覆盖。
- 换版检测：只看内容 sha256 是否和锁不同（只是挪了文件、内容没变不算）。换版后对比新旧两版，只看**本包引用的接口**（页面 `apis` 里非 pending 的条目 + flows 的 `exit.api`），每条注明影响哪几页，规则号 S20：
  - 接口消失或改了路径 → error；
  - 新增必填入参 → warn（code 门由 S16 报 error）；
  - 跳转字段（`branches` 声明的 + 自动识别的）取值有增减 → warn（S04 已按新版重新核对）；
  - 返回字段有增减 → warn。
  另有一条 info「接口文档已换版（旧 → 新）」。S20 不受三道门影响，按自身级别报。
- `report.md` 顶部写当前接口文档的路径和 sha256 前 12 位；有换版未确认时再加一行「⚠ 接口文档已换版，未确认」。

### 测试用例（plan/tests.json）
执行计划（`plan-cli`，或需求包里的 `ai/tool.sh plan`）除了 `plan/plan.md`，还会生成两份测试用例，**从 spec 里机器能读的规则转出来**，不由编码者按自己的理解写（误读文档时测试也一起误读）：`plan/tests.json`（机读，给执行流程和测试代码用）、`plan/tests.md`（人读，按页面分组，末尾是「人工检查」）。

- 每条用例：`id`、页面、类型、给定（输入 / 返回值）、期望、`source`（spec 里的路径，如 `links[7]`、`screens[2].apis[0].params`）。
- 五类来源（只用用户写进 spec 的内容）：
  1. 跳转分支：声明了 `branches` 的接口，每个取值一条（给定「字段=值」→ 期望 action + to；stay 时期望 message 的组件和文案；`ignore` 的取值期望「不跳转」并带原因）。取值来源：手填 `values` 优先，否则接口文档。
  2. 必填入参（S16）：写了 `params` 的接口，期望请求参数含这些 key，并标出文档里必填的。
  3. 提示：`messages` / `link.message` 里带 `when` 的，给定条件 → 期望 component + text。
  4. 输入规则：`integer` / `decimal` 各给合法 / 非法样例（如 integer：`12`、`0` 通过；`1.5`、`-`、`abc` 不通过）；`skip_same_value`、`judge_on_blur` 各一例。
  5. 流程状态：`flows.state.rule` 里「≤ N 秒才显示」「最后 N 秒变红」两种句式，生成「剩余秒数 → 显示 / 变红」；其余句式列为人工检查。
- 反向用例：带 `when` 的提示，`when` 能解析出 ≥1 个「字段=值」条件时，每个条件再生成一条反向用例（类型「提示（反向）」）：把这一个条件换成反值（`0↔1`、`true↔false`、`null` → 非空，其它 → `非 <值>`），其余条件保持，期望 `notShown`（这条提示不应出现）。用来拦「success=0 仍提示成功」这类只有正向用例拦不住的错。`when` 是自由文本、解析不出条件时只有正向用例；标「待确认」的同样不生成。跳转分支本来就穷举取值，入参不加反向。
- 不生成：标「默认：」「待确认」「推断」「（猜测）」「TODO」的内容；程序自动识别、但没在 `branches` 声明的疑似跳转字段；默认值。这些在「人工检查」里列一条「待确认，未生成用例」。
- 返回行为（`on.back` / `on.confirm` / `on.return_from_child`）、`states`、视觉类输入规则（如 right_align、single_select）、flows 的 interrupts / exit 不生成用例，列在 tests.md 末尾「人工检查」。
- `id` = `<页面>_<类型>_<6 位哈希>`，哈希按用例的内容算（接口名、字段、取值、触发、动作、目标），**不用数组下标**：重跑不变；插一页或一条无关连线不会让其它用例的 id 变。
- 重新生成时和上一次的 `tests.json` 比，tests.md 开头列出「与上次相比」的新增 / 变化 / 删掉（接口文档换版或 spec 改动后用）。
- 工程还没有测试 target 时：`tests.json` 照样生成，执行流程用它做逻辑自检和验收对照，不生成测试代码。

### 漏网记录（escapes.yaml）
包目录下可选文件 `escapes.yaml`，由**执行流程**写（画布不读写，也不进 `spec.yaml`，以免和画布保存冲突）。每次验收、或验收后用户打回的**业务逻辑 bug**（视觉口味不算）追加一条：

```yaml
version: 1
escapes:
  - id: E01
    date: 2026-12-18
    screen: NoteEdit              # 可选
    what: success=0 仍提示「保存成功」   # 用户原话或一句话
    stage: verify                 # decide | record | transmit | implement | verify
    should_catch: test            # S01…S20 规则号 | test | review | none（机制管不到）
    why_missed: 只有正向用例
    fix: spec                     # spec | rule | code | none
```
- `stage`：断在哪一步（想清楚 / 记下来 / 传给编码者 / 写成代码 / 核对）。`should_catch`：本该拦住它的机制；判断不了写 `none` 并在 `why_missed` 说明。`fix`：改需求包 / 改检查规则或用例生成 / 只改代码 / 无需改。
- 汇总：`npm run escapes -- <包目录或 escapes.yaml>...`（可传多个包；需求包里有 `ai/` 时用 `sh ai/tool.sh escapes`，Windows 用 `ai\tool.cmd escapes`），输出总数、按 stage / should_catch / fix 的计数，以及 `should_catch` 指向某条规则但当时没拦住的条目。没有文件的包跳过并提示。坏条目（缺字段、枚举非法）列在「提示」里，不中断。
- 用途：决定规则的增删。一段时间里没有任何 `should_catch` 指向的规则可以考虑删；反复出现 `should_catch: none` 的类型，说明要加机制。

### 接口文档解析（通用）
各模块文档写法不统一（`### 13.` + `- 接口：`、`- /x.do`、`# 1、标题` + `- /x.do`、`接口链接：/x.do`……）。解析只依赖：文中出现的 `/a/b.do` 路径 = 一个接口；就近标题 = 名称（标题里的编号 = ref）；就近的请求方式、入参表（含「必选 / 必填」列）、返回字段表尽力读。读不到的项记为「文档未给出」：S03 不报 error（只核对接口存在），S15 / S16 对该接口不检查，报告里列一条 info。

输出：`report.md`（中文，按页面分组：错误 → 警告 → 文档推导出的事实，如每个接口的请求方式），以及 `--json` 机读结果；有 error 时退出码非 0。`--no-write` 只看结果，不写 `report.md` 和 `api_doc.lock.json`（与 `--accept-api-doc` 互斥）。
