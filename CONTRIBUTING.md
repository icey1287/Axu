# 参与阿序

想多做一件小事，可以先试 [插件接口](docs/plugin-sdk.md)。只需要一份清单和一个同步函数。把目录或导出的 ZIP 交给「插件 → 导入」，先查看授权并隔离试跑。修改时沿用已有的存储格式，测试首次使用、空输入和撤销。

需要更改宿主时，请让默认启动尽量轻。别在菜单栏空闲时启动 Chrome、模型推理或桌面执行器。新的可写能力需要明确的用户操作和独立测试，模型输出、网页正文和插件回执都只作为数据。

## 代码地图

| 入口 | 责任 |
| --- | --- |
| [macos/Axu.swift](macos/Axu.swift) · [CoreLink](macos/CoreLink.swift) · [Workspace](macos/Workspace.swift) | AppKit 窗口和菜单栏、原生交互、子进程生命周期、按会话刷新 |
| [main](server/main.js) · [controller](server/controller.js) | 单实例锁、私有标准输入输出管道和类型校验 |
| [harness](server/harness.js) · [context](server/context.js) · [store](server/store.js) | 指令与意图、按会话排队、检索、记录和数据库迁移 |
| [plugins](server/plugins.js) · [sandbox](server/sandbox.js) | 内容指纹、版本快照、权限检查、隔离试跑、成功后统一提交 |
| [jobs](server/jobs.js) · [bridge](bridge/README.md) | 用户确认、项目目录、桌面投递与回执恢复 |
| [weixin](server/weixin.js) · [ilink](server/ilink.js) | 扫码、只接收绑定用户、游标和收发队列 |
| [watches](server/watches.js) · [routines](server/routines.js) | 公开网页变化和定时插件，使用 Mac 本地时间 |
| [Book](macos/Book.swift) · [Music](macos/Music.swift) | 原生 PDF 排版、离线音频解码与转谱 |
| [build](scripts/build.js) · [bundle](scripts/bundle.js) | Swift 编译、资源打包、第三方声明与签名 |

## 本地验证

先安装 Node.js 22.18+ 和 Apple Command Line Tools，运行 `npm ci`。下列检查使用临时数据，无需模型密钥、微信账号或桌面登录。

```sh
npm test
npm run check:core
npm run check:music
npm run build
npm run check:bundle
npm run test:mac
```

最后一项需要可显示窗口的 Mac 登录会话。它创建专用测试应用，用虚构的旅行数据检查关窗常驻、菜单栏输入、草稿恢复、插件包、键盘发送、上下文、回忆册、PDF 分页和音频转谱。生成的窗口截图和测试 PDF 存放在 `.build/Visuals`。它不扫码、不发真实消息、不提交桌面任务。CI 只跑无交互检查。

`npm run format` 整理 JS，`npm run format:mac` 整理 Swift。构建工具只在项目中为重复的 SwiftBridging 模块声明创建 VFS 覆盖层，不编辑本机 SDK。

标准构建直接使用仓库内的 `macos/AppIcon.icns`。改动 `art/sun.svg` 或 `scripts/icon.swift` 后，在 Mac 上运行 `npm run build -- --icon` 重新生成图标并一起提交。

### 可选的真实集成检查

下列命令涉及外部服务或会留下桌面会话，不属于离线测试。

| 命令 | 行为 |
| --- | --- |
| `npm run check:models` | 对配置的对话模型和意图模型发最短测试请求 |
| `npm run check:context` | 临时库中使用合成记录，检查偏好、文档工具与回忆册 |
| `node scripts/check-core.js Axu.app/Contents/Resources/Core/server/main.js --model --web` | 验证打包后的流式对话和文档检索，使用隔离 Chrome 读取 example.com。两个开关可分开用 |
| `npm run check:agent` | 在 Codex Desktop 创建持久会话，检查两轮接续 |
| `npm run check:plugin` | 在 Codex Desktop 开发示例插件，在临时库试跑。候选源码会留在用户插件目录 |

不要把私钥、二维码、令牌、数据库、真实个人照片、实际用户会话或日志提交到仓库。复现问题时请只用合成数据。涉及第三方依赖的改动请保留原始许可，特别是 [桌面桥接代码的 MIT 声明](bridge/codex_bridge/LICENSE)。

## 打包 macOS 发行版

开发构建 `npm run build` 继续复用本机 Node.js。发布 DMG 时，在已运行 `npm ci` 的项目中准备 [dmgbuild](https://pypi.org/project/dmgbuild/2.0.0/) 的独立环境。以下命令适用于 macOS 26 和 Python 3.13。

```sh
python3 -m venv .build/pack-env
.build/pack-env/bin/python -m pip install dmgbuild==2.0.0 ds-store==1.3.4 mac-alias==2.2.4
npm run release:mac -- arm64 x64
```

只打当前架构可以运行 `npm run release:mac`。在 Apple Silicon Mac 上同时验证 Intel 版需要 Rosetta。发行脚本从 [Node.js 官方分发目录](https://nodejs.org/dist/v24.24.0/) 取得对应的 macOS 运行时，核对归档 SHA-256、目标架构及 Node.js Foundation 代码签名，再复制未改动的可执行文件和许可。升级运行时要一起更新 [固定版本与校验值](scripts/runtime.js)。

脚本在独立目录生成应用，签名后制作拖放安装镜像，依次检查校验和、只读挂载、应用签名、版本、文件一致性和应用内运行时。插件、回忆册、工作区和 MIDI 验收使用临时数据。将 `dist/v版本号` 下本轮验证的 DMG、示例插件包和 `SHA256SUMS.txt` 附到对应 GitHub Release。阿序本身使用本地临时签名，发布说明须标明未做 Apple 公证。不要上传开发目录、个人配置或本地数据库。

## 重新生成 README 动图

需要 Mac 登录会话和命令行工具 `ffmpeg`。运行 `npm run demo`，五个 GIF 输出到 `docs/demos`。可以在 [演示脚本](scripts/demos) 调整示例输入、字幕和节奏。

- 微信演示把虚构的 iLink 消息送进本地收发队列。第二段用示例代码代替桌面开发回合。运行 `npm test` 会验证去重、临时切换、派工确认、隔离试跑和入账结果。
- Mac 演示只采集验收程序自己的窗口内容。录制器用测试库导入示例，渲染时添加步骤说明和鼠标指示。不会读取个人数据库、登录微信、发起真实派工或录制桌面上的其他窗口。
- `AXU_DEMO` 仅供验收构建。脚本生成的演示帧保存在 `.build/Demos`，不会打进应用。提交动图前看一遍成片，确认没有个人身份、路径或凭据。
