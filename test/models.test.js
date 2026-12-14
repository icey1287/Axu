import { test } from 'node:test'
import assert from 'node:assert/strict'
import { existsSync, mkdtempSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { parseEnv } from 'node:util'
import { createController } from '../server/controller.js'
import { createRuntime } from '../server/runtime.js'
import { modelConfig } from '../server/model-settings.js'

function desktop(t, initial = '', preview) {
  const folder = mkdtempSync(join(tmpdir(), 'axu-models-'))
  const settingsFile = join(folder, '.env')
  if (initial) writeFileSync(settingsFile, initial)
  let runtime
  function open() {
    const env = existsSync(settingsFile) ? parseEnv(readFileSync(settingsFile, 'utf8')) : {}
    runtime = createRuntime(
      {
        ...modelConfig(env),
        settingsFile,
        home: join(folder, 'data'),
        plugins: join(folder, 'plugins'),
        projects: join(folder, 'projects'),
      },
      { preview },
    )
    return createController(runtime)
  }
  t.after(async () => {
    await runtime.close()
    rmSync(folder, { recursive: true, force: true })
  })
  return {
    settingsFile,
    call: open(),
    restart: async () => {
      await runtime.close()
      return open()
    },
  }
}
const main = { base: 'https://chat.example/v1', model: 'team/sonata-1:fast', key: 'demo-chat+/=' }
const intent = { base: 'https://intent.example', model: 'intent-1', key: 'demo-intent' }
test('原生设置保存后立即生效，重启仍可用，状态不带密钥且保留其他设置', async (t) => {
  const { call, restart, settingsFile } = desktop(
    t,
    '# keep\nAXU_PROJECTS="/a b"\n export AXU_API_KEY = "old-value"\n',
  )
  await call('saveModels', { chat: { ...main, base: main.base + '/' }, intent })
  const check = async (send) => {
    const { system } = await send('state')
    assert.equal(system.base, main.base)
    assert.equal(system.model, main.model)
    assert.equal(system.modelReady, true)
    assert.equal(system.hasKey, true)
    assert.equal(system.router, intent.model)
    assert.equal(system.routerBase, intent.base)
    assert.equal(system.hasRouterKey, true)
    assert.doesNotMatch(JSON.stringify(system), /demo-chat|demo-intent|old-value/)
  }
  await check(call)
  assert.equal(statSync(settingsFile).mode & 0o777, 0o600)
  const saved = readFileSync(settingsFile, 'utf8')
  assert.match(saved, /# keep/)
  assert.doesNotMatch(saved, /old-value/)
  assert.equal(parseEnv(saved).AXU_PROJECTS, '/a b')
  const next = await restart()
  await check(next)
  await next('saveModels', { chat: { model: 'sonata-2', base: main.base }, intent: null })
  const state = await (await restart())('state')
  assert.equal(state.system.router, '')
  assert.equal(state.system.modelReady, true)
  assert.equal(state.system.model, 'sonata-2')
})

import { createServer } from 'node:http'
import { once } from 'node:events'
async function service(t, respond) {
  const calls = []
  const server = createServer(async (req, res) => {
    const chunks = []
    for await (const chunk of req) chunks.push(chunk)
    const request = {
      path: req.url,
      auth: req.headers.authorization,
      body: chunks.length ? JSON.parse(Buffer.concat(chunks)) : {},
    }
    calls.push(request)
    const result = respond(request, res)
    if (res.headersSent) return
    res.setHeader('Content-Type', 'application/json')
    res.end(JSON.stringify(result))
  })
  server.listen(0, '127.0.0.1')
  await once(server, 'listening')
  t.after(() => {
    server.close()
    server.closeAllConnections()
  })
  return { base: 'http://127.0.0.1:' + server.address().port, calls }
}
const reply = {
  choices: [{ index: 0, finish_reason: 'stop', message: { role: 'assistant', content: '夜曲' } }],
}
test('尚未保存即可获取模型、测试选定模型，不向测试请求发送聊天内容，不泄露密钥', async (t) => {
  const { call, settingsFile } = desktop(t)
  const svc = await service(t, ({ path }) =>
    path.endsWith('models')
      ? { data: [{ id: 'sol' }, { id: 'sol' }, null, { id: 'a\nb' }, { id: 'luna' }] }
      : reply,
  )
  await call('chat', { space: 1, text: '记下 之前的私密内容' })
  const draft = { base: svc.base + '/v1', model: '', key: 'dummy-voice' }
  const models = await call('listModels', draft)
  assert.deepEqual(models.models, ['sol', 'luna'])
  await call('testModel', { target: 'chat', connection: { ...draft, model: 'sol' } })
  assert.deepEqual(
    svc.calls.map((x) => x.path),
    ['/v1/models', '/v1/chat/completions'],
  )
  assert.equal(svc.calls[1].auth, 'Bearer dummy-voice')
  assert.equal(svc.calls[1].body.model, 'sol')
  assert.doesNotMatch(JSON.stringify(svc.calls[1].body), /私密|dummy-voice/)
  assert.equal(existsSync(settingsFile), false)
  assert.equal((await call('state')).system.hasKey, false)
})

test('切换服务地址、端口或 API 路径时不沿用密钥，禁止重定向，验证失败不覆盖配置', async (t) => {
  const { call, settingsFile } = desktop(t)
  const other = await service(t, () => reply)
  const origin = await service(t, (_, res) => {
    res.statusCode = 307
    res.setHeader('location', other.base + '/models')
    return {}
  })
  const chat = { ...main, base: origin.base + '/v1' }
  await call('saveModels', { chat, intent })
  const before = readFileSync(settingsFile)
  for (const base of [
    'https://other.example/v1',
    'https://chat.example/v2',
    'http://example.com',
    'https://user:key@example.com',
    'https://chat.example/?key=no',
    'https://example.com#q',
  ]) {
    await assert.rejects(call('saveModels', { chat: { base, model: 'a' }, intent: null }))
  }
  await assert.rejects(call('saveModels', { chat, intent: { base: other.base, model: 'a' } }))
  for (const base of [origin.base + '/v2', other.base]) {
    await assert.rejects(call('listModels', { base, model: '' }), /API Key/)
  }
  await assert.rejects(call('listModels', { base: chat.base, model: '' }))
  await assert.rejects(call('testModel', { target: 'chat', connection: { base: chat.base, model: 'a' } }))
  assert.equal(other.calls.length, 0)
  assert.equal(origin.calls.length, 2)
  assert.deepEqual(readFileSync(settingsFile), before)
})
test('本地无密钥对话、意图服务单独鉴权且掉线不影响聊天，停用后不再向意图服务发送文字', async (t) => {
  const { call, restart } = desktop(t)
  const api = await service(t, () => reply)
  const route = await service(t, ({ body }, res) => {
    if (body.state === '你好') return { answers: { intent: { choice: 'chat', probabilities: { chat: 1 } } } }
    res.statusCode = 401
    return { error: 'do not echo' }
  })
  const chat = { base: api.base + '/v1', key: '', model: 'local' }
  const one = { ...intent, base: route.base + '/v1/systemone' }
  await call('testModel', { target: 'intent', connection: one })
  await call('saveModels', { chat, intent: one })
  const ask = (fn, text) => fn('chat', { space: 1, text })
  assert.equal((await ask(call, '弹一首什么曲子好呢？')).body, '夜曲')
  assert.equal(route.calls.at(-1).auth, 'Bearer demo-intent')
  assert.equal(route.calls.at(-1).path, '/v1/systemone')
  assert.equal(api.calls[0].auth, undefined)
  await ask(call, '记下 旅途第一天')
  assert.equal(route.calls.length, 2)
  await call('saveModels', { chat, intent: null })
  const next = await restart()
  assert.equal((await ask(next, '然后呢？')).body, '夜曲')
  assert.equal(route.calls.length, 2)
  assert.equal(api.calls.length, 2)
  await next('clearModels')
  const state = await (await restart())('state')
  assert.equal(state.system.modelReady, false)
  assert.equal(state.system.hasRouterKey, false)
})

test('环境变量切换地址不继承文件里的凭据，无效地址或后端不会转发给其他服务', () => {
  const stored = {
    AXU_BASE: main.base,
    AXU_MODEL: main.model,
    AXU_API_KEY: main.key,
    AXU_ROUTER_ENABLED: 'true',
    AXU_ROUTER_BASE: intent.base,
    AXU_ROUTER_KEY: intent.key,
    AXU_ROUTER: intent.model,
  }
  const changed = modelConfig(stored, {
    AXU_BASE: 'https://other.example/v1',
    AXU_ROUTER_BASE: 'https://other.example',
  })
  assert.equal(changed.key, '')
  assert.equal(changed.routerKey, '')
  assert.equal(changed.backend, 'offline')
  assert.equal(modelConfig(stored, { AXU_BASE: main.base + '/' }).key, main.key)
  assert.equal(
    modelConfig(stored, { AXU_BASE: 'https://other.example/v1', AXU_API_KEY: 'new-key' }).key,
    'new-key',
  )
  assert.equal(modelConfig({ ...stored, AXU_CHAT_BACKEND: 'missing' }).backend, 'offline')
  assert.equal(modelConfig({ ...stored, AXU_CHAT_BACKEND: 'local' }).backend, 'offline')
  assert.equal(modelConfig({ ...stored, AXU_BASE: 'invalid' }).key, '')
  assert.equal(modelConfig({ ...stored, AXU_MODEL: '' }).backend, 'offline')
})

test('独立意图判断需要显式开启和专用密钥，即便服务地址相同也不会复用聊天密钥', () => {
  const env = {
    AXU_BASE: main.base,
    AXU_API_KEY: main.key,
    AXU_ROUTER_BASE: main.base,
    AXU_ROUTER: intent.model,
  }
  const enabled = { ...env, AXU_ROUTER_ENABLED: 'true' }
  assert.equal(modelConfig(enabled).routerKey, '')
  assert.equal(modelConfig(enabled).router, '')
  assert.equal(modelConfig({ ...env, AXU_ROUTER_KEY: intent.key }).router, '')
  const ready = modelConfig({ ...enabled, AXU_ROUTER_KEY: intent.key })
  assert.equal(ready.router, intent.model)
  assert.equal(ready.routerKey, intent.key)
})

test('本地模型获取列表、测试与保存都会检查本机地址', async (t) => {
  const { call } = desktop(t)
  const connection = { ...main, localOnly: true }
  for (const [method, options] of [
    ['listModels', connection],
    ['testModel', { target: 'chat', connection }],
    ['saveModels', { backend: 'local', chat: connection, intent: null }],
  ]) {
    await assert.rejects(call(method, options), /本机回环地址/)
  }
})
test('本地模型支持简单聊天接口与流式响应，模型无需理解工具协议', async (t) => {
  const pieces = []
  const { call } = desktop(t, '', (_, part) => pieces.push(part))
  const svc = await service(t, ({ body }, res) => {
    if (!body.stream || body.tools) {
      res.statusCode = 400
      return {}
    }
    res.setHeader('Content-Type', 'text/event-stream')
    for (const content of ['春天', '来了'])
      res.write('data: ' + JSON.stringify({ choices: [{ index: 0, delta: { content } }] }) + '\n\n')
    res.write(
      'data: ' + JSON.stringify({ choices: [{ index: 0, delta: {}, finish_reason: 'stop' }] }) + '\n\n',
    )
    res.end('data: [DONE]\n\n')
  })
  await call('saveModels', {
    backend: 'local',
    chat: { base: svc.base + '/v1', model: 'local', key: '', localOnly: true },
    intent: null,
  })
  const reply = await call('chat', { space: 1, text: '你好' })
  assert.equal(pieces[0], '春天')
  assert.equal(reply.body, '春天来了')
  assert.equal(svc.calls.length, 1)
})

test('从双密钥 API 切到本地后立即清除主密钥并停止意图判断', async (t) => {
  const { call, restart, settingsFile } = desktop(t)
  await call('saveModels', { backend: 'api', chat: main, intent })
  await call('saveModels', {
    backend: 'local',
    chat: { base: 'http://localhost:11434/v1', key: '', model: 'local-model' },
    intent: null,
  })
  for (const system of [(await call('state')).system, (await (await restart())('state')).system]) {
    assert.equal(system.backend, 'local')
    assert.equal(system.hasKey, false)
    assert.equal(system.router, '')
  }
  assert.doesNotMatch(readFileSync(settingsFile, 'utf8'), /demo-chat/)
})
