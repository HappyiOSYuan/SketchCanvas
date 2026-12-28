# Sketch Canvas

![Sketch Canvas 图标动画](docs/images/splash-icon.gif)

给 iOS（Swift VIPER）工程**新建模块**用的「需求包」画布 + 执行流程。

在画布上贴草稿图、选接口、连页面跳转，生成一份结构化的**需求包**（`spec.yaml` + `drafts/`）；然后复制一句「开工指令」，粘贴到你 iOS 工程里的 AI 会话，AI 按需求包和执行流程（读包 → 检查 → 骨架 → 设计 → 逐页编码 → 验收）把模块做出来。需求包是唯一的真相源，画布只负责把它写对。

> **English summary.** Sketch Canvas is a macOS and Windows desktop app (Electron + Vue 3 + TypeScript + Vue Flow) for writing a requirements bundle (`spec.yaml` + draft screenshots) for a *new* iOS (Swift VIPER) module: paste draft images, pick APIs from your API doc, draw navigation links, and pass three readiness gates (design / code / accept). One click copies a kickoff prompt for your AI coding session. The `spec-core` package (Node 22, TypeScript) provides the bundle types, loader, readiness checker and plan generator, and also works as a CLI. Download the universal dmg (Apple Silicon + Intel) or the Windows 10/11 x64 installer from GitHub Releases (neither is signed: on macOS right-click, Open the first time; on Windows choose More info, Run anyway in SmartScreen).

![画布：三个页面与连线](docs/images/03-canvas.png)

## 下载安装

### macOS（13 及以上，Apple 芯片和 Intel 都可以）

1. 打开本仓库的 **Releases** 页面，下载 `Sketch-Canvas-<版本>-universal.dmg`（Apple 芯片和 Intel 通用）。
2. 双击打开 dmg，把 `Sketch Canvas` 拖到旁边的「应用程序」文件夹。
3. 应用只有临时签名、没有公证：**第一次请右键 → 打开**（直接双击会被系统拦下）。若提示「已损坏」，在终端执行一次 `xattr -cr "/Applications/Sketch Canvas.app"`。

### Windows（10 / 11，x64）

1. 打开 **Releases** 页面，下载 `Sketch-Canvas-<版本>-win-x64-setup.exe`。
2. 双击安装，只装给当前用户，不需要管理员权限，可以改安装目录。
3. 安装包没有代码签名：SmartScreen 提示「Windows 已保护你的电脑」时，点「更多信息」→「仍要运行」。

功能和界面与 macOS 版一致，下文快捷键里的 `⌘` 在 Windows 上是 `Ctrl`。文字识别和 PDF 渲染都在本机完成，不联网。

### 自动更新

装好之后应用会自动检查更新（启动约 30 秒后一次，之后每 6 小时一次），会访问 GitHub（`api.github.com`、`github.com`、`*.githubusercontent.com`），请求里不带任何个人信息。发现新版本后在后台下载并校验，点顶栏的「重启以更新」或下次退出时装上，macOS 上旧版移进废纸篓，Windows 上原地覆盖安装。不想联网检查可以在「设置…」（`⌘,`）里关掉「自动检查更新」。1.6.0 及更早的版本没有这个功能，需要手动下载一次。

## 使用流程

1. **新建 / 打开需求包**：新建时填 iOS 工程根目录、模块名、类名前缀；也可以打开任意含 `spec.yaml` 的文件夹（`examples/demo/` 是一个现成的示例）。

   ![开始页](docs/images/01-start.png)

2. **贴草稿图**：把草稿截图（或 PDF，每页按矢量高清渲染成图，最多 20 页；WPS / Excel 导出带网格线的也能切）粘贴或拖到画布，每张图成为一个页面；会自动识别导航标题（本机文字识别），填页面名和标题。

   ![粘贴草稿图](docs/images/02-paste-draft.png)

3. **选接口、连线**：每个页面选它调用的接口（接口文档里的条目），拖线表示页面跳转，填触发方式、跳转方式（push / present / popTo……）和返回行为。

   ![选接口](docs/images/04-api.png)
   ![连线](docs/images/05-link.png)

4. **过设计门**：顶部「设计门」显示还差什么，点开是一张待办清单，逐项补齐直到 0 错。

   ![待办](docs/images/06-todo.png)

5. **复制开工指令**：设计门通过后点「复制开工指令」，粘贴到 iOS 工程里的 AI 会话。

   ![开工指令](docs/images/07-kickoff.png)

6. **AI 执行**：复制开工指令时，应用会把执行流程（`ai/AI_FLOW.md`）、格式说明、执行计划（`plan/`）和检查工具写进需求包目录。用任何能读写工程文件的 AI 打开 iOS 工程，粘贴指令就能开始；不需要 Node，也不用克隆本仓库。需求包要放在 AI 读得到的地方（推荐工程的 `ModuleDocs/Specs/` 下）。

   想用自己的流程（例如固定的骨架脚本、多个 AI 分工）：克隆本仓库，把 `skill/SKILL.template.md` 复制为 `skill/SKILL.md`，把其中 `<尖括号>` 占位改成你工程的做法。只要这个文件存在，开工指令就改为引用它，不再写 `ai/`：

   ```bash
   git clone <本仓库地址> ~/Documents/SketchCanvas   # 或任意目录
   cd spec-core && npm i
   ```

   打包版的应用在找 `skill/SKILL.md` 时读环境变量 `SKETCH_CANVAS_HOME`（克隆目录）；没设置就用 `~/Documents/SketchCanvas`。从源码运行时就是仓库目录本身。

## 需求包格式与三道门

- 格式见 [`docs/SPEC_FORMAT.md`](docs/SPEC_FORMAT.md)。一个模块一个包：`spec.yaml`（唯一真相源）、`drafts/<页面id>.png`、`report.md`（检查输出，自动生成）。
- 三道门，逐步收紧：
  - **design**：页面、草稿、连线、接口、用户声明的跳转分支齐全，可以开始建骨架、出设计；
  - **code**：再加上返回行为、提示、状态、流程等，可以开始写代码；
  - **accept**：再加上测试清单条目都挂到页面，可以验收。
- 画布只保证 design 门；后两道门由执行流程在停点里向你提问补齐。

## 从源码运行 / 打包

需要 Node 22，另外：

- macOS：Xcode 命令行工具（构建文字识别用的小工具时需要 `swiftc`）。
- Windows：先执行一次 `npm run fetch:ocr` 下载识别模型；打包还需要带 C++ 生成工具的 Visual Studio（从里面复制 VC++ 运行库）。没有 Windows 机器时，用 GitHub Actions 的 `windows` 工作流打包。

```bash
cd app
npm i
npm run dev          # 开发运行
npm test             # 单元测试
npm run typecheck
npm run dist         # 打包到 app/dist/mac-universal/（通用二进制，临时签名）
npm run dist:share   # 打成可分发的 dmg、zip 和 latest-mac.yml（发版时三个都要传到 Release，自动更新靠后两个）
npm run dist:win     # 只能在 Windows 上运行：打成安装包和 latest.yml（发版时两个都要传到 Release，自动更新靠 latest.yml）
npm run shot         # 用 examples/demo 生成界面截图（SA_SHOT_DIR 指定输出目录）
```

spec-core 命令行（不依赖画布）：

```bash
cd spec-core
npm i
npx tsx src/cli.ts ../examples/demo/spec.yaml --gate design      # 就绪检查；有 error 退出码非 0
npx tsx src/cli.ts <spec.yaml> --gate accept --out report.md      # 写报告
npx tsx src/cli.ts <spec.yaml> --json                             # 机读结果
npx tsx src/plan-cli.ts <spec.yaml>                               # 生成 plan/plan.md 与每页任务
# 骨架脚本名默认 Tools/new_module_swift.sh，可用环境变量 SC_SKELETON_SCRIPT 改成你工程里的脚本
npm test
```

## 目录结构

```
app/         Electron 画布（Vue 3 + TypeScript + Vue Flow）
spec-core/   需求包的类型、读取、就绪检查、执行计划（TypeScript，Node 22；画布直接复用）
skill/       一句话执行的流程模板（SKILL.template.md，复制为 SKILL.md 后按自己的工程改）
examples/    示例需求包（demo：虚构的「便签」模块）
docs/        需求包格式说明与界面截图
```

## 技术栈

Electron + Vue 3 + TypeScript + Vue Flow（画布）；dagre（自动布局）；YAML 读写保留注释；草稿图导航标题的文字识别和 PDF 渲染，macOS 用系统的 Vision / PDFKit（随应用打包的 Swift 小工具），Windows 用 PP-OCR（onnxruntime）/ PDFium；测试用 vitest（app）和 node:test + tsx（spec-core）。

## 许可证

[GNU AGPL-3.0](LICENSE) © 2026 HappyiOSYuan

可以自由使用、修改、再分发；分发修改版，或把修改版作为网络服务提供给别人用时，必须以同样的 AGPL-3.0 协议公开完整源代码。

更新记录见 [CHANGELOG.md](CHANGELOG.md)。
