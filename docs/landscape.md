# 一台 Mac，几件同时发生的事

2026 年 12 月 14 日调研 · 依据官方文档与项目作者的公开说明。下文的设计建议和验收场景不代表已实现的功能，也没有对各项目做长期稳定性测试。

**已有多种方案能从微信给电脑派活。** 只想在手机上用 Codex，可以先试 [codex-weixin](https://github.com/XavierJiezou/codex-weixin)。要接多个聊天渠道、跑定时任务和控制浏览器，可以从 [OpenClaw](https://docs.openclaw.ai/) 开始。Axu 最值得验证的问题是，在同一个私聊里穿插旅行、找实习和写代码，一个月后还能否准确找回某段经历、某项决定和它的出处。

## 这版选择

优先做可常驻的 Mac 原生应用，微信作为可选入口。参考 [DeepSeek Harness](https://github.com/deepseek-ai/deepseek-harness) 的插件化思路，将具体生活场景拆成可独立开发和试用的小工具。阿序的插件用自己的精简接口和 QuickJS 沙箱，目前不兼容 DSH 插件包。

例如在旅行工作区说「帮我做个旅费插件」。桌面会话里留下开发记录，本地沙箱验证版本，批准后才读写这个工作区的账目。改了脚本后，旧版继续运行。试跑、授权和回退由原生应用统一处理。要评价这种方式是否有用，可以看下一次出现未预设的需求时，用户能否在一段对话中得到可反复使用的工具。

## 同一个账号，两种会话

[Orca 的原生对话方案](https://orca.dev/docs/agents/native-chat)和 [Orca 的 DSH 启动实现](https://github.com/stablyai/orca/blob/main/src/main/dsh/dsh-acp-launch-spec.ts)给了我们一个具体的切入点。把界面、对话状态和工具进程分开，就可以在自己的聊天界面里接收结构化事件，也可以决定哪些请求根本不交给工具。

阿序用 SQLite 保留对话。微信和 Mac 的消息经过相同的处理逻辑。每次普通问答从当前范围组装一次上下文，按需打开一个独立的临时进程，结束后清理。代价是启动有延迟，好处是换工具、切工作区、临时单问时不用依赖任何一个工具的历史语义。

- [Codex App Server](https://developers.openai.com/codex/app-server/) 用标准输入输出收发请求，检查登录和可选模型。日常问答创建只读临时线程。用户另行确认的工程任务，走[桌面桥](../bridge/README.md)，在 Desktop 里留下一段能打开的开发历史。
- [DeepSeek Harness ACP](https://github.com/deepseek-ai/deepseek-harness/tree/master/packages/acp/acp) 与 [Antigravity ACP](https://antigravity.google/docs/cli/acp/) 通过 [ACP TypeScript SDK](https://github.com/agentclientprotocol/typescript-sdk) 通信。DSH 使用临时会话目录，区分工具账号与 API 路由。Antigravity 的后台对话与 [Desktop Sidecar](https://antigravity.google/docs/sidecars/) 是两条不同的连接，受地区限制，尚未在真实账号上验证。
- 兼容 API 与回环地址上的本地模型复用 AI SDK。独立意图判断默认关闭。计划任务、插件激活和桌面派工都由阿序执行，模型生成的一句「确认」不产生授权。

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

## 用一段真实对话检验设计

假设去海岛前，助手推荐了三处景点。到码头后你发来一张照片和一句“候船厅有架钢琴。我把那首夜曲弹完了。”途中让 Codex 修一个导出问题，接着收到实习岗位更新。晚上你问“今天等船的时候做了什么？”

1. **分清建议与经历。** 回答可以提起候船厅和那首夜曲。没有曲名就保留原话，推荐清单不算到访记录。回顾中能找到原话、照片和记录时间。
2. **让任务回到原处。** 代码回执和岗位更新各自标明来源，写回发起任务的空间和会话。它们不会改变下一句话默认接续的旅行话题。
3. **让记忆有边界。** 弹过一首夜曲属于这段经历。用户明确说“旅行时我喜欢找有钢琴的车站”后，才把它作为其他旅行也能用的偏好。
4. **用失败检验可靠性。** 重连后同一张照片只出现一次。网页没打开时报告检查失败，不写成“今天没有新岗位”。微信发送失败后，本机仍能找到结果。

这些是可以复现和检查的产品目标。公开资料无法证明市场上没有其他实现同样体验的产品。

## 接入时容易忽略的限制

- **微信消息。** [腾讯 iLink 客户端协议](https://github.com/Tencent/openclaw-weixin/blob/main/docs/protocol.md)描述了扫码、长轮询游标和回复时的 `context_token`。出站长轮询不需要自建公网接收端。文档没有保证缺少有效上下文时仍可主动送达。任务完成和消息送达应分别记录。
- **桌面历史。** [codex-bridge](https://github.com/sssn-tech/codex-bridge) 展示了将任务放入桌面会话的方式。阿序用线程、请求标识及历史偏移量匹配回执，不改桌面应用的数据库。[Antigravity Sidecar](https://antigravity.google/docs/sidecars/) 只负责桌面交接，接单后在原应用查看执行结果。
- **Mac 常驻。** 阿序通过 [SMAppService](https://developer.apple.com/documentation/servicemanagement/smappservice) 提供可选登录项。[显示器关闭与电脑睡眠是不同的设置](https://support.apple.com/zh-cn/guide/mac-help/mchle41a6ccd/mac)。要持续接收任务，Mac 需要保持唤醒、联网且用户已登录。
- **本机存储与远程推理。** 使用外部模型时，发给模型的消息和检索片段会离开 Mac。建议在调用前限定范围，默认不把原始照片、无关项目历史或凭据发送给模型。
