import { createInterface } from 'node:readline'
import assert from 'node:assert/strict'
const send = (event) => console.log(JSON.stringify({ jsonrpc: '2.0', ...event }))
const notify = (method, params) => send({ method, params })
const tid = 'tmp',
  turnId = 'turn'
const args = process.argv.slice(2)
assert.equal(process.env.AXU_API_KEY, undefined)
assert.equal(process.env.OPENAI_API_KEY, undefined)
assert.ok(process.cwd().includes('axu-chat-'))
if (behavior === 'sandbox') {
  const fs = await import('node:fs')
  const path = await import('node:path')
  const { spawnSync } = await import('node:child_process')
  const root = path.dirname(import.meta.filename)
  fs.writeFileSync('private.tmp', 'isolated')
  assert.throws(() => fs.writeFileSync(path.join(root, 'outside.tmp'), 'failed'), /EPERM|EACCES/)
  assert.throws(() => fs.readFileSync(path.join(root, 'data', 'library.sqlite')), /EPERM|EACCES/)
  assert.match(spawnSync('/usr/bin/true').error?.code || '', /EPERM|EACCES/)
}
function fileQuestion(data) {
  assert.match(data.system, /findFiles/)
  const haveFile = data.system.includes('~/Downloads/开学.md')
  const content = data.system.includes('记得带琵琶')
  if (content) return '要带琵琶。'
  return JSON.stringify(
    haveFile
      ? { axu_tool: 'readFile', input: { path: '~/Downloads/开学.md' } }
      : { axu_tool: 'findFiles', input: { folder: '下载', keyword: '开学' } },
  )
}
let blockedRequest
for await (let line of createInterface({ input: process.stdin })) {
  const { method, params: p, id } = JSON.parse(line)
  const reply = (result) => send({ id, result })
  if (method === 'session/prompt' && behavior === 'blocked') {
    blockedRequest = id
    send({
      id: 123,
      method: 'session/request_permission',
      params: {
        sessionId: 'acp-one',
        options: [{ optionId: 'permit', name: 'Allow', kind: 'allow_once' }],
        toolCall: { toolCallId: 'request', title: 'Run terminal' },
      },
    })
    continue
  }
  if (id === 123 && !method) {
    assert.equal(JSON.parse(line).result.outcome.outcome, 'cancelled')
    send({ id: blockedRequest, result: { stopReason: 'end_turn' } })
    continue
  }
  if (args[0] !== 'app-server') {
    assert.ok(args.slice(0, 3).join(' ') === '--profile acp --patch' || args.join(' ') === 'acp')
    if (args[0] === '--profile') {
      assert.equal(process.env.DSH_HOME, process.cwd() + '/.dsh')
      const patch = JSON.parse((await import('node:fs')).readFileSync(args[3]))
      assert.equal(
        patch.find((p) => p.id === 'session-persistence-jsonl').config.root,
        process.cwd() + '/sessions',
      )
      for (const id of ['tool-web', 'tool-bash', 'tool-subagent', 'tool-fs'])
        assert.ok(patch.find((p) => p.id === id).disabled)
    }
    const sessionId = 'acp-one'
    if (method === 'initialize') {
      assert.deepEqual(p.clientCapabilities, {})
      reply({ protocolVersion: 1, agentCapabilities: {}, authMethods: [] })
    } else if (method === 'session/new') {
      assert.deepEqual(p.mcpServers, [])
      assert.equal(p.cwd, process.cwd())
      reply({
        sessionId,
        configOptions: [
          {
            id: 'model',
            name: '模型',
            category: 'model',
            type: 'select',
            currentValue: 'default',
            options: [{ name: '样例模型', value: '["example","small"]' }],
          },
        ],
      })
    } else if (method === 'session/set_config_option') {
      assert.equal(p.value, '["example","small"]')
      reply({ configOptions: [] })
    } else if (method === 'session/prompt') {
      const data = JSON.parse(p.prompt[0].text.split('\n').at(-1))
      if (behavior === 'history' && data.input.includes('对我的印象')) {
        const body = JSON.stringify(data)
        const evidence = body.includes('左右手分开标出指法') && body.includes('降半音给我练习')
        const irrelevant = /NEVER_INCLUDE|axu_tool|PRIVATE_TOKEN/.test(body)
        notify('session/update', {
          sessionId,
          update: {
            sessionUpdate: 'agent_message_chunk',
            content: {
              type: 'text',
              text: evidence && !irrelevant ? '你很在意曲谱能不能直接上手练。' : '没有拿到准确的记录',
            },
          },
        })
        reply({ stopReason: 'end_turn' })
        continue
      }
      const chunk = (text) =>
        notify('session/update', {
          sessionId,
          update: { sessionUpdate: 'agent_message_chunk', content: { type: 'text', text } },
        })
      if (behavior === 'tools') {
        const answer = fileQuestion(data)
        chunk(answer.slice(0, 3))
        chunk(answer.slice(3))
        reply({ stopReason: 'end_turn' })
        continue
      }
      chunk('后台')
      chunk(/跟上了吗|书店暗号/.test(data.input) ? JSON.stringify(data) : data.input)
      reply({ stopReason: 'end_turn' })
    } else if (method === 'session/cancel') break
    else throw Error('unexpected ' + method)
    continue
  }
  if (method === 'initialize') {
    if (behavior === 'stuck') continue
    assert.equal(args[0], 'app-server')
    reply({ userAgent: 'mock' })
  } else if (method === 'initialized') continue
  else if (method === 'account/read')
    reply({ account: behavior === 'login' ? null : { type: 'chatgpt' }, requiresOpenaiAuth: true })
  else if (method === 'model/list')
    reply({ data: [{ id: 'mock-codex', model: 'mock-codex', displayName: 'Example' }] })
  else if (method === 'thread/start') {
    assert.equal(p.approvalPolicy, 'never')
    assert.equal(p.sandbox, 'read-only')
    assert.deepEqual(p.environments, [])
    assert.equal(p.ephemeral, true)
    assert.equal(p.cwd, process.cwd())
    reply({
      thread: { id: tid, path: null, ephemeral: true },
      approvalPolicy: 'never',
      sandbox: { type: 'readOnly' },
    })
  } else if (method === 'turn/start') {
    assert.deepEqual(p.environments, [])
    const input = JSON.parse(p.input[0].text)
    if (behavior === 'quota') {
      send({ id, error: { code: -32001, message: 'rate limit exceeded' } })
      continue
    }
    const turn = { id: turnId, status: 'inProgress' }
    reply({ turn })
    const event = { threadId: tid, turnId, itemId: 'answer' }
    if (behavior === 'tools') {
      const answer = fileQuestion(input)
      notify('item/agentMessage/delta', { ...event, delta: answer.slice(0, 2) })
      notify('item/agentMessage/delta', { ...event, delta: answer.slice(2) })
      notify('turn/completed', { threadId: tid, turn: { ...turn, status: 'completed' } })
      continue
    }
    notify('item/agentMessage/delta', { ...event, delta: '收到，' })
    if (behavior === 'slow') continue
    if (behavior === 'tool') {
      notify('item/started', { ...event, item: { type: 'commandExecution' } })
      continue
    }
    notify('item/agentMessage/delta', { ...event, delta: input.input })
    notify('turn/completed', { threadId: tid, turn: { ...turn, status: 'completed' } })
  } else if (method === 'turn/interrupt') break
  else throw Error('unexpected ' + method)
}
