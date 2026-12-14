import { config as c } from '../server/config.js'
import { decide } from '../server/decision.js'
import { complete } from '../server/model.js'
import { canChat } from '../server/model-settings.js'
import { isAgent } from '../server/chat-agents.js'
if (!canChat(c)) throw Error('请先在设置里选择主对话方式')
for (const [model, probe] of [
  [
    isAgent(c.backend) ? c.backend : c.model,
    async () => !!(await complete(c, 'You are a helpful assistant.', '只返回 OK')),
  ],
  [
    c.router,
    async () => !!(await decide(c, '你好', { chat: '日常对话', note: '笔记' })).answers?.intent?.choice,
  ],
]) {
  if (!model) continue
  try {
    if (!(await probe())) throw Error()
    console.log(model, '✓')
  } catch (e) {
    console.error(model, '连接失败', e.statusCode || e.name)
    process.exitCode = 1
  }
}
