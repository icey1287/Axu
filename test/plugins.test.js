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
      const manifest = JSON.stringify({
        api: 1,
        name: '回声',
        command: '回声',
        version: '1.0.0',
        description: '原样返回文字',
        permissions: [],
        tests: [{ input: 'abc', contains: 'abc' }],
      })
      return ['```json', manifest, '```', '```js', 'function run(i){return i.text}', '```'].join('\n')
    },
  })
  const h = createHarness({ ...ctx, jobs })
  const send = (text) => h.submit({ text, via: 'wx:demo' })
  const { meta } = await send('帮我加一个功能，把原话还给我')
  assert.equal(jobs.get(meta.job).status, 'pending')
  await send('好，开始吧')
  for (let i = 0; i < 400 && jobs.busy(); i++) await new Promise((r) => setTimeout(r, 50))
  const job = jobs.get(meta.job)
  assert.match(job.result, /项检查都通过了/)
  assert.ok(ctx.plugins.list().find((p) => p.slug === job.plugin).hash)
  assert.equal(ctx.plugins.match('/回声 hello'), null)
  await send('好，启用吧')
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

test('从 Finder 导入与导出只复制源码，重导相同包不产生副本，重名不覆盖也不授权', async (t) => {
  const { db, home, plugins, put } = setup(t)
  const { unzipSync, zipSync, strToU8 } = await import('fflate')
  const { readdirSync, symlinkSync } = await import('node:fs')
  const path = join(home, 'incoming.zip')
  const first = put("function run(i,a){a.put('x',i.text);return '值' + i.text}")
  writeFileSync(join(plugins.pathFor('demo'), '.env'), 'PRIVATE_DATA')
  await plugins.enable(first)
  await plugins.invoke('demo', db.space(1), '仅属于这台 Mac 的记录')
  const { bytes, name } = plugins.exportPackage(first)
  assert.equal(name, 'demo.zip')
  const entries = unzipSync(bytes)
  assert.deepEqual(Object.keys(entries).sort(), ['demo/axu.json', 'demo/index.js'])
  for (const buf of Object.values(entries))
    assert.doesNotMatch(Buffer.from(buf).toString(), /PRIVATE_DATA|这台 Mac/)
  writeFileSync(path, bytes)
  assert.deepEqual(plugins.importPackage(path), { slug: 'demo', hash: first, existing: true })
  entries['demo/index.js'] = strToU8("function run(){ return '值2' }")
  writeFileSync(path, zipSync(entries))
  const incoming = plugins.importPackage(path)
  assert.notEqual(incoming.slug, 'demo')
  assert.equal(incoming.existing, false)
  assert.equal(plugins.active('demo').hash, first)
  assert.equal(plugins.active(incoming.slug), undefined)
  assert.equal(plugins.importPackage(path).existing, true)
  assert.deepEqual(readdirSync(plugins.pathFor(incoming.slug)).sort(), ['axu.json', 'index.js'])
  assert.equal((await plugins.preview(incoming.hash, '')).body, '值2')
  assert.throws(() => plugins.importPackage(join(home, 'missing')))
  const linked = join(home, 'linked')
  symlinkSync(plugins.pathFor('demo'), linked)
  assert.throws(() => plugins.importPackage(linked))
  const count = plugins.list().length
  for (const extra of [
    '../x',
    'demo/../../index.js',
    'evil/index.js',
    'demo/run.sh',
    'axu.json',
    'demo/index.js',
  ]) {
    writeFileSync(
      path,
      zipSync({ ...entries, [extra]: strToU8('x'.repeat(extra === 'demo/index.js' ? 96001 : 1)) }),
    )
    assert.throws(() => plugins.importPackage(path))
    assert.equal(plugins.list().length, count)
  }
})

test('说出想法就可开发，用名字和命令改既有插件，不把用法提问当派工', async (t) => {
  const ctx = setup(t)
  const { plugins, put } = ctx
  const { pluginRequest } = await import('../server/plugin-actions.js')
  for (const q of [
    '阿序，让 Codex 给我开发一个记录咖啡的插件',
    '我希望有个功能，记录开销',
    '让Codex帮我写个碳足迹插件',
    '我想做一个提醒我买咖啡的插件',
    '我需要一个钢琴插件',
    '/开发插件 每天整理待办',
    '用codex给我写一个咖啡插件',
  ]) {
    assert.ok(pluginRequest(q)?.prompt, q)
  }
  for (const q of [
    '有没有统计开销的插件',
    '给我介绍一下插件怎么用',
    '这个功能好用吗？',
    '/codex 看看插件怎么实现',
    '我喜欢这个插件',
  ])
    assert.equal(pluginRequest(q), null, q)
  const hash = put("function run(){ return '值' }")
  const jobs = createJobs({ ...ctx, runAgent: () => assert.fail('未经确认不应派工') })
  const h = createHarness({ ...ctx, jobs })
  for (const text of [
    '给「试验」插件增加撤销',
    '/更新插件 加一 支持批量',
    '/修改插件 /加一 可以撤销',
    '更新试验插件，改用日期分组',
  ]) {
    const result = await h.submit({ text })
    assert.equal(result.meta.plugin, 'demo', result.body)
    assert.equal(jobs.get(result.meta.job).status, 'pending')
  }
  assert.match((await h.submit({ text: '/插件 加一' })).body, /独立存储/)
  assert.match((await h.submit({ text: '/更新插件 练琴 自定义' })).body, /内置插件/)
  assert.equal(plugins.byHash(hash).slug, 'demo')
  const special = await h.submit({ text: '记下 每天看了几页书，做成统计', mode: 'plugin' })
  assert.ok(special.meta.job)
  assert.equal(special.meta.memory, undefined)
  assert.equal((await h.submit({ text: '#旅行手记', mode: 'plugin' })).space, 1)
})

test('对话可以查询已启用的插件，查询不会修改插件状态、触发联网或获取其他工作区的记录', async (t) => {
  const { db, plugins, put } = setup(t)
  const hash = put(
    "function run(i,a){if(i.text==='改')a.put('x',2);if(i.text==='请求')a.page('https://example.org');return '值'+(a.get('x')||0)}",
  )
  assert.ok(!plugins.queries().some((item) => item.slug === 'demo'))
  await plugins.enable(hash)
  assert.ok(plugins.queries().some((item) => item.slug === 'demo'))
  await plugins.invoke('demo', db.space(1), '改')
  assert.equal(await plugins.query('demo', db.space(1), '查'), '值2')
  assert.equal(await plugins.query('demo', db.space(2), '查'), '值0')
  await assert.rejects(plugins.query('demo', db.space(2), '改'))
  await assert.rejects(plugins.query('demo', db.space(2), '请求'))
  assert.equal(await plugins.query('demo', db.space(2), '查'), '值0')
  plugins.disable('demo')
  await assert.rejects(plugins.query('demo', db.space(1), '查'), /没有启用/)
})
