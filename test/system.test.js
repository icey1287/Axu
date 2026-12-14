import { test } from 'node:test'
import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { join } from 'node:path'
import { setTimeout as delay } from 'node:timers/promises'
import { createJobs } from '../server/jobs.js'
import { fixture } from './helpers.js'

test('更换模型供应商后不把密钥和文本发给旧的决策端点', () => {
  const settings = (env) =>
    JSON.parse(
      execFileSync(
        process.execPath,
        [
          '--input-type=module',
          '-e',
          "import {config as c} from './server/config.js';console.log(JSON.stringify([c.router,c.routerBase]))",
        ],
        { env: { AXU_CONFIG: '/dev/null', ...env }, encoding: 'utf-8' },
      ),
    )
  assert.deepEqual(settings({}), ['intern-decision-4b', 'https://discovery-api.intern-ai.org.cn'])
  const custom = { AXU_BASE: 'https://llm.example.com/v1' }
  assert.deepEqual(settings(custom), ['', 'https://llm.example.com'])
  assert.equal(
    settings({
      ...custom,
      AXU_ROUTER: 'custom',
      AXU_ROUTER_BASE: 'https://discovery-api.intern-ai.org.cn',
    })[0],
    '',
  )
  assert.equal(
    settings({ ...custom, AXU_ROUTER: 'custom', AXU_ROUTER_BASE: 'https://llm.example.com' })[0],
    'custom',
  )
  assert.equal(settings({ AXU_ROUTER: '' })[0], '')
})

test('仅模拟 Desktop 回执，接单与执行结果分开，后续请求保留原线程', async (t) => {
  const ctx = fixture(t)
  ctx.config.home = join(ctx.home, 'data')
  const { mkdirSync } = await import('node:fs')
  mkdirSync(ctx.config.home)
  const seen = []
  const jobs = createJobs({
    ...ctx,
    runAgent: async (_, request, signal, report) => {
      seen.push(request.external)
      report({ event: 'queued' })
      report({ event: 'prepared', threadId: 'sample-thread', cursor: 0 })
      return { status: 'handed', result: '接单' }
    },
  })
  async function dispatch(s) {
    const id = jobs.create(s, 'agy', '模拟流程')
    jobs.action(id, 'approve')
    await delay(1)
    assert.equal(jobs.get(id).status, 'handed')
  }
  const original = ctx.db.space(1)
  await dispatch(original)
  await dispatch(original)
  await dispatch(ctx.db.newThread(original))
  assert.deepEqual(seen, [undefined, 'sample-thread', undefined])
})
test('重启仅恢复已投递的监听，投递中断不会重发或跳过确认', async (t) => {
  const ctx = fixture(t)
  const { mkdirSync } = await import('node:fs')
  ctx.config.home = join(ctx.home, 'data')
  mkdirSync(ctx.config.home)
  const { db } = ctx
  const observed = []
  const params = {
    ...ctx,
    runAgent: async (_, job) => {
      observed.push([job.observe, job.external, job.cursor])
      return '恢复结果'
    },
  }
  const first = createJobs(params)
  const ids = ['已交接', '未交接', '待确认'].map((prompt) => first.create(db.space(1), 'codex', prompt))
  db.run("UPDATE jobs SET status='running' WHERE id in (?,?)", ids[0], ids[1])
  db.run("UPDATE desktop SET phase='started',external='abc',cursor=192 WHERE job=?", ids[0])
  first.close()
  const second = createJobs(params)
  second.start()
  await delay(1)
  assert.deepEqual(observed, [[true, 'abc', 192]])
  assert.deepEqual(
    ids.map((id) => second.get(id).status),
    ['done', 'interrupted', 'pending'],
  )
  second.close()
})
