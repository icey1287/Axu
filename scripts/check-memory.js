// Exercise a real conversation backend against an isolated SQLite database.
// No past conversation, real files, installed plugins or WeChat account.
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { resolve, join } from 'node:path'
import assert from 'node:assert/strict'
import { config } from '../server/config.js'
import { openStore } from '../server/store.js'
import { createHarness } from '../server/harness.js'
import { existsSync } from 'node:fs'

const home = mkdtempSync(join(tmpdir(), 'axu-recall-'))
const reader = resolve('.build/AxuCheck.app/Contents/MacOS/Axu')
const base = {
  ...config,
  home,
  reader: existsSync(reader) ? reader : undefined,
  userHome: home,
  projects: join(home, 'work'),
  router: '',
  routerKey: '',
}
let db, h
function open(backend) {
  db = openStore(home)
  db.pref('tool.mac', false)
  db.pref('tool.web', false)
  h = createHarness({ db, config: backend ? { ...base, backend, key: '', agentModel: '' } : base })
}
function close() {
  h.close()
  db.close()
}
const say = async (text, via = 'mac') => {
  const r = await h.submit({ space: 1, text, via })
  assert.ok(!r.meta?.error, r.body)
  return r
}
try {
  open()
  await say('我不吃香菜，我平时爱喝乌龙茶。最近常自己做饭。', 'wx:sample')
  assert.equal(db.get('SELECT count(*) n FROM learned').n, 2)
  close()
  open(process.argv.includes('--switch') ? 'codex' : null)
  await say('另开一个话题')
  const meal = await say('我在点午餐，需要提醒厨师避开什么？请直接说食材。')
  assert.match(meal.body, /香菜/)
  assert.equal(meal.meta.historyCount, 0)
  console.log('微信输入 → 重启 → Mac 新话题 ✓', meal.body.slice(0, 90))
  console.log('本机语义索引', db.get('SELECT count(*) n FROM vectors').n)
  await say('我现在喜欢吃香菜了。')
  await say('另开一个话题', 'wx:sample')
  const change = await say('按我平常的口味，餐厅有香菜要不要加？', 'wx:sample')
  assert.match(change.body, /喜欢|可以|加上|要加/)
  assert.doesNotMatch(change.body, /你不吃香菜|不能加|不加香菜/)
  console.log('Mac 改口 → 微信新话题 ✓', change.body.slice(0, 90))
  await say('忘掉关于香菜的记忆', 'wx:sample')
  await say('好', 'wx:sample')
  assert.equal(db.get('SELECT count(*) n FROM learned').n, 1)
  const last = await say('单独问一下，你知道我平时喜欢喝哪种茶吗？')
  assert.doesNotMatch(last.body, /你.*爱喝乌龙茶/)
  assert.deepEqual(last.meta.context, [])
  console.log('忘记和单问隔离 ✓')
} finally {
  close()
  rmSync(home, { recursive: true, force: true })
}
