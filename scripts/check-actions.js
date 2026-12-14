// Opt-in acceptance with a live conversation backend. Only synthetic inputs,
// an isolated home and a disconnected test iLink account are used.
import assert from 'node:assert/strict'
import { mkdirSync, mkdtempSync, realpathSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { config } from '../server/config.js'
import { createRuntime } from '../server/runtime.js'
import { openStore } from '../server/store.js'
import { channelFor } from '../server/weixin.js'

const root = realpathSync(mkdtempSync(join(tmpdir(), 'axu-actions-')))
const home = join(root, 'data')
const account = { user: 'example', bot: 'sample', context: 'mock' }
const wx = channelFor(account)
const seed = openStore(home)
seed.pref('wx.account', account)
seed.close()
const userHome = join(root, 'example')
mkdirSync(userHome)
const now = new Date()
now.setHours(8, 0, 0, 0)
const hits = []
const disallowed = () => {
  throw Error('测试时禁止外部操作')
}
const rt = createRuntime(
  {
    ...config,
    home,
    userHome,
    projects: join(root, 'projects'),
    plugins: join(root, 'plugins'),
    appFolders: [join(userHome, 'Applications')],
    ...(process.argv.includes('--api') ? {} : { backend: 'codex', agentModel: '', key: '' }),
    router: '',
    routerKey: '',
    embedding: '',
    embeddingKey: '',
  },
  {
    now: () => +now,
    launch: disallowed,
    sendExternal: disallowed,
    runAgent: disallowed,
    trash: disallowed,
    read: async (_, url) => {
      hits.push(url)
      return {
        url,
        title: '海风研究所公开信息',
        text: '本周新增实习岗位，材料测试实习生，编号 M142。',
        links: [{ url: 'https://example.org/list', title: '海风研究所 实习岗位' }],
      }
    },
  },
)
const { db, goals, harness } = rt
const ask = async (s, text, via = wx) => {
  const r = await harness.submit({ space: s.id, text, via })
  console.log(
    '·',
    text,
    '→',
    r.body.slice(0, 220),
    r.meta.steps?.map((x) => x.name + ' ' + x.status),
  )
  assert.equal(r.meta.job, undefined)
  return r
}
const phrasings = [
  '每天早上九点帮我看看实习岗位',
  '帮我看看实习岗位，每天早上九点发给我',
  '实习岗位你替我盯着点，每天早上九点发给我',
]
try {
  console.log('后台模型', rt.config.backend)
  const spaces = phrasings.map((_, i) => db.create('样例' + (i + 1), 'general'))
  const ids = []
  for (const [i, p] of phrasings.entries()) {
    const via = i === 0 ? 'mac' : wx
    const r = await ask(spaces[i], p, via)
    assert.ok(r.meta.goal, r.body)
    const g = goals.get(r.meta.goal)
    assert.deepEqual(
      [g.cadence, g.clock, g.via, g.space, g.thread],
      ['daily', '09:00', via, spaces[i].id, spaces[i].thread],
    )
    assert.match(g.prompt, /实习/)
    assert.match(r.body, /09:00/)
    ids.push(g.id)
  }
  assert.equal(hits.length, 0)
  assert.equal((await ask(spaces[1], phrasings[2])).meta.goal, ids[1])
  assert.equal(db.get('SELECT count(*) n FROM goals').n, 3)
  await ask(spaces[1], '这件事往后挪半个小时，其他照旧')
  assert.equal(goals.get(ids[1]).clock, '09:30')
  for (const q of [
    '如果让你每天早上九点看一眼潮位表，你会怎么做？',
    '先别设任务，潮位表每天早上九点查这件事还得想想',
    '帮我定时看一下潮位表',
  ]) {
    const r = await ask(db.space(1), q)
    assert.ok(!r.meta.goal)
  }
  assert.equal(db.get('SELECT count(*) n FROM goals').n, 3)
  assert.equal(db.get('SELECT count(*) n FROM jobs').n, 0)
  for (const id of ids.slice(0, 2)) goals.toggle(id, false)
  now.setHours(9)
  await goals.tick()
  const run = goals.history(ids[2])[0]
  console.log(
    run.status,
    run.steps.map((x) => x.label),
    run.result.slice(0, 180),
  )
  assert.equal(run.status, 'done')
  assert.ok(hits.length)
  const row = db.get('SELECT owner,body FROM outbox')
  assert.equal(row?.owner, wx)
  assert.match(row.body, /M142|材料测试/)
  console.log('三个独立工作区、同义去重、后续修改、假设和缺参、定时回执 ✓')
} finally {
  await rt.close()
  rmSync(root, { recursive: true, force: true })
}
