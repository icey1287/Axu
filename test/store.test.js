import test from 'node:test'
import assert from 'node:assert/strict'
import { fixture } from './helpers.js'

test('隔离不同空间，显式的个人偏好可共享，能检索较早的中文片段', (t) => {
  const { db } = fixture(t)
  const s = db.space(2)
  db.remember(db.space(1), '我喜欢巴赫', 'profile')
  db.remember(db.space(1), '候船厅，另一个城市。')
  const id = db.remember(s, '在码头的候船厅弹了一首夜曲')
  for (let i = 0; i < 15; i++) db.remember(s, '别处 ' + i)
  const hits = db.recall(s, '候船厅弹过什么？')
  assert.ok(hits.some((m) => m.id === id))
  assert.ok(hits.some((m) => m.body.includes('巴赫')))
  assert.ok(hits.every((m) => !m.body.includes('另一个')))
  db.editMemory(id, { body: '在港口逛花市' })
  assert.ok(!db.find(s, '候船厅').some((m) => m.id === id))
  assert.equal(db.find(s, '花市')[0].id, id)
  db.forget(id)
  assert.deepEqual(db.find(s, '花市'), [])
})

test('新对话能随时返回，异步回执固定在发起对话中', (t) => {
  const { db } = fixture(t)
  const original = db.space(1)
  db.say(original, 'user', '开始任务')
  const second = db.newThread(original)
  db.say(second, 'user', '其他问题')
  db.say(original, 'assistant', '昨天的任务完成了')
  assert.deepEqual(
    db.history(second).map((m) => m.body),
    ['其他问题'],
  )
  assert.equal(db.history(db.activate(original, 1)).at(-1).body, '昨天的任务完成了')
  assert.equal(db.newThread(original).thread, 3)
})
test('忘记会清除引用的照片与该条消息中的旧内容', (t) => {
  const { db } = fixture(t)
  const s = db.space(1)
  const pic = db.photo(Buffer.from('89504e470d0a1a0a', 'hex'))
  const message = db.say(s, 'user', '照片描述', pic)
  const id = db.remember(s, '照片描述', 'moment', pic, { source: message })
  db.forget(id)
  assert.ok(!db.history(s).some((m) => m.body.includes('照片描述')))
  assert.ok(!db.get('SELECT id FROM photos WHERE id=?', pic))
})
