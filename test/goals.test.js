import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, rmSync, realpathSync, existsSync, readFileSync, writeFileSync, statSync } from 'node:fs'
import { join } from 'node:path'
import { tmpdir } from 'node:os'
import { createRuntime } from '../server/runtime.js'
import { naturalAction } from '../server/language.js'
import { nextDue } from '../server/schedule.js'
import { createController } from '../server/controller.js'
import { channelFor } from '../server/weixin.js'

const at = (d, h = 9, m = 0) => +new Date(2026, 11, d, h, m)
function setup(t, model) {
  const dir = realpathSync(mkdtempSync(join(tmpdir(), 'axu-goal-')))
  const config = {
    home: join(dir, 'data'),
    plugins: join(dir, 'plugins'),
    projects: join(dir, 'projects'),
    userHome: dir,
    backend: 'api',
    key: 'mock',
  }
  const state = { time: at(14, 8), version: 1, reads: [], calls: 0 }
  const start = () => {
    const runtime = createRuntime(
      { ...config },
      {
        now: () => state.time,
        model: async (c, system, input, o) => {
          state.calls++
          return model(state, system, input, o)
        },
        read: async (c, url) => {
          state.reads.push(url)
          if (state.failed === url) throw Error('offline')
          return { url, title: '公开数据', text: '数值 ' + state.version, links: [] }
        },
      },
    )
    state.rt = runtime
    return runtime
  }
  t.after(async () => {
    await state.rt.close()
    rmSync(dir, { recursive: true, force: true })
  })
  state.rt = start()
  return {
    state,
    restart: async () => {
      await state.rt.close()
      return start()
    },
    ...state.rt,
  }
}
const source = 'https://example.org/alpha'
const target = 'https://example.org/beta'
const goal = '对比 ' + source + ' 和 ' + target + ' 的公开数值，只提醒我有变化的数据'
const readBoth = async (tools) => {
  for (const url of [source, target]) {
    const data = await tools.readWeb.execute({ url })
    assert.equal(data.error, undefined)
  }
}
test('自然语言解析工作日、指定星期、单次和间隔，不截走日常习惯', () => {
  const daily = naturalAction('工作日早上八点半检查本地文件')
  assert.equal(daily.cadence, 'weekdays')
  assert.equal(daily.clock, '08:30')
  assert.equal(nextDue('weekdays', '08:30', at(18)), at(21, 8, 30))
  assert.equal(nextDue('week3', '17:25', at(14)), at(16, 17, 25))
  assert.equal(naturalAction('每周三下午五点二十五分做一份总结').cadence, 'week3')
  assert.equal(naturalAction('每隔两小时看看消息').cadence, 'interval120')
  assert.equal(naturalAction('明天晚上七点检查账单').cadence, 'once')
  assert.equal(naturalAction('我每天早上九点出门'), undefined)
  assert.equal(naturalAction('每天晚上八点会有什么节目？'), undefined)
})
test('微信定时执行完整工具循环，跨来源，重启跨天补跑一次，重复结果静默并在原会话送达', async (t) => {
  const { state, restart, db, harness } = setup(t, async (state, system, input, { history, tools }) => {
    if (tools.schedule)
      return (
        await tools.schedule.execute({
          action: 'create',
          when: '每天早上九点',
          subject: '公开数值',
          prompt: goal,
        })
      ).text
    assert.deepEqual(history, [])
    assert.equal(input, goal)
    assert.ok(!tools.sendMessage && !tools.proposeDesktop)
    await readBoth(tools)
    await tools.trackChanges.execute({ items: [{ key: '价格', value: String(state.version) }] })
    return '本次为 ' + state.version + '，回复措辞 ' + state.calls
  })
  const wx = { user: 'wx-sample', bot: 'bot', context: 'mock' }
  const via = channelFor(wx)
  db.pref('wx.account', wx)
  const r = await harness.submit({ text: '每天早上九点' + goal, via })
  assert.ok(r.meta.goal, r.body)
  assert.equal(state.calls, 1)
  assert.equal(state.reads.length, 0)
  await harness.submit({ text: '另开一个话题', via })
  const rt = await restart()
  state.time = at(16, 15)
  await Promise.all([rt.goals.tick(), rt.goals.tick()])
  const id = r.meta.goal
  assert.equal(state.calls, 2)
  assert.equal(rt.goals.get(id).due, at(17))
  assert.deepEqual(state.reads, [source, target])
  const receipt = rt.db.get("SELECT * FROM messages WHERE json_extract(meta,'$.background')=1")
  assert.equal(receipt.thread, r.thread)
  assert.equal(rt.db.get('SELECT owner FROM outbox').owner, via)
  state.time = at(17)
  await rt.goals.tick()
  assert.equal(rt.goals.get(id).state, 'unchanged')
  assert.equal(rt.db.get('SELECT count(*) n FROM outbox').n, 1)
  state.version = 2
  state.time = at(18)
  await rt.goals.tick()
  assert.equal(rt.db.get('SELECT count(*) n FROM outbox').n, 2)
  const runs = rt.goals.history(id)
  assert.deepEqual(
    runs.map((x) => x.status),
    ['done', 'unchanged', 'done'],
  )
  assert.ok(runs[0].steps.some((s) => s.label === '阅读网页'))
  assert.doesNotMatch(JSON.stringify(runs[0].steps), /alpha|数值/)
})
test('离线时按目标关键词暂停、恢复、修改、取消，Mac 可查看历史，不同工作区不能接管', async (t) => {
  const { state, db, harness, goals, config } = setup(t, async () => '一份小结')
  config.backend = 'offline'
  const say = async (text) => harness.submit({ text, via: 'mac', space: 1 })
  const answer = await say('每天上午九点帮我整理一份上周的学习小结')
  const id = answer.meta.goal
  assert.ok(id, answer.body)
  const second = await say('每天上午九点帮我整理一份上周的学习小结')
  assert.match(second.body, /已有|已经/)
  assert.equal(db.get('SELECT count(*) n FROM goals').n, 1)
  assert.match((await say('看看我的定时任务')).body, /学习小结/)
  await say('暂停学习小结任务')
  state.time = at(14)
  await goals.tick()
  assert.equal(state.calls, 0)
  await say('把学习小结任务改到每周二下午三点')
  assert.equal(goals.get(id).cadence, 'week2')
  await say('把学习小结任务内容改成汇总学习小结，附上一句建议')
  assert.match(goals.get(id).prompt, /附上一句建议/)
  await say('恢复学习小结任务')
  assert.equal(goals.get(id).due, at(15, 15))
  await harness.submit({ text: '创建工作区学校' })
  await harness.submit({ text: '取消学习小结任务' })
  assert.equal(goals.get(id).enabled, 1)
  state.time = at(15, 15)
  config.backend = 'api'
  await goals.tick()
  config.backend = 'offline'
  assert.equal(state.calls, 1)
  const ctl = createController(state.rt)
  assert.equal((await ctl('goalHistory', { id }))[0].status, 'done')
  await say('取消学习小结任务')
  assert.equal(goals.get(id).state, 'cancelled')
  assert.equal(goals.get(id).enabled, 0)
})
test('失败退避，重启恢复同一期，单次完成后停止，不重复执行', async (t) => {
  const { state, goals, restart, db } = setup(t, async (state) => {
    if (state.calls === 1) throw Error('internal')
    return '已完成'
  })
  const id = goals.add(db.space(1), {
    cadence: 'once',
    clock: '09:00',
    due: at(14),
    prompt: '帮我想一条祝福',
  })
  state.time = at(14)
  await goals.tick()
  const g = goals.get(id)
  assert.equal(g.state, 'retry')
  assert.ok(g.retry > state.time)
  await goals.tick()
  assert.equal(state.calls, 1)
  const r = await restart()
  state.time = g.retry
  await r.goals.tick()
  assert.equal(r.goals.get(id).enabled, 0)
  assert.equal(r.goals.history(id).length, 1)
  assert.equal(r.goals.history(id)[0].attempts, 2)
  assert.equal(state.calls, 2)
})
test('运行中暂停能中断模型，晚到结果不落库、不发送，未完成的只读轮次重启后恢复', async (t) => {
  let began
  const ready = new Promise((r) => (began = r))
  const { state, goals, db, restart } = setup(t, async (state, sys, q, { signal }) => {
    if (state.calls === 1) {
      began()
      await new Promise((r) => signal.addEventListener('abort', r))
    }
    return '成功'
  })
  const id = goals.add(db.space(1), { clock: '09:00', prompt: '写一句祝福' })
  state.time = at(14)
  const p = goals.tick()
  await ready
  goals.toggle(id, false)
  await p
  assert.equal(goals.get(id).state, 'paused')
  assert.equal(db.get('SELECT count(*) n FROM messages').n, 0)
  goals.toggle(id, true)
  state.time = at(15)
  const due = goals.get(id).due
  db.run("UPDATE goals SET state='running' WHERE id=?", id)
  db.run(
    "INSERT INTO goal_runs(goal,scheduled,started,status,attempts) VALUES(?,?,?,'running',1)",
    id,
    due,
    state.time,
  )
  const r = await restart()
  await r.goals.tick()
  assert.equal(state.calls, 2)
  assert.equal(r.goals.history(id)[0].attempts, 2)
  assert.equal(r.goals.history(id)[0].status, 'done')
})
test('写入后模型失败或崩溃不会重放，未核实的写入会暂停等待用户处理', async (t) => {
  const { state, goals, db, restart, config } = setup(t, async (state, s, q, { tools }) => {
    await tools.writeFile.execute({ path: '~/Documents/成果.txt', content: '只写一遍' })
    throw Error('offline')
  })
  const id = goals.add(db.space(1), { clock: '09:00', prompt: '写入文件 ~/Documents/成果.txt' })
  state.time = at(14)
  await goals.tick()
  assert.equal(readFileSync(join(config.userHome, 'Documents/成果.txt'), 'utf8'), '只写一遍')
  assert.equal(goals.get(id).state, 'attention')
  assert.equal(goals.get(id).enabled, 0)
  const id2 = goals.add(db.space(1), { clock: '09:30', prompt: '写入文件 ~/Documents/另一个.txt' })
  db.run("UPDATE goals SET state='running' WHERE id=?", id2)
  const run = db.run(
    "INSERT INTO goal_runs(goal,scheduled,started,status,attempts) VALUES(?,?,?,'running',1)",
    id2,
    at(14, 9, 30),
    state.time,
  ).lastInsertRowid
  db.run('INSERT INTO goal_effects(run,resource,hash) VALUES(?,?,?)', run, 'file', 'pending')
  const rt = await restart()
  state.time = at(16)
  await rt.goals.tick()
  assert.equal(rt.goals.get(id2).state, 'attention')
  assert.equal(state.calls, 1)
  assert.ok(!existsSync(join(config.userHome, 'Documents/另一个.txt')))
})

test('遗漏来源时不能伪报成功，重启从本次已核对的公开页面继续', async (t) => {
  const { state, goals, db, restart } = setup(t, async (s, sys, q, { tools }) => {
    for (const url of [source, target]) await tools.readWeb.execute({ url })
    return '全都看过了'
  })
  state.failed = target
  const id = goals.add(db.space(1), { clock: '09:00', prompt: goal })
  state.time = at(14)
  await goals.tick()
  assert.equal(goals.get(id).state, 'retry')
  assert.ok(db.get('SELECT checkpoint FROM goal_runs').checkpoint.includes('数值'))
  const r = await restart()
  state.time = at(14, 9, 2)
  state.failed = null
  await r.goals.tick()
  assert.equal(state.reads.filter((url) => url === source).length, 1)
  assert.equal(r.goals.get(id).state, 'done')
  assert.equal(r.db.get('SELECT checkpoint FROM goal_runs').checkpoint, null)
})

test('把带具体时间的第一人称自述留在聊天，明确的委托才创建任务', async (t) => {
  const { harness, db } = setup(t, async (state, system, text, { tools }) => {
    if (text.startsWith('可以'))
      return (
        await tools.schedule.execute({
          action: 'create',
          when: '每天早上八点',
          subject: '官网的公告',
          prompt: '查看官网的公告',
        })
      ).text
    if (text.endsWith('好吗？'))
      return (
        await tools.schedule.execute({
          action: 'create',
          when: '明天下午三点',
          subject: '日历',
          prompt: '提醒我看看日历',
        })
      ).text
    return '收到'
  })
  for (const text of [
    '每天早上七点我都要跑步',
    '每周六晚上九点我都去游泳',
    '每隔两小时我就站起来活动一下',
    '明天上午十点我去图书馆',
    '今天早上六点我已经吃过饭了',
    '每天七点都会提前出门',
    '每天晚上九点会有什么新闻？',
  ]) {
    const result = await harness.submit({ text })
    assert.equal(result.meta.goal, undefined, text)
    assert.equal(result.meta.error, undefined, text)
  }
  assert.equal(db.get('SELECT count(*) n FROM goals').n, 0)
  assert.ok(db.find(db.space(1), '游泳').some((x) => x.kind === 'learned'))
  const created = await harness.submit({ text: '可以每天早上八点帮我查看官网的公告吗？' })
  assert.ok(created.meta.goal, created.body)
  const row = db.get('SELECT * FROM goals WHERE id=?', created.meta.goal)
  assert.equal(row.prompt, '查看官网的公告')
  assert.equal(row.clock, '08:00')
  assert.ok((await harness.submit({ text: '明天下午三点提醒我看看日历，好吗？' })).meta.goal)
})

test('后台重做相同文件只读回不改动，遇到用户的其他内容保留原件并暂停', async (t) => {
  const seen = []
  const { state, goals, db, config } = setup(t, async (s, sys, q, { tools }) => {
    seen.push(await tools.writeFile.execute({ path: '~/Documents/留档.txt', content: '每日结果' }))
    return '保存结果'
  })
  const id = goals.add(db.space(1), { clock: '09:00', prompt: '写入文件 ~/Documents/留档.txt' })
  const path = join(config.userHome, 'Documents/留档.txt')
  state.time = at(14)
  await goals.tick()
  assert.equal(goals.get(id).state, 'done')
  const initial = statSync(path, { bigint: true })
  state.time = at(15)
  await goals.tick()
  assert.equal(goals.get(id).state, 'unchanged')
  assert.equal(seen[1].unchanged, true)
  assert.equal(statSync(path, { bigint: true }).ctimeNs, initial.ctimeNs)
  writeFileSync(path, '我自己改的')
  state.time = at(16)
  await goals.tick()
  assert.equal(goals.get(id).state, 'attention')
  assert.equal(goals.get(id).enabled, 0)
  assert.equal(readFileSync(path, 'utf8'), '我自己改的')
})

test('明确只在有变化时保存，没变化不创建重复副本，不为缺少写入重试', async (t) => {
  const { state, goals, db, config } = setup(t, async (s, sys, q, { tools }) => {
    await readBoth(tools)
    const delta = await tools.trackChanges.execute({ items: [{ key: '一', value: String(s.version) }] })
    if (s.calls !== 2)
      await tools.writeFile.execute({
        path: '~/Documents/更新' + s.calls + '.md',
        content: '条目' + s.version,
      })
    return delta.count ? '条目' + s.version : '无变化'
  })
  const id = goals.add(db.space(1), {
    clock: '09:00',
    prompt: '查阅 ' + source + ' 和 ' + target + ' 的公开说明，只有变化才保存到 ~/Documents/ 里的新文件',
  })
  for (const [day, status] of [
    [14, 'done'],
    [15, 'unchanged'],
    [16, 'unchanged'],
    [17, 'done'],
  ]) {
    state.time = at(day)
    if (day === 17) state.version = 2
    await goals.tick()
    assert.equal(goals.get(id).state, status, goals.get(id).result)
    assert.equal(existsSync(join(config.userHome, 'Documents/更新' + (day - 13) + '.md')), status === 'done')
  }
  assert.equal(state.calls, 4)
  assert.equal(db.get('SELECT count(*) n FROM goal_effects').n, 2)
})
