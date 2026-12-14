import test from 'node:test'
import assert from 'node:assert/strict'
import { fixture } from './helpers.js'
import { createHarness } from '../server/harness.js'
import { createController } from '../server/controller.js'
import { contextLevel } from '../server/context.js'

function setup(t, responder) {
  const { config, db } = fixture(t)
  config.key = 'fixture'
  const calls = []
  const harness = createHarness({
    db,
    config,
    model: async (_, system, input, options) => {
      calls.push({ system, input, ...options })
      return responder ? responder(calls.at(-1)) : '好的。'
    },
  })
  const handle = createController({ db, config, harness })
  const say = (text, options = {}) => harness.submit({ text, space: 1, ...options })
  const wx = (text) => say(text, { via: 'wx:test' })
  const rows = () => db.all("SELECT * FROM memories WHERE space=1 AND kind='learned' ORDER BY id")
  return { db, say, wx, rows, handle, calls, harness }
}
test('聊天里随口提到的几件事分开记，换入口、另开话题，换个说法也能想起', async (t) => {
  const { say, wx, calls, rows, db } = setup(t)
  const r = await wx('其实我不吃香菜，我平时爱喝乌龙茶。明天吃什么好？')
  assert.equal(r.body, '好的。')
  assert.equal(rows().length, 2)
  assert.ok(rows().every((m) => !m.body.includes('明天')))
  assert.equal(calls.length, 1)
  assert.equal(db.history(db.space(1))[0].meta.via, 'wechat')
  await say('另开一个话题')
  const a = await say('帮我搭配一顿午餐')
  assert.equal(a.meta.historyCount, 0)
  assert.match(calls.at(-1).system, /香菜/)
  assert.ok(a.meta.context.includes(rows()[0].id))
  await say('来杯热饮，你会推荐什么？')
  assert.match(calls.at(-1).system, /乌龙茶/)
  await say('解释一下二分查找', { space: 3 })
  assert.doesNotMatch(calls.at(-1).system, /乌龙茶|香菜/)
  await say('另开一个话题')
  await say('解释一下二分查找')
  assert.doesNotMatch(calls.at(-1).system, /乌龙茶|香菜/)
})
test('更正只覆盖同一件事，已经过时的输入和回答不再拼入上下文，原聊天可查看', async (t) => {
  const { say, rows, db, calls } = setup(t, ({ input }) => '听到了，' + input)
  await say('我喜欢喝咖啡。')
  await say('我很喜欢咖啡！')
  assert.equal(rows().length, 1)
  const id = rows()[0].id
  await say('我现在不喝咖啡了，改喝红茶了。')
  assert.equal(rows().length, 2)
  assert.equal(rows()[0].id, id)
  assert.match(rows()[0].body, /不喝咖啡/)
  assert.match(rows()[1].body, /红茶/)
  await say('喝点什么好？')
  assert.doesNotMatch(JSON.stringify(calls.at(-1)), /我很?喜欢(喝)?咖啡/)
  assert.ok(db.history(db.space(1)).some((m) => m.body.includes('喜欢喝咖啡')))
  await say('我住在杭州，我是工程师。')
  await say('我搬到苏州了。')
  assert.ok(rows().some((m) => m.body.includes('工程师')))
  assert.ok(rows().some((m) => m.body.includes('苏州')))
  assert.equal(db.find(db.space(1), '杭州').length, 0)
})
test('不把临时情境、引用、猜测、他人、提问、凭证和模型自己说的话写成偏好', async (t) => {
  const { rows, say } = setup(t, () => '我喜欢编造用户的喜好。')
  for (const text of [
    '我今天想喝奶茶',
    '今天我喜欢这个配色',
    '我暂时不喝咖啡',
    '我妈妈喜欢吃辣',
    '假如我喜欢潜水，该怎么买装备？',
    '他说，我住在苏州。',
    '帮我翻译「我最喜欢乌龙茶」',
    '我喜欢什么音乐？',
    '我喜欢这份文档吗',
    '我可能喜欢画画',
    '我以前喜欢读诗',
    '我住在海棠路12号',
    '我习惯用密码 778899',
    '我计划明年去法国',
    '今晚我在上海出差',
    '你觉得我喜欢什么',
    '如果我喜欢花呢',
    '我喜欢你刚才那句话',
    '我喜欢下棋，别记这件事',
  ]) {
    await say(text)
    assert.equal(rows().length, 0, text)
  }
})
test('仅本条、仅本对话和主动记忆开关限制读写，显式全局偏好保持独立', async (t) => {
  const { say, db, rows, calls, wx } = setup(t)
  await wx('我喜欢乌龙茶')
  await say('单独问一下，我喜欢冰美式')
  await say('仅本对话')
  await say('我喜欢热牛奶')
  await say('仅本条')
  await say('我喜欢花茶')
  await say('恢复工作区记忆')
  assert.equal(rows().length, 1)
  await say('记住我喜欢散步')
  await say('另开一个话题')
  await say('最近有什么好喝的')
  assert.doesNotMatch(JSON.stringify(calls.at(-1)), /冰美式|热牛奶|花茶/)
  assert.match((await wx('暂停主动记忆')).body, /暂停|关闭/)
  await say('我喜欢果汁')
  await say('推荐一杯茶')
  assert.doesNotMatch(calls.at(-1).system, /乌龙茶/)
  assert.equal(rows().length, 1)
  await wx('开启主动记忆')
  await say('推荐一杯茶')
  assert.match(calls.at(-1).system, /乌龙茶/)
  assert.deepEqual(
    db.recall(db.space(3), '喝茶').map((x) => x.kind),
    ['profile'],
  )
})
test('来源、手工修改、微信自然语言忘记及取消，清理索引与后续上下文，不改写原话', async (t) => {
  const { wx, say, db, rows, handle, calls } = setup(t, ({ input }) => '知道了，' + input)
  await wx('我喜欢爵士乐，也喜欢古典乐。')
  const first = rows()[0]
  assert.equal(rows().length, 2)
  const read = await handle('readMemory', { id: first.id })
  assert.equal(read.origin, 'wechat')
  assert.equal(read.category, 'preference')
  assert.equal(read.sourceText, '我喜欢爵士乐，也喜欢古典乐。')
  await handle('memory', { id: first.id, kind: 'learned', body: '我喜欢民族音乐', at: Date.now() })
  assert.ok(db.history(db.space(1)).at(0).body.includes('爵士乐'))
  assert.equal(db.find(db.space(1), '爵士乐').length, 0)
  assert.match((await wx('你从聊天里记住了什么？')).body, /民族音乐/)
  assert.match((await wx('忘掉关于民族音乐的记忆')).body, /民族音乐/)
  await wx('算了')
  assert.equal(rows().length, 2)
  await wx('忘掉关于民族音乐的记忆')
  await say('好')
  assert.equal(rows().length, 2)
  await wx('忘掉关于民族音乐的记忆')
  assert.match((await wx('好')).body, /忘|删除/)
  assert.equal(rows().length, 1)
  await say('推荐一首乐曲')
  assert.doesNotMatch(JSON.stringify(calls.at(-1)), /爵士乐|民族音乐/)
  assert.match(calls.at(-1).system, /古典乐/)
})
test('习惯与阶段状态有时间和主题，重复出现的习惯更新，不把亲历或计划当作长期事实', async (t) => {
  const { say, rows, db, calls } = setup(t)
  await say('我一般每周三晚上去游泳。')
  await say('我最近在准备研究生考试。')
  await say('计划，下个月去看极光')
  await say('记下，下午在图书馆看完了一本书')
  assert.equal(rows().length, 2)
  const info = db.all('SELECT category FROM learned ORDER BY memory')
  assert.deepEqual(
    info.map((r) => r.category),
    ['habit', 'phase'],
  )
  await say('另开一个话题')
  await say('帮我安排一周的运动')
  assert.match(calls.at(-1).system, /游泳/)
  await say('我在忙什么？')
  assert.match(calls.at(-1).system, /研究生考试/)
  db.run('UPDATE memories SET at=at-90*86400000 WHERE id=?', rows()[1].id)
  await say('我现在在忙什么？')
  assert.doesNotMatch(calls.at(-1).system, /研究生考试/)
})
test('取消、失败和生成过程中关闭主动记忆不写长期记录', async (t) => {
  const started = Promise.withResolvers(),
    finish = Promise.withResolvers()
  const { say, rows, handle } = setup(t, async ({ input }) => {
    if (input.includes('柠檬')) throw Error()
    started.resolve()
    await finish.promise
    return '收到'
  })
  await say('我喜欢柠檬')
  assert.equal(rows().length, 0)
  const pending = say('我喜欢橘子')
  await started.promise
  await handle('learning', { space: 1, enabled: false })
  finish.resolve()
  await pending
  assert.equal(rows().length, 0)
})
test('多话题同时回答，较早的慢回复不覆盖新事实', async (t) => {
  const first = Promise.withResolvers(),
    finish = Promise.withResolvers()
  const { db, rows, say } = setup(t, async ({ input }) => {
    if (input.includes('重庆')) {
      first.resolve()
      await finish.promise
    }
    return '收到'
  })
  const old = say('我住在重庆')
  await first.promise
  db.newThread(db.space(1))
  await say('我搬到了上海')
  finish.resolve()
  await old
  assert.equal(rows().length, 1)
  assert.match(rows()[0].body, /上海/)
})

test('三天的亲历提示一种可能的习惯，保留证据链接；删除依据后撤回推测', async (t) => {
  const { db, handle, say, rows } = setup(t)
  const ids = []
  for (let i = 0; i < 3; i++) {
    const r = await say('今天又去划船了', { mode: 'moment', at: Date.now() - (2 - i) * 86400000 })
    ids.push(r.meta.memory)
  }
  const inferred = rows()[0]
  assert.ok(inferred)
  const detail = await handle('readMemory', { id: inferred.id })
  assert.equal(detail.category, 'inference')
  assert.equal(detail.evidence.length, 3)
  assert.match(detail.body, /划船/)
  db.forget(ids[0])
  assert.equal(rows().length, 0)
})
test('模型只能选择当前用户的完整自述，不能从回答、工具或未授权片段编造记忆', async (t) => {
  const { say, rows } = setup(t, async ({ tools }) => {
    assert.ok(tools.suggestMemory)
    const suggest = (quote) => tools.suggestMemory.execute({ quote, category: 'habit', subject: '书店' })
    assert.equal((await suggest('我常逛书店')).accepted, false)
    assert.equal((await suggest('去书店')).accepted, false)
    assert.equal((await suggest('一有空我就往旧书店钻')).accepted, true)
    return '下次可以逛逛独立书店。'
  })
  const result = await say('一有空我就往旧书店钻，最近有什么值得读的书？')
  assert.equal(result.meta.error, undefined)
  assert.deepEqual(
    rows().map((m) => m.body),
    ['一有空我就往旧书店钻'],
  )
})
