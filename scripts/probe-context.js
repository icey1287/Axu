// Sends only these synthetic records to the configured model, never personal data.
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { config } from '../server/config.js'
import { openStore } from '../server/store.js'
import { createHarness } from '../server/harness.js'
import { canChat } from '../server/model-settings.js'
if (!canChat(config)) throw Error('请先在设置里选择主对话方式')
const dir = mkdtempSync(join(tmpdir(), 'axu-context-'))
const db = openStore(dir)
const h = createHarness({ config, db })
const send = async (text) => {
  const result = await h.submit({ space: 2, text })
  if (result.meta?.error) throw Error(result.body.slice(0, 80))
  return result
}
try {
  await h.submit({ space: 1, text: '偏好 我喜欢巴赫' })
  await send('记下 候船厅有架钢琴。我把那首夜曲弹完了。')
  await send('计划 明天去灯塔看日出')
  db.doc(db.space(2), '书店暗号', '书店暗号是橘子电车。')
  const answer = await send('我在候船厅弹了什么？我喜欢哪位作曲家？只回答这两个问题。')
  console.log('分层记忆', answer.body.slice(0, 180))
  const tool = await send('请从文档里找出“书店暗号”。只返回暗号。')
  console.log('文档检索', tool.body.slice(0, 90))
  const doc = await send('/文档 帮我写一份 80 字以内的海边出行清单，含防晒提醒')
  console.log('本地文档', db.readDoc(doc.meta.doc).title)
  const journal = await send('/回顾')
  const content = db.readDoc(journal.meta.doc).body
  console.log('回忆册', content.slice(0, 220))
  if (
    !answer.body.includes('夜曲') ||
    !answer.body.includes('巴赫') ||
    !tool.body.includes('橘子电车') ||
    !content.includes('夜曲') ||
    content.includes('日出') ||
    journal.body.includes('连接不上')
  )
    process.exitCode = 1
} finally {
  db.close()
  rmSync(dir, { recursive: true, force: true })
}
