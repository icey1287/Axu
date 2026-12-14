import { config as c } from '../server/config.js'
import { decide } from '../server/decision.js'
import { complete } from '../server/model.js'
if (!c.key) throw Error('请先配置 AXU_API_KEY')
for (const [model, probe] of [
  [c.model, async () => !!(await complete(c, 'You are a helpful assistant.', '只返回 OK'))],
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
