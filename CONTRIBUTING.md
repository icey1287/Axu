# 参与阿序

想多做一件小事，可以先试 [插件接口](docs/plugin-sdk.md)。对话插件只需要一份清单和一个同步函数。处理用户选择的文件时，可以写[文件插件](docs/file-plugins.md)。把目录或导出的 ZIP 交给「插件 → 导入」，查看权限，按需试用。请测试首次使用、空输入和撤销。

需要更改宿主时，请让默认启动尽量轻。别在菜单栏空闲时启动 Chrome、模型推理或桌面执行器。新的可写能力需要明确的用户操作和独立测试，模型输出、网页正文和插件回执都只作为数据。

## 代码地图

| 入口 | 责任 |
| --- | --- |
| [macos/Axu.swift](macos/Axu.swift) · [CoreLink](macos/CoreLink.swift) · [Workspace](macos/Workspace.swift) | AppKit 窗口和菜单栏、原生交互、子进程生命周期、按会话刷新 |
| [main](server/main.js) · [controller](server/controller.js) | 单实例锁、私有标准输入输出管道和类型校验 |
| [harness](server/harness.js) · [context](server/context.js) · [store](server/store.js) | 指令与意图、按会话排队、检索、记录和本地存储 |
| [终端](server/terminal.js) · [文件操作](server/computer-actions.js) · [发送](server/delivery.js) | 临时目录、命令执行、文件变更预览、发送确认与真实回执 |
| [工具注册](server/assistant-tools.js) · [文字后端](server/text-model.js) · [本机访问](server/mac.js) | 按对话提供工具、复用 AI SDK 分步执行、保留真实的文件和网页来源 |
| [plugins](server/plugins.js) · [sandbox](server/sandbox.js) | 内容指纹、版本快照、权限检查、隔离试跑、成功后统一提交 |
| [对话设置](server/model-settings.js) · [后台 Agent](server/chat-agents.js) | 每个角色按完整服务地址保存凭据，封装 Codex App Server、DSH 和 Antigravity ACP |
| [本地说法](server/language.js) · [追问](server/followups.js) | 工作区与话题、定时任务、派工与插件确认，后续回答只关联当前入口的有效问题 |
| [jobs](server/jobs.js) · [bridge](bridge/README.md) | 用户确认、项目目录、桌面投递与回执恢复 |
| [weixin](server/weixin.js) · [ilink](server/ilink.js) | 扫码、只接收绑定用户、游标和收发队列 |
| [watches](server/watches.js) · [routines](server/routines.js) | 公开网页变化和定时插件，使用 Mac 本地时间 |
| [Book](macos/Book.swift) · [文件插件](macos/FilePlugin.swift) · [隔离进程](server/file-plugins.js) | 原生 PDF 排版、用户选取文件、转换与作品导出 |
| [build](scripts/build.js) · [bundle](scripts/bundle.js) | Swift 编译、资源打包、第三方声明与签名 |

## 接入另一个对话工具

先看[后台适配器注册表](server/chat-agents.js)和[协议测试示例](test/fixtures/chat-peer.mjs)。新工具需要实现安装检测、状态与可选模型查询、单轮文字会话、增量输出和中断。支持 ACP 的工具优先复用 [ACP 适配器](server/acp-chat.js)。需要新协议时，参考 [Codex App Server](server/codex-chat.js)。注册表决定主对话下拉列表和可保存的后端。

需要使用阿序已有的查询能力时，让适配器返回结构化请求。工具定义和结果由阿序管理，新增工具要同时覆盖原生调用、文字请求、取消和关闭开关的测试。

用新的临时目录运行每次交流。只允许读取该工具自己的登录配置，限制写入和子进程，拒绝后台编程工具自行发起的系统操作，取消或关机时收尾。不要把 API 密钥复制给 Agent。工具协议无法约束的行为要在进程边界补足。编写针对真实协议事件的测试，检查切换后的记忆、仅本条、退出清理、权限和异常状态。添加支持时，不要改动桌面派工的历史或权限约定。

## 本地验证

在 Apple Silicon Mac 上安装 Node.js 22.18+ 和 Apple Command Line Tools，运行 `npm ci`。下列检查使用临时数据，无需模型密钥、微信账号或桌面登录。

```sh
npm test
npm run check:core
npm run build
npm run check:bundle
npm run test:mac
```

最后一项需要可显示窗口的 Mac 登录会话。它创建专用测试应用，用临时 Agent 替身检查首次启动、跳过、无密钥聊天、服务地址切换和独立意图设置，再用虚构的旅行数据检查关窗常驻、菜单栏输入、草稿恢复、插件包、键盘发送、上下文、回忆册、PDF 分页和系统工具开关。生成的窗口截图和测试 PDF 存放在 `.build/Visuals`。它不扫码、不发真实消息、不提交桌面任务。CI 只跑无交互检查。

`npm run format` 整理 JS，`npm run format:mac` 整理 Swift。构建工具只在项目中为重复的 SwiftBridging 模块声明创建 VFS 覆盖层，不编辑本机 SDK。

标准构建直接使用仓库内的 `macos/AppIcon.icns`。改动 `art/sun.svg` 或 `scripts/icon.swift` 后，在 Mac 上运行 `npm run build -- --icon` 重新生成图标并一起提交。

### 可选的真实集成检查

下列命令涉及外部服务或会留下桌面会话，不属于离线测试。

| 命令 | 行为 |
| --- | --- |
| `node scripts/check-memory.js --switch` | 使用合成对话验证跨话题记忆、后端切换与更正，需要配置对话后端并登录 Codex |
| `node scripts/check-execution.js --codex` | 用临时文件和模拟页面验证跨来源查询与表格回读。加 `--attachment` 从附件开始，加 `--goals` 模拟三个工作日 |
| `node scripts/check-media.js --codex` | 先运行 `npm run test:mac`。用测试窗口截图验证识字、看图、追问和检索。省略 `--codex` 只做本机检查 |
| `node scripts/check-dependencies.js` | 从 npm 和 PyPI 安装小型示例依赖，验证隔离安装、试跑、启用、完整性检查和卸载 |
| `npm run check:models` | 对配置的对话模型和意图模型发最短测试请求 |
| `npm run check:chat` | 使用现有 Codex 登录和临时数据库发送一条固定短句，验证首次设置、流式回答与无桌面任务。会使用 Codex 额度 |
| `npm run check:context` | 临时库中使用合成记录，检查偏好、文档工具与回忆册 |
| `node scripts/check-core.js Axu.app/Contents/Resources/Core/server/main.js --model --web` | 验证打包后的流式对话和文档检索，检查联网并读取一份公开网页。两个开关可分开用 |
| `npm run check:agent` | 在 Codex Desktop 创建持久会话，检查两轮接续 |
| `npm run check:plugin` | 在 Codex Desktop 开发示例插件，在临时库试跑。候选源码会留在用户插件目录 |

不要把私钥、二维码、令牌、数据库、真实个人照片、实际用户会话或日志提交到仓库。复现问题时请只用合成数据。涉及第三方依赖的改动请保留原始许可，特别是 [桌面桥接代码的 MIT 声明](bridge/codex_bridge/LICENSE)。

## 打包 macOS 发行版

开发构建 `npm run build` 继续复用本机 Node.js。发布 DMG 时，在已运行 `npm ci` 的项目中准备 [dmgbuild](https://pypi.org/project/dmgbuild/2.0.0/) 的独立环境。以下命令适用于 macOS 26 和 Python 3.13。

```sh
python3 -m venv .build/pack-env
.build/pack-env/bin/python -m pip install dmgbuild==2.0.0 ds-store==1.3.4 mac-alias==2.2.4
npm run release:mac
```

发行脚本从 [Node.js 官方分发目录](https://nodejs.org/dist/v24.24.0/) 取得 macOS arm64 运行时，核对归档 SHA-256、可执行文件架构和 Node.js Foundation 代码签名，复制原始可执行文件和许可。升级运行时要一起更新 [固定版本与校验值](scripts/runtime.js)。

脚本在独立目录生成应用，签名后制作拖放安装镜像，依次检查校验和、只读挂载、应用签名、版本、文件一致性和应用内运行时。插件、回忆册、工作区和终端操作的验收使用临时数据。在本机安装已验证的自带运行时版本可用 `npm run install:mac -- --dist --open`，更新前请完全退出旧版。将 `dist/v版本号` 下本轮验证的 DMG 和示例插件包附到对应 GitHub Release。阿序本身使用本地临时签名，发布说明须标明未做 Apple 公证。不要上传开发目录、个人配置或本地数据库。

## 重新生成 README 动图

需要 Mac 登录会话和命令行工具 `ffmpeg`。运行 `npm run demo`，五个 GIF 输出到 `docs/demos`。可以在 [演示脚本](scripts/demos) 调整示例输入、字幕和节奏。

- 微信演示把虚构的 iLink 消息送进本地收发队列。第二段用示例代码代替桌面开发回合。录制检查会拒绝把操作指令、任务编号或内部版本标识写进气泡。运行 `npm test` 会验证去重、临时切换、派工确认、隔离试跑和入账结果。
- Mac 演示只采集验收程序自己的窗口内容。录制器用测试库导入示例，渲染时添加步骤说明和鼠标指示。不会读取个人数据库、登录微信、发起真实派工或录制桌面上的其他窗口。
- `AXU_DEMO` 仅供验收构建。脚本生成的演示帧保存在 `.build/Demos`，不会打进应用。提交动图前看一遍成片，确认没有个人身份、路径或凭据。
