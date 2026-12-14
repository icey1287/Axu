import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdirSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { fixture } from './helpers.js'
import { createPlugins } from '../server/plugins.js'
import { createHarness } from '../server/harness.js'
import { createJobs } from '../server/jobs.js'
import { createRoutines } from '../server/routines.js'

function setup(t) {
  const ctx = fixture(t)
  ctx.config.plugins = join(ctx.home, 'plugins')
  const plugins = createPlugins(ctx)
  plugins.init()
  function put(code, flags = ['state'], version = '1.0.0') {
    const folder = join(ctx.config.plugins, 'demo')
    mkdirSync(folder, { recursive: true })
    const manifest = {
      api: 1,
      name: '试验',
      command: '加一',
      version,
      description: '测试',
      permissions: flags,
      tests: [{ input: '测', contains: '值' }],
    }
    writeFileSync(join(folder, 'axu.json'), JSON.stringify(manifest))
    writeFileSync(join(folder, 'index.js'), code)
    return plugins.list().find((p) => p.slug === 'demo').hash
  }
  return { ...ctx, plugins, put }
}
test('沙箱不暴露 Node，预览无副作用，按工作区隔离，更新需新指纹并可回退', async (t) => {
  const { db, plugins, put } = setup(t)
  const h1 = put(
    "function run(i,a){a.put('x',(a.get('x')||0)+1);return '值'+a.get('x')+typeof process+typeof require+typeof fetch}",
  )
  assert.equal((await plugins.preview(h1, '')).body, '值1undefinedundefinedundefined')
  assert.equal(db.all('select * from plugin_state').length, 0)
  await plugins.enable(h1)
  const run = async (id) => (await plugins.invoke('demo', db.space(id), '')).body
  assert.match(await run(1), /值1/)
  await Promise.all([run(1), run(1)])
  assert.match(await run(1), /值4/)
  assert.match(await run(2), /值1/)
  const h2 = put("function run(){return '值99'}", [], '2.0.0')
  await assert.rejects(plugins.enable(h1))
  assert.match(await run(1), /值5/)
  await plugins.enable(h2)
  assert.equal(await run(1), '值99')
  plugins.rollback('demo')
  assert.match(await run(1), /值6/)
  plugins.disable('demo')
  await assert.rejects(run(1))
})
test('未声明能力、死循环、测试不通过均不能安装，报错回滚写入', async (t) => {
  const { db, plugins, put } = setup(t)
  await assert.rejects(plugins.enable(put("function run(i,a){a.remember('秘密');return '值'}")), /未获得/)
  await assert.rejects(plugins.enable(put('function run(){while(true){}}')))
  await assert.rejects(plugins.enable(put("function run(){return '不匹配'}")), /没有通过/)
  await plugins.enable(put("function run(i,a){a.put('x',1);if(i.text==='测')return '值';throw Error('bad')}"))
  await assert.rejects(plugins.invoke('demo', db.space(1), 'x'))
  assert.equal(db.all('select * from plugin_state').length, 0)
})
test('一句话创建开发任务，经 Desktop 按规范产出、审阅、热加载后立即可用', async (t) => {
  const ctx = setup(t)
  const { db, config, plugins } = ctx
  const { mkdtempSync, rmSync } = await import('node:fs')
  const { tmpdir } = await import('node:os')
  config.plugins = mkdtempSync(join(tmpdir(), 'axu-factory-'))
  t.after(() => rmSync(config.plugins, { recursive: true, force: true }))
  ctx.plugins = createPlugins(ctx)
  const jobs = createJobs({
    ...ctx,
    runAgent: async (bin, job, signal, report) => {
      assert.ok(job.instruction.includes('axu.json'))
      report({ event: 'prepared', threadId: 'test-id', cursor: 1 })
      report({ event: 'opened' })
      writeFileSync(
        join(job.cwd, 'axu.json'),
        JSON.stringify({
          api: 1,
          name: '回声',
          command: '回声',
          version: '1.0.0',
          description: '原样返回文字',
          permissions: [],
          tests: [{ input: 'abc', contains: 'abc' }],
        }),
      )
      writeFileSync(join(job.cwd, 'index.js'), 'function run(i){return i.text}')
      return '已交付'
    },
  })
  const h = createHarness({ ...ctx, jobs })
  const send = (text) => h.submit({ text, via: 'wx:demo' })
  const { meta } = await send('帮我加一个功能，把原话还给我')
  assert.equal(jobs.get(meta.job).status, 'pending')
  await send('/确认 ' + meta.job)
  for (let i = 0; i < 60 && jobs.busy(); i++) await new Promise((r) => setTimeout(r, 50))
  const job = jobs.get(meta.job)
  assert.match(job.result, /试跑检查/)
  const hash = ctx.plugins.list().find((p) => p.slug === job.plugin).hash
  assert.equal(ctx.plugins.match('/回声 hello'), null)
  await send('/启用 ' + hash.slice(0, 12))
  assert.equal((await send('/回声 hello')).body, 'hello')
  assert.ok(plugins)
})
test('定时插件仅执行一次，禁用后自动挂起，后台结果落回原对话', async (t) => {
  const ctx = setup(t)
  const { db, plugins } = ctx
  const routines = createRoutines(ctx)
  const s = db.space(1)
  routines.add(s, { slug: 'practice', clock: '09:00', text: '本周' })
  const other = db.newThread(s)
  await routines.tick(new Date(2026, 5, 1, 10).getTime())
  await routines.tick(new Date(2026, 5, 1, 15).getTime())
  plugins.disable('practice')
  await routines.tick(new Date(2026, 5, 2, 15).getTime())
  assert.equal(db.history(s).length, 1)
  assert.equal(db.history(other).length, 0)
})
