import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, rmSync, writeFileSync, readFileSync, mkdirSync } from 'node:fs'
import { join } from 'node:path'
import { tmpdir } from 'node:os'
import { setTimeout as delay } from 'node:timers/promises'
import { createRuntime } from '../server/runtime.js'

const owner = 'wx:friend'
const internal =
  /\/(?:确认|取消|启用|试用|旅费|插件)|[a-f0-9]{10,}|ext-[a-z0-9]+|任务\s*\d|对话\s*\d|\/private\/|编号/i
const example = (file) =>
  readFileSync(new URL('../examples/travel-expenses/' + file, import.meta.url), 'utf8')
function conversation(t) {
  const root = mkdtempSync(join(tmpdir(), 'axu-talk-'))
  const config = {
    home: join(root, 'data'),
    plugins: join(root, 'plugins'),
    projects: join(root, 'projects'),
    backend: 'offline',
  }
  const sent = []
  const runtime = createRuntime(config, {
    runAgent: async (_, job) => {
      sent.push(job)
      return job.plugin
        ? ['```json', example('axu.json'), '```', '```js', example('index.js'), '```'].join('\n')
        : '完成'
    },
  })
  t.after(async () => {
    await runtime.close()
    rmSync(root, { recursive: true, force: true })
  })
  async function say(text, options = {}) {
    const r = await runtime.harness.submit({ via: owner, text, ...options })
    assert.doesNotMatch(r.body, internal, text + ' 的回复含内部指令或编号')
    return r
  }
  async function finish() {
    const until = Date.now() + 45000
    while (runtime.jobs.busy()) {
      assert.ok(Date.now() < until)
      await delay(40)
    }
  }
  return { ...runtime, say, finish, sent }
}

test('微信只说人话就能开发、确认、试一笔、启用、正式记账和查合计', async (t) => {
  const { say, finish, sent, db, jobs } = conversation(t)
  const request = await say('帮我做个旅行记账插件，能自动分类、查合计和撤销。')
  assert.match(request.body, /Codex Desktop/)
  assert.equal(sent.length, 0)
  await say('好，开始吧。')
  await finish()
  assert.equal(sent.length, 1)
  assert.equal(jobs.get(request.meta.job).status, 'done')
  const notice = db.history(db.space(1)).at(-1).body
  assert.match(notice, /旅行记账/)
  assert.doesNotMatch(notice, internal)
  const trial = await say('先试一笔，咖啡 18 元')
  assert.match(trial.body, /18\.00 元/)
  assert.match(trial.body, /没[有]?写入|没记入/)
  assert.equal(db.get('select count(*) n from plugin_state').n, 0)
  assert.match((await say('就用这个版本')).body, /已启用|已经启用/)
  assert.match((await say('记一笔，船票 28.5 元')).body, /交通 · 船票 28\.50 元/)
  assert.match((await say('这趟一共花了多少钱？')).body, /总额 28\.50 元/)
})

test('含糊、否定、其他入口、跨工作区和过时的同意不能派工；有两件事时按名字追问', async (t) => {
  const { say, finish, sent, jobs } = conversation(t)
  const first = await say('帮我开发一个节拍器')
  await say('好，开始吧', { via: 'wx:other' })
  await say('好，开始吧', { space: 2 })
  await say('可以开始吗？')
  await say('记下 下午逛了书店')
  await say('好')
  assert.equal(sent.length, 0)
  const next = await say('帮我开发一个调音器')
  const choose = await say('开始吧')
  assert.match(choose.body, /节拍器/)
  assert.match(choose.body, /调音器/)
  assert.equal(sent.length, 0)
  await say('先做节拍器那个')
  await finish()
  assert.equal(sent.length, 1)
  assert.equal(sent[0].id, first.meta.job)
  assert.equal(jobs.get(next.meta.job).status, 'pending')
  await say('取消调音器那个任务')
  assert.equal(jobs.get(next.meta.job).status, 'cancelled')
  assert.equal(sent.length, 1)
  const last = await say('帮我开发一个日历')
  await say('先别做了')
  assert.equal(jobs.get(last.meta.job).status, 'cancelled')
})

test('试过的版本被替换、换话题或换渠道时不能沿用之前的同意', async (t) => {
  const { say, plugins, db } = conversation(t)
  const folder = plugins.pathFor('travel-expenses')
  mkdirSync(folder, { recursive: true })
  for (const f of ['axu.json', 'index.js']) writeFileSync(join(folder, f), example(f))
  const check = await say('先试试旅行记账，船票 15 元')
  assert.match(check.body, /15\.00/)
  await say('启用吧', { via: 'mac' })
  assert.ok(!plugins.active('travel-expenses'))
  await say('试用旅行记账，咖啡 18 元')
  writeFileSync(join(folder, 'index.js'), example('index.js') + '\n// revised\n')
  assert.match((await say('启用吧')).body, /变|更新|重新/)
  assert.ok(!plugins.active('travel-expenses'))
  await say('看看旅行记账怎么用')
  const other = db.newThread(db.space(1))
  await say('就用这一版', { thread: other.thread })
  assert.ok(!plugins.active('travel-expenses'))
})

test('自然语言切换话题、临时记事、收窄上下文、管理订阅，不用查编号', async (t) => {
  const { say, db } = conversation(t)
  const created = await say('新建一个旅行工作区，叫海边两日')
  assert.equal(created.space, 4)
  await say('记下 在候船厅弹了一首夜曲')
  const visit = await say('这条记在日常，今天练琴 35 分钟 夜曲')
  assert.equal(visit.space, 1)
  assert.equal(visit.once, true)
  assert.equal((await say('看看我的工作区')).space, 4)
  assert.equal((await say('另开一个话题')).thread, 2)
  assert.equal((await say('接着聊候船厅')).thread, 1)
  assert.match((await say('接下来只看本条消息')).body, /仅本条/)
  assert.match((await say('恢复工作区记忆')).body, /工作区记忆/)
  const daily = await say('每天晚上九点告诉我这周练了多久')
  assert.match(daily.body, /21:00/)
  assert.match((await say('看看我的订阅')).body, /练琴日历/)
  await say('暂停练琴提醒')
  assert.equal(db.get('SELECT enabled FROM routines').enabled, 0)
  await say('恢复练琴提醒')
  assert.equal(db.get('SELECT enabled FROM routines').enabled, 1)
})

test('写好后回答「好」就能启用，按名字启用也不强制手动试跑', async (t) => {
  const { say, plugins, finish } = conversation(t)
  const request = await say('帮我做个旅行记账插件，自动分类。')
  await say('好')
  await finish()
  assert.ok(!plugins.active(request.meta.plugin))
  assert.match((await say('好')).body, /已启用/)
  assert.equal(plugins.active(request.meta.plugin).enabled, 1)
  await say('停用旅行记账')
  assert.equal(plugins.active(request.meta.plugin).enabled, 0)
  assert.match((await say('启用旅行记账')).body, /已启用/)
})

test('按帮助里的方式点名桌面应用，称呼、空格与中文标点都能识别，取消只有一次回音', async (t) => {
  const { say, db, sent, finish, jobs } = conversation(t)
  const codex = await say('阿序，请让 Codex 写一个节拍器。')
  assert.match(codex.body, /Codex Desktop/)
  assert.equal(jobs.get(codex.meta.job).prompt, '写一个节拍器。')
  const count = db.history(db.space(1)).length
  await say('不用了')
  assert.equal(db.history(db.space(1)).length, count + 2)
  assert.equal(jobs.get(codex.meta.job).status, 'cancelled')
  const agy = await say('交给 Antigravity 做个书签管理器')
  assert.match(agy.body, /Antigravity Desktop/)
  await say('好')
  await finish()
  assert.equal(sent.length, 1)
  assert.equal(sent[0].agent, 'agy')
  const website = await say('帮我做一个个人网站')
  assert.match(website.body, /开始吗/)
  assert.equal(sent.length, 1)
  assert.doesNotMatch(sent[0].marker, /任务\s*\d|[0-9a-f]{8}/)
})
test('手边几件小事可以直接说，回到话题、半小时练琴与看完一本书', async (t) => {
  const { say } = conversation(t)
  await say('记下，候船厅的三角钢琴')
  await say('另开一个话题')
  assert.equal((await say('回到话题「候船厅」')).thread, 1)
  assert.match((await say('今天练琴半小时，夜曲')).body, /夜曲.*30 分钟/)
  assert.match((await say('我这周练了多久？')).body, /30 分钟/)
  assert.match((await say('我想看《银河铁道之夜》')).body, /银河铁道之夜/)
  assert.match((await say('我看完了《银河铁道之夜》')).body, /看完|空的/)
  assert.doesNotMatch((await say('看看想看清单')).body, /银河铁道之夜/)
})
test('刚才的任务进度可用一句好继续，切到别的话题回来不会误派', async (t) => {
  const { say, sent, finish } = conversation(t)
  await say('帮我开发一个音乐播放器')
  await say('切到旅行手记')
  await say('切回日常')
  await say('好')
  assert.equal(sent.length, 0)
  const pending = await say('看看任务进度')
  assert.match(pending.body, /开始吗/)
  await say('好啊')
  await finish()
  assert.equal(sent.length, 1)
})
