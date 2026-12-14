import test from 'node:test'
import assert from 'node:assert/strict'
import { fixture } from './helpers.js'
import { createHarness } from '../server/harness.js'
import { buildContext, contextLevel } from '../server/context.js'
import { createController } from '../server/controller.js'

test('对话上下文分档，单问不进后续上下文，降低范围后没有记忆、检索或工作区名', async (t) => {
  const ctx = fixture(t)
  const { db } = ctx
  const calls = []
  let routed = 0
  const h = createHarness({
    ...ctx,
    config: { key: 'fake' },
    router: async () => {
      routed++
      return 'chat'
    },
    model: async (c, system, text, options) => {
      calls.push({ system, text, ...options })
      return '答复' + text
    },
  })
  const ask = (text) => h.submit({ text, space: 2 })
  await ask('偏好 我喜欢巴赫')
  await ask('记下 码头见到一条船')
  const full = await ask('介绍下巴赫')
  assert.equal(full.meta.context.length, 2)
  assert.ok(calls.at(-1).tools.searchLocal)
  assert.match(calls.at(-1).system, /码头/)
  const single = await ask('/单问 紫色水杯')
  assert.equal(single.meta.level, 'single')
  assert.equal(calls.at(-1).text, '紫色水杯')
  assert.equal(calls.at(-1).tools, undefined)
  assert.deepEqual(calls.at(-1).history, [])
  assert.doesNotMatch(calls.at(-1).system, /巴赫|码头|旅行手记/)
  assert.equal(contextLevel(db, db.space(2)), 'space')
  await ask('接着说')
  assert.equal(calls.at(-1).history.length, 2)
  assert.doesNotMatch(JSON.stringify(calls.at(-1).history), /紫色水杯/)
  await ask('/上下文 仅本对话')
  await ask('关于水母')
  assert.equal(calls.at(-1).history.length, 0)
  assert.equal(calls.at(-1).tools, undefined)
  assert.doesNotMatch(calls.at(-1).system, /巴赫|码头|旅行手记/)
  const follow = await ask('接着告诉我')
  assert.equal(follow.meta.historyCount, 2)
  assert.deepEqual(
    calls.at(-1).history.map((m) => m.content),
    ['关于水母', '答复关于水母'],
  )
  await ask('/上下文 仅本条')
  const count = routed
  await ask('今天吃了土笋冻')
  await ask('帮我加一个功能，测试')
  assert.equal(routed, count)
  assert.deepEqual(calls.at(-1).history, [])
  assert.equal(db.get('SELECT count(*) n FROM memories').n, 2)
  assert.equal(db.get('SELECT count(*) n FROM jobs').n, 0)
  const other = db.newThread(db.space(2))
  assert.equal(contextLevel(db, other), 'space')
  assert.equal(contextLevel(db, db.thread(other, 1)), 'single')
})
test('记忆依据与真正传入的片段一致，长条目受预算约束，文档工具记录来源', async (t) => {
  const ctx = fixture(t)
  const { db } = ctx
  const s = db.space(1)
  for (let i = 0; i < 17; i++)
    db.remember(s, '日落' + String(i) + '晚'.repeat(640), i < 8 ? 'profile' : 'moment')
  const context = buildContext(db, s, '日落')
  assert(context.memories.length < 17 && context.memories.length > 1)
  assert.equal(context.memories.length, [...context.system.matchAll(/\[记忆 /g)].length)
  assert.ok(context.system.length < 5000)
  const id = db.doc(s, '植物图鉴', '叶子是青色')
  db.doc(db.space(2), '植物图鉴', '其他空间')
  const h = createHarness({
    ...ctx,
    config: { key: 'fake' },
    router: async () => 'chat',
    model: async (c, sys, request, { tools }) => {
      const hit = await tools.searchLocal.execute({ keyword: '植物图鉴' })
      assert.deepEqual(hit.docs, ['植物图鉴\n叶子是青色'])
      return '青色 [记忆 9876]'
    },
  })
  const result = await h.submit({ text: '叶子是什么颜色？' })
  assert.deepEqual(result.meta.documents, [id])
  assert.deepEqual(result.meta.refs, [])
})
test('把原话保存为可编辑偏好，拒绝模型生成内容和跨工作区错误引用', async (t) => {
  const ctx = fixture(t)
  const { db } = ctx
  const handle = createController(ctx)
  const s = db.space(1)
  const id = db.say(s, 'user', '我平时喜欢弹钢琴')
  const other = db.say(s, 'assistant', '我替你做个决定')
  const save = (message, space = 1) =>
    handle('rememberMessage', { id: message, kind: 'profile', space, thread: 1 })
  assert.equal(db.recall(db.space(2), '钢琴').length, 0)
  await assert.rejects(save(other))
  await assert.rejects(save(id, 2))
  const ref = await save(id)
  assert.equal(db.recall(db.space(2), '钢琴')[0].id, ref.id)
  assert.equal(db.history(s).length, 2)
  await assert.rejects(save(id))
  db.forget(ref.id)
  assert.equal(db.recall(db.space(2), '钢琴').length, 0)
  await assert.rejects(save(id))
})
