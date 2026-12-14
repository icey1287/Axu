# 一台 Mac，几件同时发生的事

2026 年 12 月 14 日 · 本文依据各项目的官方文档和作者公开说明，介绍阿序在对话、记忆和桌面任务上的设计取舍。具体用法见[使用手册](guide.md)。

在同一个微信对话里，你刚记下一笔船票，实习岗位的更新就到了。又过了一会儿，电脑上的代码也改好了。这时你问「这趟花了多少」，阿序该翻哪本账？

把消息从手机送到电脑，已有 [codex-weixin](https://github.com/XavierJiezou/codex-weixin) 这样的工具。[OpenClaw](https://docs.openclaw.ai/) 还可以接入多个聊天渠道、执行定时任务和控制浏览器。阿序把工作区和话题分开管理，让几件事可以在同一个聊天窗口里穿插进行。

## 这版选择

阿序常驻 Mac 菜单栏，也可以接入微信。借鉴 [DeepSeek Harness](https://github.com/deepseek-ai/deepseek-harness) 的插件化设计，记账、练琴这类日常需求各自做成小工具。阿序的插件使用[自己的接口](plugin-sdk.md)。对话插件在 QuickJS 沙箱中运行。需要安装依赖的 Python 和 Node 工具可以适配为[独立插件](file-plugins.md)，按版本分开安装。

比如，你在旅行工作区说「帮我做个旅费插件」。确认后，Codex Desktop 会留下开发记录，阿序在本机试跑插件。等你启用它，才开始往这个工作区的账本里记账。后来想加上按天统计，也可以接着说。新版启用前，原来的账本照常工作。

## 从找到文件到读完文件

「讲义里说要带什么？」有时要先查下载目录，找到讲义，再提取 PDF 文字。参考 [DeepSeek Harness 的工具注册方式](https://github.com/deepseek-ai/deepseek-harness/tree/master/packages/core/tools) 和 [Pi 的执行循环](https://github.com/earendil-works/pi/blob/main/packages/agent/src/agent-loop.ts)，阿序按这一轮允许使用的范围提供工具，执行后把结果或出错原因交给模型，再决定下一步。

多步调用复用 [AI SDK](https://github.com/vercel/ai) 的 `ToolLoopAgent`。兼容接口使用原生工具调用，文字后端通过一个适配器提出结构化请求。两条路径共用[工具定义](../server/assistant-tools.js)和参数检查。微信与 Mac 保存最终回复和实际来源，文件序号取自同一入口刚刚展示的列表。打开应用或在访达中定位，由用户的明确请求触发。

### 查资料时，哪些话可以带上

[DeepSeek Harness 的执行循环](https://github.com/deepseek-ai/deepseek-harness/blob/master/packages/core/agent-loop/src/agent.ts)把执行、重试和中止放在同一条路径上。阿序沿用已有的 AI SDK 和 ACP 通信层，自己保留[执行记录](../server/execution.js)。例如读过本地简历后，可以继续查用户指定的招聘页。搜索词和网址要单独检查，文件的原文不能直接拼进搜索词。写完表格后再读回结果。工具调用成功与用户要求已完成是两件需要分别核对的事。

[后台任务](../server/goals.js)每次从原工作区启动同一套对话工具。SQLite 保留每次运行、已检查的来源和写入回执。进程重启时根据这些记录决定从哪里接着做。一个工作区的未完成确认不会被另一条任务消费。

### 哪些话值得记住

[Mem0 的提取提示](https://github.com/mem0ai/mem0/blob/main/mem0/configs/prompts.py)强调分清说话人，[LangMem 的提取流程](https://github.com/langchain-ai/langmem/blob/main/src/langmem/knowledge/extraction.py)把新信息与已有记录一起比对。阿序在本地筛选原话，必要时让当前模型选择候选句。写入、去重和纠正都在本机完成，无需另开一个记忆服务。结合全文检索和 macOS 的句向量，既能按原词找记录，也能用相关话题唤起偏好。根据多次经历推测的习惯单列出处。

### 图片和语音怎样进来

阿序复用 [ACP 的能力协商](https://github.com/deepseek-ai/deepseek-harness/blob/master/packages/acp/acp/README.md)、Codex App Server 和兼容 API 各自的图片输入。Mac 上用 Vision 识字，PDFKit 读取文档，Speech 做离线听写。微信附件按 [iLink 协议](https://github.com/Tencent/openclaw-weixin/blob/main/docs/protocol.md)下载和解密。遇到未附转写的 SILK 语音时，按需载入[微信插件也在用的 silk-wasm](https://github.com/Tencent/openclaw-weixin/blob/main/package.json)。

## 同一个账号，两种会话

[Orca 的原生对话方案](https://orca.dev/docs/agents/native-chat)和 [Orca 的 DSH 启动实现](https://github.com/stablyai/orca/blob/main/src/main/dsh/dsh-acp-launch-spec.ts)给了我们一个具体的切入点。把界面、对话状态和工具进程分开，就可以在自己的聊天界面里接收结构化事件，也可以决定哪些请求根本不交给工具。

阿序用 SQLite 保留对话。微信和 Mac 的消息经过相同的处理逻辑。每次普通问答从当前范围组装一次上下文，按需打开一个独立的临时进程，结束后清理。代价是启动有延迟，好处是换工具、切工作区、临时单问时不用依赖任何一个工具的历史语义。

- [Codex App Server](https://developers.openai.com/codex/app-server/) 用标准输入输出收发请求，检查登录和可选模型。日常问答创建只读临时线程。用户另行确认的工程任务，走[桌面桥](../bridge/README.md)，在 Desktop 里留下一段能打开的开发历史。
- 阿序通过 [ACP TypeScript SDK](https://github.com/agentclientprotocol/typescript-sdk) 接入 [DeepSeek Harness](https://github.com/deepseek-ai/deepseek-harness/tree/master/packages/acp/acp) 和 [Antigravity](https://antigravity.google/docs/cli/acp/)。DSH 使用临时会话目录，模型菜单区分账号和 API 两种来源。Antigravity 的日常对话通过 ACP 在后台运行，桌面任务由 [Sidecar](https://antigravity.google/docs/sidecars/) 转交给绑定的项目。
- 兼容 API 与回环地址上的本地模型复用 AI SDK。独立意图判断默认关闭。计划任务、插件激活和桌面派工都由阿序执行，模型生成的一句「确认」不产生授权。

工具调用参考了 Pi 的[执行循环](https://github.com/earendil-works/pi/blob/main/packages/agent/src/agent-loop.ts)和[工具集合](https://github.com/earendil-works/pi/blob/main/packages/coding-agent/src/core/tools/index.ts)。阿序复用 AI SDK 的 `ToolLoopAgent` 管理多步调用，API 和文本协议共享 Zod 参数定义。工具按配置、会话范围和运行环境注册。执行时核对来源、目标和确认状态，回执来自工具结果。新增能力可以直接注册工具。

上下文组装参考 Pi 的[会话记录](https://github.com/earendil-works/pi/blob/main/packages/coding-agent/src/core/session-manager.ts)和[模型调用前的消息转换](https://github.com/earendil-works/pi/blob/main/packages/agent/src/agent-loop.ts)。阿序把对话留在 SQLite，每次调用前按范围挑选完整问答，最多取 12 轮、约 8000 字符。近期问答优先，较早的长消息保留首尾。这个过程不改写本地原文，也不额外调用模型生成摘要。

## 已有方案做到哪里

| 方案 | 公开资料可确认的能力 | 对 Axu 的启发 |
| --- | --- | --- |
| [OpenClaw](https://docs.openclaw.ai/concepts/multi-agent) | 支持独立的工作目录和会话、[微信插件](https://docs.openclaw.ai/channels/wechat)、[浏览器](https://docs.openclaw.ai/tools/browser)、[定时任务](https://docs.openclaw.ai/automation/cron-jobs)及 [Codex 和 ACP](https://docs.openclaw.ai/tools/acp-agents)。 | 优先复用现有执行器。在同一个人的私聊内，还需决定每条消息和回执属于哪件事。 |
| [Hermes Agent](https://github.com/NousResearch/hermes-agent) | 支持[微信](https://hermesagent.com/docs/user-guide/messaging/weixin)、[有容量限制的用户档案和长期笔记](https://hermesagent.com/docs/user-guide/features/memory)、FTS5 会话检索与定时任务。 | 先让少量稳定偏好常驻，旧记录按需检索，保留用户编辑和删除的入口。 |
| [nanobot](https://github.com/HKUDS/nanobot) | 具备并行会话、[聊天渠道接入](https://github.com/HKUDS/nanobot/blob/main/docs/guides/chat-app-ai-agent.md)、[分层记忆](https://github.com/HKUDS/nanobot/blob/main/docs/memory.md)和[自动化](https://github.com/HKUDS/nanobot/blob/main/docs/automations.md)。官方特别说明，改变任务投递的聊天并不会隔离共享记忆和文件。 | 将消息投递目的地、记忆范围、执行目录分开处理，分别测试。 |
| [微信电控 AI 管家](https://github.com/Qin-Xiao-Dream/wechat-ai-butler) | 作者描述了 iLink、DeepSeek Harness、时间线、知识图谱、本地控制台和需手动启用的 Codex 或 OpenCode 插件。 | 这是技术组合最接近的样本之一。仅靠把几种工具连在一起，难以形成明显差异。 |
| [codex-weixin](https://github.com/XavierJiezou/codex-weixin) 与 [weixin-codex](https://github.com/xiaobodeluo/weixin-codex) | 前者可从微信切换工作目录和会话，后者支持在 Codex 运行中补充指令。 | 长任务运行期间，手机应能继续记事，原任务应有独立的进度和返回位置。 |
| [Polarsteps](https://support.polarsteps.com/hc/en-us/articles/24005113311634-What-is-a-Travel-Book) | 根据照片、路线、统计和故事生成可编辑的旅行相册。 | 旅行回顾可以继续被追问。比如“那家店为什么让我想再去”应能指回当时的原话。 |

两个产品细节很值得借鉴。[Meta Muse](https://www.meta.com/help/superintelligence/1126304576638594/) 允许按应用选择关闭、只读或可操作，并在重要动作前请求确认。[Grok Bot](https://docs.grok.com/grok-bot/get-started) 让用户先看一次结果，再把满意的做法设成例行任务。它使用云电脑，Mac 本地运行需要另外考虑离线与休眠。

## 如果在等船时切换了话题

假设去海岛前，助手推荐了三处景点。到码头后你发来一张照片和一句“候船厅有架钢琴。我把那首夜曲弹完了。”途中让 Codex 修一个导出问题，接着收到实习岗位更新。晚上你问“今天等船的时候做了什么？”

1. **分清建议与经历。** 回答可以提起候船厅和那首夜曲。没有曲名就保留原话，推荐清单不算到访记录。回顾中能找到原话、照片和记录时间。
2. **让任务回到原处。** 代码回执和岗位更新各自标明来源，写回发起任务的空间和会话。它们不会改变下一句话默认接续的旅行话题。
3. **让记忆有边界。** 弹过一首夜曲属于这段经历。用户明确说“旅行时我喜欢找有钢琴的车站”后，才把它作为其他旅行也能用的偏好。
4. **用失败检验可靠性。** 重连后同一张照片只出现一次。网页没打开时报告检查失败，不写成“今天没有新岗位”。微信发送失败后，本机仍能找到结果。

## 接入时容易忽略的限制

- **微信消息。** [腾讯 iLink 客户端协议](https://github.com/Tencent/openclaw-weixin/blob/main/docs/protocol.md)描述了扫码、长轮询游标和回复时的 `context_token`。出站长轮询不需要自建公网接收端。文档没有保证缺少有效上下文时仍可主动送达。任务完成和消息送达应分别记录。
- **桌面历史。** [codex-bridge](https://github.com/sssn-tech/codex-bridge) 展示了将任务放入桌面会话的方式。阿序用线程、请求标识及历史偏移量匹配回执，不改桌面应用的数据库。[Antigravity Sidecar](https://antigravity.google/docs/sidecars/) 只负责桌面交接，接单后在原应用查看执行结果。
- **Mac 常驻。** 阿序通过 [SMAppService](https://developer.apple.com/documentation/servicemanagement/smappservice) 提供可选登录项。[显示器关闭与电脑睡眠是不同的设置](https://support.apple.com/zh-cn/guide/mac-help/mchle41a6ccd/mac)。要持续接收任务，Mac 需要保持唤醒、联网且用户已登录。
- **本机存储与远程推理。** 使用外部模型时，发给模型的消息和检索片段会离开 Mac。在「图片与语音」里决定何时把原图交给所选服务。每次只按当前工作区和上下文范围取用资料。
