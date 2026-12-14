<p align="center"><img src="art/sun.svg" width="64" alt=""></p>

<h1 align="center">阿序 · Axu</h1>

<p align="center"><strong>住在 Mac 菜单栏里的私人助理。出门用微信接着聊，缺个工具就让 Codex Desktop 写一个。</strong></p>

<p align="center">
  <a href="https://github.com/icey1287/Axu/releases/download/v1.0.0/Axu-1.0.0-macOS-arm64.dmg"><b>下载 Apple Silicon 版</b></a>　·　
  <a href="https://github.com/icey1287/Axu/releases/download/v1.0.0/Axu-1.0.0-macOS-x64.dmg"><b>下载 Intel 版</b></a>　·　
  <a href="https://github.com/icey1287/Axu/releases/tag/v1.0.0">v1.0.0 发行说明</a>　·　
  <a href="docs/plugin-sdk.md">插件开发</a>
</p>

<p align="center">macOS 14+　·　SwiftUI + AppKit　·　SQLite　·　MIT</p>

![微信对话模拟。两笔旅费合计 46.50 元，中途用 #日常 记录练琴 35 分钟，下一句仍回到泉州周末的账本。](docs/demos/weixin.gif)

**一段微信，几件事可以穿插着聊。** 在「泉州周末」记了两笔开销，突然想起今天练过琴，就发 `#日常 今天练琴 35 分钟 夜曲`。这一条写进「日常」，下一条 `/旅费 合计` 仍然查旅行账本。Mac 上打开的代码项目也留在原处。

<sub>微信界面和左侧记录卡为模拟画面。消息经过阿序的微信收发队列，回执和金额来自本机插件。使用虚构账号与临时数据库。</sub>

## 在 Mac 上运行

1. 在苹果菜单的「关于本机」中查看芯片。M 系列选 **Apple Silicon**，Intel 处理器选 **Intel**。打开上方对应的 DMG，把阿序拖入「应用程序」。发行包自带 Node.js，无需终端、Docker 或额外的手机应用。
2. 在 Finder 或 Spotlight 搜「阿序」或「Axu」。单击菜单栏的小太阳即可输入，右键能打开主窗口或退出。关窗后仍可工作。持续接收微信时，Mac 需要保持登录、唤醒和联网。
3. 在「设置」中填写自己的模型密钥。没有密钥也能记事、查找记忆、运行本地插件、整理回忆册和转 MIDI。微信按需连接，所有示例也能直接在 Mac 上试。

> **关于首次打开**　v1.0.0 使用本地临时签名，未经过 Apple 公证。可对照 [SHA-256 校验值](https://github.com/icey1287/Axu/releases/download/v1.0.0/SHA256SUMS.txt) 检查文件。若系统提示无法验证开发者，请先确认下载来源，再参考 [Apple 的安全打开指南](https://support.apple.com/zh-cn/102445)。

<details>
<summary>查看 Mac 原生主窗口</summary>

![阿序的 SwiftUI 主窗口，支持文字、照片、插件和工作区切换](docs/screenshots/home.png)

</details>

<details>
<summary>从源码构建轻量版</summary>

准备 Xcode Command Line Tools（建议 Swift 6 工具链）、Node.js 22.18+ 和 npm。开发版复用本机 Node.js。窗口和辅助进程通过私有管道通信，无需本地网页服务器。

```sh
git clone https://github.com/icey1287/Axu.git
cd Axu
npm ci
npm run build
npm run check:bundle
npm run install:mac -- --open
```

安装路径为 `~/Applications/Axu.app`。开发时可用 `npm start` 运行仓库内的应用。更新前请从菜单栏完全退出。模型设置也可以参考 [配置示例](.env.example)。[构建与验收说明](CONTRIBUTING.md)

</details>

## 用微信试一次

在 Mac 上点击「连接微信」，用本人微信扫码。下载 [旅行记账插件 ZIP](https://github.com/icey1287/Axu/releases/download/v1.0.0/travel-expenses.zip)，从「插件 → 导入」选择压缩包或[解压后的文件夹](examples/travel-expenses)。确认只申请了独立存储，试跑后启用。练琴日历已内置。

按顺序逐条发送，就可以复现开头的演示。

```text
/新建 泉州周末 旅行
/旅费 28.50 面线糊
/旅费 18 打车
#日常 今天练琴 35 分钟 夜曲
/旅费 合计
```

### 从一句需求到一个插件

还没有合适的工具时，可以直接说「帮我做个旅行记账插件，能自动分类、查合计和撤销」。阿序会先发来任务单。确认后由 Codex Desktop 开发，完成时回到原对话。你可以先试算，再决定是否启用。

![微信派工模拟。确认开发、查看六个用例、试算 18 元、启用，最后实记 28.50 元。](docs/demos/handoff.gif)

<sub>微信和 Codex 的交接使用模拟数据，桌面返回内容用仓库内的示例代码回放。阿序实际检查权限、运行测试并隔离试跑。请使用自己收到的任务号和版本指纹。</sub>

## 第一次可以这样试

| 想做什么 | 输入或操作 |
| --- | --- |
| 创建旅行空间 | `/新建 泉州周末 旅行`，或点左侧工作区旁的加号 |
| 留下计划和亲历 | `计划 明天去看海`，然后 `记下 巷口的面线糊，胡椒很香`，也可以拖入一张照片 |
| 记住习惯 | `偏好 我喜欢不加糖的手冲咖啡`，或右键自己的普通消息保存为本区笔记或个人偏好 |
| 回到某件事 | `/找 面线糊`、`/对话`、`/继续 1`，或 ⌘K 搜索全部空间 |
| 整理作品 | `/文档 泉州两日旅行清单`、`/回顾`，在作品集编辑和导出 |
| 暂时换个话题 | `#日常 /练琴 35 分钟 夜曲` 只借用一次该空间，`#日常` 持续切换 |
| 独立提问 | `/单问 有什么适合雨天的钢琴曲？`，这次不带历史、资料和工作区名 |
| 查看插件 | 输入 `/` 看提示，`/插件` 列出全部，`/插件 练琴` 查看用法 |
| 请桌面写代码 | 在「桌面任务」选好项目，再输入 `/codex 做一个可以调节拍号的节拍器` |
| 关注网页或插件 | 在「自动化」填写时间、公开网址或命令，例如 `/定时 21:00 /练琴 本周` |
| 保存想看的番剧 | `/想看 葬送的芙莉莲`，之后用 `/想看` 查看清单 |
| 从音乐提取 MIDI | 作品集 → 音频转谱，选择本地独奏录音，可继续在 GarageBand 修整 |

常用快捷键有 ⌘N 新对话、⌘⇧N 新工作区、⌘K 搜索、⌘1 至 ⌘6 切页、⌘, 设置、⇧Return 换行、⌘W 收起、⌘Q 退出。

## 在 Mac 上审阅插件

1. **说清日后想怎么用。** 例如「阿序，让 Codex 给我做个记录咖啡的插件，能按豆子比较冲煮参数」。确认派工前可查看需求和目录。复杂的一次性工程任务单独交给 `/codex`。
2. **试跑候选版本。** 阿序要求桌面会话返回清单和脚本，由本机校验并在 QuickJS 内试跑。测试使用空存储、模拟的网页和模型，无真实联网或写入。通过用例只说明样例有效，启用前仍需检查权限和代码。
3. **启用和调整。** 不用重启。可以说「给咖啡插件加撤销」或 `/更新插件 咖啡 增加按周统计`。修改文件不会替换正在使用的代码快照。可以停用或回退到上一版本，插件数据独立保留。
4. **导入与分享。** 在「插件」里导入 [旅行记账示例](examples/travel-expenses) 文件夹，或导入阿序导出的 ZIP。试试 `/旅费 28.50 面线糊` 和 `/旅费 8.35 公交`。导出包只含清单和源码，分享前留意代码中自行写入的私人信息。

![Mac 原生演示。填写需求后跳到示例插件，检查权限、试跑、通过用例并启用记账。](docs/demos/plugins.gif)

[查看静态审阅界面](docs/screenshots/review.png)

插件能按授权访问本区独立存储、记忆、作品、指定网站和对话模型。插件不能直接获得本机文件系统、Shell、微信凭据或任意桌面控制。需要新的系统能力时，要在宿主实现接口并明确授权。详见 [插件接口与示例](docs/plugin-sdk.md)。

## 它会带上哪些上下文

| 输入框右下角 | 对话和起草文档时允许参考的内容 |
| --- | --- |
| 工作区记忆 | 本区记录和文档、能跨区共享的个人偏好、本模式的近期对话 |
| 仅本对话 | 同一对话在本模式下的近期问答，无记忆和文档检索 |
| 仅本条 | 本次文字和基础时间信息，不附历史、本地资料和空间名，普通文字不自动记事 |

每段对话单独记住选择。输入和回复仍保存在本机。点回答下方的来源，可以看当时提供给模型的条目。工作区按主题隔离，项目文件夹、插件数据、桌面会话都有归属。微信和 Mac 可以分别停留在不同对话，后台回执回到原处。明确的指令、桌面任务和插件按各自权限处理。

![切换上下文演示。在代码工坊写一半，改为仅本条，切到旅行再回来，草稿和范围仍在。](docs/demos/context.gif)

[查看上下文选项](docs/screenshots/level.png)

## 回家后，把旅行串成一本书

出发前做攻略，路上记下一碗面线糊，黄昏再传一张海边的照片。选「记忆库 → 生成回忆册」时，阿序只收录真正发生的事。计划里那场木偶戏，要等你看过、记下来，才会写进书里。

记忆分为亲历、计划、笔记、个人偏好。中文检索用 SQLite FTS5、分词和相邻汉字对，按相关性、近期记录和偏好拼装有限上下文。没有额外的向量服务。回忆册默认直接引用亲历原话，按日期排列，支持导出 PDF、Markdown 和图文 ZIP。可另选 AI 润色，模型可能出错，请对照原文。

![原生回忆册演示。给照片写一句话，区分计划和亲历，整理出包含两段原话、一张图片的回忆册。](docs/demos/journal.gif)

[查看回忆册静态图](docs/screenshots/reader.png)

## 连接与边界

- **Codex Desktop** 需要已登录的桌面应用和 Python 3.9+。复用 [codex-bridge](https://github.com/sssn-tech/codex-bridge) 的部分代码，调用桌面自带的通信程序创建持久线程、排队、打开桌面深链。由 Desktop 执行回合，历史留在桌面，不调用 `codex exec`。同一工作区、对话和目录下会续接上次线程。桌面可能需要你确认项目权限。[实现细节](bridge/README.md)
- **Antigravity Desktop** 通过 [Sidecar](https://antigravity.google/docs/sidecars/) 投递到已绑定项目，绑定命令在设置中。当前只确认桌面接单，需到原会话查看结果。受账号与地区限制，这条通道尚未在线验收。
- **菜单栏常驻** 可在设置中打开「登录时启动」。当天错过的定时任务会在恢复后补跑，跨天不会逐日重放。
- **微信 ClawBot** 是可选入口。点「连接微信」后本人扫码，需要时按提示输入验证码。使用 [腾讯 iLink](https://github.com/Tencent/openclaw-weixin/blob/main/docs/protocol.md) 出站轮询，只处理绑定者的消息。支持文字、图片和微信已转写的语音。会话上下文过期时，先从微信发一条消息再重试。绑定已有工程的任务需要回 Mac 确认。
- **网页读取** 通过 Playwright 按需启动本机 Chrome 的独立临时会话，读取公开 HTTPS 页面或 RSS。在「插件」里可关闭。不会沿用个人登录资料。要登录、验证、限制访问的页面可能失败。网站顺序不一定代表最新投稿，只有标题或简介时不能据此断言完整视频内容。
- **音乐** 使用 [Spotify Basic Pitch](https://github.com/spotify/basic-pitch-ts) 和本机 AVFoundation，支持 0.4 秒到 10 分钟的录音。输出可编辑 MIDI，多乐器混音的识别效果会下降。

## 数据放在哪里

| 路径 | 用途 |
| --- | --- |
| `~/Library/Application Support/Axu/axu.sqlite` | 对话、照片、文档、任务、插件快照及微信绑定信息 |
| `~/Library/Application Support/Axu/.env` | 模型与可选程序路径，源码安装脚本仅在配置不存在时从私有 .env 复制指定字段 |
| `~/Axu/Plugins` | 用户插件候选文件 |
| `~/Axu/Projects/space-编号` | 默认工程目录，可在应用中另行绑定 |

本地数据没有额外加密。外部模型会收到本次文字及所选范围内的上下文。System One 可能收到用于意图判断的输入片段。原始照片和音频不发给对话模型。允许联网的插件可以把参数放进请求。备份前先退出阿序，保护好备份、作品和密钥。删除记忆时会清理关联原消息和照片，旧回复、已创建的作品、外部应用中的记录和导出文件可能仍含相关文字。

默认使用 `deepseek-v4.1-flash-1017` 对话和 `intern-decision-4b` 做意图判断，可通过配置文件替换。换用其他 OpenAI 兼容端点时默认关闭意图模型。若配置了路由地址，只有它与对话接口同源才会共用密钥。设置 `AXU_ROUTER=` 可强制关闭意图模型。修改配置文件后重启。

## 继续了解

[方案调研](docs/landscape.md) · [开发与验证](CONTRIBUTING.md) · [插件规范](docs/plugin-sdk.md) · [插画来源](docs/art-direction.md) · [MIT 许可](LICENSE)

项目用 [AI SDK](https://github.com/vercel/ai) 处理模型调用和有限的只读工具循环，用 [QuickJS WASM](https://github.com/justjake/quickjs-emscripten) 隔离插件，用 [Playwright](https://github.com/microsoft/playwright) 操作浏览器。应用内附依赖许可和桌面桥接代码的原始声明。
