import { test } from 'node:test'
import { codexLibrary, pianoThreads } from './fixtures/codex-history.mjs'
import assert from 'node:assert/strict'
import { mkdirSync, mkdtempSync, rmSync, writeFileSync, readFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { parseEnv } from 'node:util'
import { createController } from '../server/controller.js'
import { createRuntime } from '../server/runtime.js'
import { modelConfig } from '../server/model-settings.js'

// A real stdio peer. Wrong arguments, persistent threads, workspace access,
// inherited provider secrets and unexpected RPCs make the fixture fail closed.
function app(t, behavior = 'normal', runAgent) {
  const root = mkdtempSync(join(tmpdir(), 'axu-agent-test-'))
  if (behavior === 'history') codexLibrary(root, pianoThreads)
  const settingsFile = join(root, '.env')
  mkdirSync(join(root, 'Downloads'))
  writeFileSync(join(root, 'Downloads', '开学.md'), '记得带琵琶')
  writeFileSync(settingsFile, '')
  const binary = join(root, 'chat-agent.mjs')
  const peer = readFileSync(new URL('./fixtures/chat-peer.mjs', import.meta.url), 'utf8')
  writeFileSync(
    binary,
    '#!' + process.execPath + '\nconst behavior = ' + JSON.stringify(behavior) + '\n' + peer,
    { mode: 0o700 },
  )
  const previews = []
  let runtime
  function open() {
    const config = {
      ...modelConfig(parseEnv(readFileSync(settingsFile, 'utf8'))),
      home: join(root, 'data'),
      userHome: root,
      appFolders: [],
      projects: join(root, 'projects'),
      settingsFile,
      chatBinaries: { codex: binary, dsh: binary, agy: binary },
      codex: '/not-installed',
    }
    runtime = createRuntime(config, { runAgent, preview: (_, s) => previews.push(s) })
    return createController(runtime)
  }
  t.after(async () => {
    await runtime.close()
    rmSync(root, { recursive: true, force: true })
  })
  return {
    call: open(),
    previews,
    wechat: (text) => runtime.harness.submit({ via: 'wx:test', text }),
    restart: async () => {
      await runtime.close()
      return open()
    },
  }
}

const use = (call, backend) => call('saveModels', { backend, agentModel: '', intent: null })
const ask = (call, text, space = 1) => call('chat', { space, text })
test('没有阿序 API Key 时可选择已登录的 Codex，后台临时会话流式返回，桌面任务列表保持为空', async (t) => {
  const { call, previews } = app(t)
  const start = (await call('state')).system
  assert.equal(start.hasKey, false)
  assert.equal(start.needsSetup, true)
  const found = await call('inspectAgent', { agent: 'codex' })
  assert.equal(found.status, 'available', found.detail)
  assert.equal(found.models[0].id, 'mock-codex')
  await use(call, 'codex')
  const answer = await ask(call, '晚上好')
  assert.equal(answer.body, '收到，晚上好')
  assert.ok(previews[0]?.startsWith('收到'))
  const state = await call('state')
  assert.equal(state.system.backend, 'codex')
  assert.equal(state.system.modelReady, true)
  assert.equal(state.system.hasKey, false)
  assert.equal(state.system.needsSetup, false)
  assert.equal(state.jobs.length, 0)
})

test('从 Codex 换到 DSH、重启、改用 agy，偏好与对话延续且「仅本条」不拼接旧内容', async (t) => {
  const { call, restart } = app(t)
  await use(call, 'codex')
  await ask(call, '偏好 我喜欢巴赫')
  await ask(call, '记下 另一个工作区的私密记录', 2)
  await ask(call, '想练夜曲')
  const dsh = await call('inspectAgent', { agent: 'dsh' })
  assert.equal(dsh.models[0]?.name, '样例模型')
  await call('saveModels', { backend: 'dsh', agentModel: dsh.models[0].id, intent: null })
  const next = await restart()
  const result = await ask(next, '跟上了吗')
  assert.equal(result.body.startsWith('后台'), true, result.body)
  const data = JSON.parse(result.body.slice(2))
  assert.match(data.system, /巴赫/)
  assert.doesNotMatch(result.body, /另一个工作区/)
  assert.deepEqual(
    data.history.map((m) => m.content),
    ['想练夜曲', '收到，想练夜曲'],
  )
  await use(next, 'agy')
  await next('context', { space: 1, level: 'single' })
  const single = JSON.parse((await ask(next, '跟上了吗')).body.slice(2))
  assert.deepEqual(single.history, [])
  assert.doesNotMatch(single.system, /巴赫|夜曲|工作区「/)
  assert.equal((await next('state')).jobs.length, 0)
})

test('状态区分需要登录和额度受限，聊天无权批准工具，失败不转交其他服务', async (t) => {
  const unavailable = app(t, 'login')
  assert.equal((await unavailable.call('inspectAgent', { agent: 'codex' })).status, 'login')
  for (const [id, behavior, hint] of [
    ['codex', 'quota', /额度/],
    ['codex', 'tool', /工具/],
    ['dsh', 'blocked', /拒绝/],
  ]) {
    const { call } = app(t, behavior)
    await use(call, id)
    const a = await ask(call, '你好')
    assert.equal(a.meta.error, true)
    assert.match(a.body, hint)
    assert.equal((await call('state')).jobs.length, 0)
  }
})
test('停止发送中断，清空繁忙状态，不把部分文本放进后续上下文', async (t) => {
  const { call, previews } = app(t, 'slow')
  await use(call, 'codex')
  const response = ask(call, '待停止')
  for (let i = 0; !previews.length && i < 150; i++) await new Promise((resolve) => setTimeout(resolve, 40))
  await call('stop', { space: 1 })
  assert.match((await response).body, /停止/)
  const state = await call('state')
  assert.equal(state.busy.length, 0)
  assert.equal(state.history.at(-1).meta.error, true)
})
test('可跳过引导，微信和 Mac 共用后端，切回离线即停止发送', async (t) => {
  const { call, restart, wechat } = app(t)
  await call('skipSetup')
  const next = await restart()
  assert.equal((await next('state')).system.needsSetup, false)
  await use(next, 'codex')
  await next('testAgent', { agent: 'codex', model: '' })
  assert.equal((await next('state')).history.length, 0)
  assert.equal((await wechat('来一段夜曲')).body, '收到，来一段夜曲')
  assert.equal((await next('state')).history.at(-1).body, '收到，来一段夜曲')
  await use(next, 'offline')
  const response = await ask(next, '你好')
  assert.match(response.body, /设置 → 对话模型/)
  assert.equal((await next('state')).system.modelReady, false)
})

test('桌面默认执行器按工作区选择，聊天后端不能派工，指定任务等待确认', async (t) => {
  const { call, wechat } = app(t)
  await use(call, 'dsh')
  await call('executors', { space: 1, development: 'codex', browser: 'agy' })
  const sys = (await call('state')).system
  assert.equal(sys.backend, 'dsh')
  assert.equal(sys.browserAgent, 'agy')
  assert.equal(sys.codeAgent, 'codex')
  assert.equal((await call('state', { space: 2 })).system.browserAgent, 'codex')
  const request = await wechat('/浏览器 整理官网上的实习岗位')
  assert.match(request.body, /Antigravity Desktop/)
  assert.equal((await call('state')).jobs.length, 0)
})

test('工作区只在匹配时带上文档片段，偏好与称呼只随工作区记忆走', async (t) => {
  const { call } = app(t)
  await call('settings', { name: '小满' })
  const good = await call('doc', { space: 1, title: '读书计划', body: '只找这一条，书店暗号是橘子电车。' })
  await call('doc', { space: 1, title: '练琴计划', body: '无关资料不应出现' })
  await call('doc', { space: 2, title: '读书计划', body: '书店暗号跨区不应出现' })
  await use(call, 'dsh')
  const answer = await ask(call, '请从文档里找出“书店暗号”')
  const data = JSON.parse(answer.body.slice(2))
  assert.match(data.system, /小满/)
  assert.match(data.system, /橘子电车/)
  assert.doesNotMatch(data.system, /不应出现/)
  assert.deepEqual(answer.meta.documents, [good.id])
  await call('context', { space: 1, level: 'thread' })
  const next = await ask(call, '请从文档里找出“书店暗号”')
  assert.doesNotMatch(next.body, /小满|橘子电车|不应出现/)
  assert.deepEqual(next.meta.documents, [])
})

test('微信开发与浏览器任务分别确认，Desktop 线程按任务用途隔离，进度和结果返回原对话', async (t) => {
  const deliveries = []
  const { call, wechat } = app(t, 'normal', async (_, req, signal, report) => {
    deliveries.push(req)
    report({ event: 'prepared', threadId: req.purpose + '-thread', cursor: 0 })
    report({ event: 'queued' })
    report({ event: 'started' })
    return { status: 'done', result: '完成 ' + req.purpose }
  })
  await use(call, 'dsh')
  await call('executors', { space: 1, development: 'codex', browser: 'codex' })
  const regular = await wechat('你好')
  assert.equal(regular.body, '后台你好')
  assert.equal(deliveries.length, 0)
  for (const [text, purpose] of [
    ['帮我开发一个节拍器', 'development'],
    ['/浏览器 查阅公开资料', 'browser'],
    ['/codex 调整节拍器', 'development'],
  ]) {
    const count = deliveries.length
    const task = await wechat(text)
    assert.match(task.body, /开始吗/)
    assert.equal(deliveries.length, count)
    await wechat('好')
    let state
    for (let attempt = 0; attempt < 100; attempt++) {
      state = await call('state')
      if (state.jobs[0].status === 'done') break
      await new Promise((resolve) => setTimeout(resolve, 20))
    }
    assert.equal(state.jobs[0].status, 'done')
    assert.equal(state.jobs[0].agent, 'codex')
    assert.equal(deliveries[count].purpose, purpose)
    assert.equal(state.jobs[0].external, purpose + '-thread')
    assert.equal(state.jobs[0].phase, 'started')
    assert.ok(
      state.history.find(
        (m) => m.meta.job === task.meta.job && m.meta.background && m.body.includes('完成 ' + purpose),
      ),
    )
    assert.doesNotMatch(deliveries[count].instruction, /后台你好/)
  }
  assert.deepEqual(
    deliveries.map((d) => d.external),
    [undefined, undefined, 'development-thread'],
  )
  assert.match(deliveries[1].instruction, /只读/)
  assert.equal((await call('state')).system.backend, 'dsh')
})

test('实际执行的后台子进程不能写到临时目录外、读取阿序数据库或启动命令', async (t) => {
  const { call } = app(t, 'sandbox')
  await use(call, 'codex')
  assert.equal((await ask(call, '只有文字')).body, '收到，只有文字')
})
test('退出时也会停止连接检测，清理未完成的临时进程', async (t) => {
  const { call, restart } = app(t, 'stuck')
  const inspected = call('inspectAgent', { agent: 'codex' })
  await new Promise((r) => setTimeout(r, 200))
  await restart()
  const outcome = await Promise.race([
    inspected,
    new Promise((resolve) => {
      setTimeout(() => resolve('timeout'), 3500).unref()
    }),
  ])
  assert.equal(outcome.status, 'installed')
})

test('同一文件查询跨 App Server 和 ACP，微信和 Mac 都能在无密钥时完成两步调用', async (t) => {
  const { call, wechat, previews } = app(t, 'tools')
  for (const backend of ['codex', 'dsh', 'agy']) {
    await use(call, backend)
    const text = '帮我从下载里找开学的文件，读一下，告诉我要带什么'
    const answer = backend === 'dsh' ? await wechat(text) : await ask(call, text)
    assert.equal(answer.body, '要带琵琶。', backend + ' ' + answer.body)
    assert.deepEqual(answer.meta.actions, ['查找文件', '阅读文件'])
  }
  assert.doesNotMatch(JSON.stringify(previews), /axu_tool|findFiles|readFile/)
  const state = await call('state')
  assert.equal(state.history.length, 6)
  assert.equal(state.jobs.length, 0)
  assert.equal(state.system.hasKey, false)
})

test('微信点名近期 Codex 对话时先读真实用户发言，再由当前后端回答，不创建桌面任务', async (t) => {
  const { call, wechat } = app(t, 'history')
  await use(call, 'dsh')
  const answer = await wechat('你可以查看一下近期 codex 的聊天记录，整理出一个大概的对我的印象')
  assert.match(answer.body, /你很在意曲谱能不能直接上手练/, answer.body)
  assert.deepEqual(answer.meta.actions, ['读取 Codex 对话'])
  assert.equal(answer.meta.local, true)
  assert.equal((await call('state')).jobs.length, 0)
})
