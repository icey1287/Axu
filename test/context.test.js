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
  for (const k of [
    'memory',
    'suggestMemory',
    'searchLocal',
    'workspace',
    'documents',
    'plugin',
    'queryPlugin',
    'topic',
  ])
    assert.equal(calls.at(-1).tools[k], undefined, k)
  assert.ok(calls.at(-1).tools.context)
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

test('流式预览只属于发起的 Mac 对话，持久化只写完成后的正文', async (t) => {
  const ctx = fixture(t)
  const events = []
  const h = createHarness({
    ...ctx,
    config: { key: 'fake' },
    router: async () => 'chat',
    preview: (...args) => events.push(args),
    model: async (c, sys, text, { onText }) => {
      onText?.('草稿' + text)
      return '正文' + text
    },
  })
  await Promise.all([
    h.submit({ space: 1, text: '第一条' }),
    h.submit({ space: 2, text: '第二条' }),
    h.submit({ space: 3, text: '微信', via: 'wx:owner' }),
  ])
  assert.deepEqual(events.sort(), [
    ['1.1', '草稿第一条'],
    ['2.1', '草稿第二条'],
  ])
  assert.equal(ctx.db.get("SELECT count(*) n FROM messages WHERE body like '草稿%'").n, 0)
  assert.equal(ctx.db.get("SELECT count(*) n FROM messages WHERE body like '正文%'").n, 3)
})
test('Markdown 和照片包保留全部亲历和原图，独立文档没有失效的图片链接', async (t) => {
  const { documentMarkdown, exportDoc } = await import('../server/export.js')
  const { unzipSync } = await import('fflate')
  const { db } = fixture(t)
  const s = db.space(2)
  const photo = Buffer.from('89504e470d0a1a0a', 'hex')
  const refs = Array.from({ length: 6 }, (_, n) =>
    db.remember(s, '当天第' + (n + 1) + '个片段', 'moment', n === 5 ? db.photo(photo) : null),
  )
  const id = db.doc(s, '行程', '沿途的光', 'recap', refs)
  const document = db.readDoc(id)
  const md = documentMarkdown(document)
  assert.match(md, /当天第6个片段/)
  assert.doesNotMatch(md, /photos\//)
  const archive = unzipSync(exportDoc(db, document))
  assert.equal(Object.keys(archive).length, 2)
  assert.deepEqual(Buffer.from(archive['photos/6.png']), photo)
  assert.match(Buffer.from(archive['journal.md']).toString(), /photos\/6.png/)
})

test('微信、Mac 流式预览和保存的回复只显示正文，原话链接留在来源卡片', async (t) => {
  const ctx = fixture(t)
  const s = ctx.db.space(1)
  const ref = ctx.db.remember(s, '在候船厅弹了夜曲', 'moment')
  const pieces = []
  const h = createHarness({
    ...ctx,
    config: { key: 'fake' },
    preview: (_, part) => pieces.push(part),
    model: async (_, sys, question, { onText }) => {
      const answer = '你在候船厅弹了夜曲 [记忆 ' + ref + ']。'
      onText?.(answer.slice(0, -2))
      return answer
    },
  })
  for (const via of ['mac', 'wx:friend']) {
    const result = await h.submit({ via, text: '我在候船厅弹了什么？' })
    assert.equal(result.body, '你在候船厅弹了夜曲。')
    assert.deepEqual(result.meta.refs, [ref])
    assert.equal(ctx.db.history(s).at(-1).body, result.body)
  }
  assert.deepEqual(pieces, ['你在候船厅弹了夜曲'])
})

test('普通聊天和指定的润色失败时直接说明问题，不拿记忆片段替答或生成另一份作品', async (t) => {
  const ctx = fixture(t)
  const { db } = ctx
  db.remember(db.space(1), '在候船厅见到了小猫')
  const h = createHarness({
    ...ctx,
    config: { key: 'fake' },
    model: async () => {
      throw Object.assign(Error(), { statusCode: 429 })
    },
  })
  const reply = await h.submit({ text: '候船厅里有什么？' })
  assert.match(reply.body, /额度/)
  assert.doesNotMatch(reply.body, /小猫/)
  const failed = await h.submit({ text: '整理回忆册', mode: 'recap', polish: true })
  assert.ok(failed.meta.error)
  assert.match(failed.body, /额度/)
  assert.equal(db.get('SELECT count(*) n FROM docs').n, 0)
  const original = await h.submit({ text: '整理回忆册', mode: 'recap' })
  assert.match(original.body, /小猫/)
  assert.equal(db.get('SELECT count(*) n FROM docs').n, 1)
})

test('上下文按完整问答裁剪，保留长文结尾和被后台通知隔开的问答，排除控制消息和撤回内容', (t) => {
  const { db } = fixture(t)
  const s = db.space(1)
  const meta = { level: 'space', channel: 'mac', local: true }
  const say = (role, text, extra) => db.say(s, role, text, null, { ...meta, ...extra })
  for (let i = 0; i < 28; i++) {
    say('user', '过去的问题' + i + '测'.repeat(900))
    say('assistant', '过去的答案' + i + '答'.repeat(900), { historyCount: 0 })
  }
  const q = say('user', '真正的问题')
  say('assistant', '通知', { background: true })
  const a = say('assistant', '开头' + '很长'.repeat(5000) + '结尾的建议', { historyCount: 0, links: [] })
  for (const extra of [
    { error: true },
    { retired: true },
    { confirmation: 'delete' },
    { mediaSource: 1 },
    { channel: 'wx:test' },
    { projectTag: 'other' },
    { level: 'single' },
  ]) {
    say('user', '不可见问题')
    say('assistant', '不可见回答', { historyCount: 0, ...extra })
  }
  say('user', '操作参数')
  say('assistant', '操作预览')
  const r = buildContext(db, s, '继续', undefined, 'space', undefined, [], { via: 'mac' })
  assert.deepEqual(r.historyIds.slice(-2), [q, a])
  assert.match(r.history.at(-1).content, /开头.*结尾的建议/s)
  assert.doesNotMatch(JSON.stringify(r.history), /不可见|通知|操作参数|操作预览/)
  assert.ok(r.history.reduce((n, m) => n + m.content.length, 0) <= 8000)
  assert.equal(r.history.length % 2, 0)
  r.history.forEach((m, i) => assert.equal(m.role, i % 2 ? 'assistant' : 'user'))
})
