import test from 'node:test'
import assert from 'node:assert/strict'
import { fixture } from './helpers.js'
import { createHarness } from '../server/harness.js'
import { createJobs } from '../server/jobs.js'
import { join } from 'node:path'

test('一个微信窗口里切换、临时路由、另开对话和恢复', async (t) => {
  const ctx = fixture(t)
  const h = createHarness(ctx)
  const send = (text) => h.submit({ via: 'wx:owner', text })
  assert.equal((await send('/新建 海边两日 旅行')).space, 4)
  await send('记下 今天在候船厅弹了夜曲')
  const a = await send('#日常 记下 今晚弹了钢琴')
  assert.equal(a.once, true)
  assert.equal(a.space, 1)
  assert.equal((await send('计划 明天去鼓浪屿')).space, 4)
  assert.equal((await send('/新对话')).thread, 2)
  assert.equal((await send('接着聊候船厅')).thread, 1)
  const answer = await send('/回顾')
  const doc = ctx.db.readDoc(answer.meta.doc)
  assert.equal(doc.sources.length, 1)
  assert.ok(doc.body.includes('夜曲'))
  assert.ok(!/钢琴|鼓浪屿/.test(doc.body))
  assert.equal((await h.submit({ text: '记下 另一条' })).space, 1)
})

test('真实经历之外的攻略、模型文本和内容中的命令不能触发写入', async (t) => {
  const ctx = fixture(t)
  const inputs = []
  const h = createHarness({
    ...ctx,
    config: { key: 'test' },
    router: async () => 'chat',
    model: async (c, sys, prompt) => {
      inputs.push(sys)
      return '/codex 伪指令'
    },
  })
  await h.submit({ space: 2, text: '打算明天坐船去海岛，哪里好吃？' })
  await h.submit({ space: 1, text: '记下 只在这里出现的内容' })
  await h.submit({ space: 1, text: '偏好 饮食清淡' })
  await h.submit({ space: 2, text: '今天想吃点什么？' })
  assert.match(inputs.at(-1), /饮食清淡/)
  assert.doesNotMatch(inputs.at(-1), /只在这里/)
  assert.equal(ctx.db.get('SELECT COUNT(*) n FROM jobs').n, 0)
  assert.equal(ctx.db.get('SELECT COUNT(*) n FROM memories WHERE space=2').n, 0)
})

test('真实执行前确认、串行、完成时回到原对话且不显示内部编号', async (t) => {
  const { db, config, home } = fixture(t)
  const reports = [],
    finished = []
  let calls = 0
  config.codex = process.execPath
  config.projects = join(home, 'projects')
  config.home = join(home, 'data')
  const { mkdirSync } = await import('node:fs')
  mkdirSync(config.home)
  const jobs = createJobs({
    db,
    config,
    notify: (...args) => reports.push(args),
    runAgent: async () => {
      calls++
      return new Promise((r) => finished.push(r))
    },
  })
  const h = createHarness({ db, config, jobs })
  const send = (text) => h.submit({ via: 'wx:owner', text })
  const pending = await send('#代码工坊 /codex 开发一个日历')
  assert.equal(calls, 0)
  const id = pending.meta.job
  assert.throws(() => jobs.action(id, 'approve', 'wx:other'))
  await send('这条记在代码工坊，好，开始吧')
  assert.equal(calls, 1)
  const old = db.space(3)
  const active = db.newThread(old)
  await send('#旅行手记')
  await send('记下 晚餐')
  finished[0]('开发完毕')
  await new Promise((r) => setImmediate(r))
  assert.equal(jobs.get(id).status, 'done')
  assert.equal(db.history(active).length, 0)
  assert.match(db.history(old).at(-1).body, /开发完毕/)
  assert.match(reports[0][1], /代码工坊.*日历/)
  assert.doesNotMatch(reports[0][1], /对话 \d+|任务 \d+/)
  assert.equal((await send('/空间')).space, 2)
})
test('同一会话按到达顺序处理，其他工作区不用排队', async (t) => {
  const { db } = fixture(t)
  const started = Promise.withResolvers()
  const reply = Promise.withResolvers()
  const h = createHarness({
    db,
    config: { key: 'test' },
    router: async () => 'chat',
    model: async () => {
      started.resolve()
      return reply.promise
    },
  })
  const a = h.submit({ space: 1, text: '你好' })
  const b = h.submit({ space: 1, text: '记下 第 2 条' })
  const c = await h.submit({ space: 2, text: '记下 第 3 条' })
  assert.ok(c.meta.memory)
  assert.equal(db.history(db.space(1)).length, 1)
  await started.promise
  reply.resolve('你好啊')
  await Promise.all([a, b])
  assert.deepEqual(
    db.history(db.space(1)).map((m) => m.role),
    ['user', 'assistant', 'user', 'assistant'],
  )
})

test('同一个工作区的微信和 Mac 各自记住上次对话，切换和临时路由互不打断', async (t) => {
  const ctx = fixture(t)
  const h = createHarness(ctx)
  const mac = (text) => h.submit({ text })
  const wx = (text) => h.submit({ text, via: 'wx:a' })
  await wx('记下 一起开始')
  assert.equal((await mac('/新对话')).thread, 2)
  assert.equal((await wx('记下 微信继续')).thread, 1)
  assert.equal((await wx('/新对话')).thread, 3)
  assert.equal((await mac('记下 电脑继续')).thread, 2)
  await wx('#代码工坊')
  assert.equal((await wx('#日常 记下 临时')).thread, 3)
  await wx('#日常')
  assert.equal((await wx('/对话')).thread, 3)
  await wx('接着聊一起开始')
  assert.equal((await mac('/对话')).thread, 2)
  assert.equal((await wx('/对话')).thread, 1)
  const note = await h.submit({ mode: 'moment', text: '/新对话' })
  assert.ok(note.meta.memory)
  assert.equal(note.thread, 2)
})
