import { spawn } from 'node:child_process'
import { mkdtempSync, mkdirSync, rmSync, writeFileSync, readFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve as absolute } from 'node:path'
import { createInterface } from 'node:readline'
import { once } from 'node:events'
import assert from 'node:assert/strict'

const online = process.argv.includes('--model')
const account = process.argv.includes('--account')
assert(!online || !account, '请分开测试 API 与已有 Agent')
const web = process.argv.includes('--web')
const entry = process.argv.slice(2).find((p) => !p.startsWith('--')) || 'server/main.js'
const dir = mkdtempSync(join(tmpdir(), 'axu-pipe-'))
const fixture = join(dir, 'chat.mjs')
if (!online && !account)
  writeFileSync(
    fixture,
    "#!/usr/bin/env node\nconst behavior='normal'\n" +
      readFileSync(new URL('../test/fixtures/chat-peer.mjs', import.meta.url), 'utf8'),
    { mode: 0o700 },
  )
const child = spawn(process.execPath, [entry], {
  env: {
    HOME: account ? process.env.HOME : dir,
    PATH: process.env.PATH,
    AXU_CONFIG: online ? process.env.AXU_CONFIG || absolute('.env') : join(dir, 'no-settings'),
    AXU_PLUGINS: join(dir, 'Plugins'),
    AXU_PROJECTS: join(dir, 'Projects'),
    AXU_HOME: join(dir, 'data'),
    ...(account
      ? {}
      : !online
        ? { AXU_CHAT_CODEX: fixture, AXU_CHAT_DSH: fixture, AXU_CHAT_AGY: join(dir, 'missing') }
        : process.env.AXU_API_KEY
          ? { AXU_API_KEY: process.env.AXU_API_KEY }
          : {}),
  },
  stdio: ['pipe', 'pipe', 'inherit'],
})
const lines = createInterface({ input: child.stdout })
const { promise, resolve, reject } = Promise.withResolvers()
const waiting = new Map()
const exit = once(child, 'exit')
const timeout = setTimeout(
  () => {
    child.kill()
    process.exitCode = 1
  },
  online || web || account ? 170000 : 90000,
)
let next = 0
let previews = 0
lines.on('line', (raw) => {
  const m = JSON.parse(raw)
  if (m.event === 'ready') resolve()
  else if (m.event === 'preview') {
    assert.equal(m.key, '2.1')
    if (m.partial) previews++
  } else if (m.id) {
    const cb = waiting.get(m.id)
    waiting.delete(m.id)
    if (m.error) cb.reject(Error(m.error))
    else cb.resolve(m.result)
  }
})
child.on('exit', () => {
  reject(Error('启动失败'))
  for (const pending of waiting.values()) pending.reject(Error('辅助进程提前退出'))
})
const call = (method, params = {}) => {
  const cb = Promise.withResolvers()
  const id = ++next
  waiting.set(id, cb)
  child.stdin.write(JSON.stringify({ id, method, params }) + '\n')
  return cb.promise
}
try {
  await promise
  const first = await call('state')
  assert.equal(first.space.id, 1)
  assert.equal(first.system.modelReady, online)
  assert(!first.plugins.some((p) => p.manifest?.converter))
  if (account) {
    assert(first.system.needsSetup && !first.system.hasKey && !first.system.router)
    const codex = await call('inspectAgent', { agent: 'codex' })
    assert.equal(codex.status, 'available', codex.detail || '请先在 Codex 中登录')
    await call('saveModels', { backend: 'codex', intent: null })
    const response = await call('chat', { space: 2, text: '连接检查。请只回复 AXU_OK，不要附加其他文字。' })
    assert(!response.meta.error, response.meta.error ? response.body : '')
    assert.ok(response.body.includes('AXU_OK') && previews > 0)
    const actual = await call('state', { space: 2 })
    assert.equal(actual.history.length, 2)
    assert.equal(actual.jobs.length, 0)
    assert.equal(actual.system.hasKey, false)
    await call('clearModels')
    console.log('Codex 已登录 ✓  无 Axu 密钥 ✓  收到流式回复 ✓  两条本地记录 ✓  无桌面任务 ✓')
  } else if (!online) {
    assert(!first.system.hasKey && first.system.needsSetup && !first.system.router)
    const agents = await call('agentList')
    assert.equal(agents.agents.find((a) => a.id === 'agy').status, 'missing')
    assert.equal((await call('inspectAgent', { agent: 'codex' })).status, 'available')
    await call('saveModels', { backend: 'codex', intent: null })
    assert.equal((await call('chat', { space: 2, text: '你好' })).body, '收到，你好')
    const acp = await call('inspectAgent', { agent: 'dsh' })
    assert.ok(acp.models[0]?.id, acp.detail)
    await call('saveModels', { backend: 'dsh', agentModel: acp.models[0].id, intent: null })
    const resumed = await call('chat', { space: 2, text: '跟上了吗' })
    assert.match(resumed.body, /收到，你好/)
    assert.equal((await call('state')).jobs.length, 0)
    assert.ok(previews > 0)
    const query = (text) => call('chat', { space: 2, text })
    assert.equal(first.system.terminal, true)
    mkdirSync(join(dir, 'Documents'), { recursive: true })
    writeFileSync(join(dir, 'Documents', '练习时间.csv'), '17\n24\n10\n')
    const generated = await query('验证本机操作')
    assert.deepEqual(generated.meta.actions, ['运行终端', '新建文件'], generated.body)
    const note = join(dir, 'Documents', '核对.txt')
    assert.equal(readFileSync(note, 'utf8'), '合计 51')
    const edit = await query('验证覆盖预览')
    assert.equal(edit.meta.confirmation, 'overwrite', edit.body)
    assert.equal(readFileSync(note, 'utf8'), '合计 51')
    assert.match((await query('好')).body, /已更新/)
    assert.equal(readFileSync(note, 'utf8'), '合计 51 分钟')
    const deletion = await query('删掉这份核对')
    assert.equal(deletion.meta.confirmation, 'delete', deletion.body)
    assert.match((await query('先别删了')).body, /取消/)
    assert.equal(readFileSync(note, 'utf8'), '合计 51 分钟')
    assert.equal((await call('state')).jobs.length, 0)
    console.log('后台终端 ✓  新建与覆盖 ✓  取消删除 ✓')
    await call('clearModels')
    console.log('首次设置 ✓  无密钥后台对话 ✓  切换后端与临时会话 ✓')
  }
  const ask = (text) => call('chat', { space: 2, text })
  if (!account) {
    // This process has an isolated HOME. Never use a signed-in user's real files.
    const downloads = join(dir, 'Downloads')
    mkdirSync(downloads, { recursive: true })
    writeFileSync(join(downloads, '排练时间.txt'), '周二早上十点，在小礼堂。')
    const found = await ask('帮我看看下载文件夹里的文件')
    assert.equal(found.meta.files?.[0].name, '排练时间.txt', found.body.slice(0, 80))
    const excerpt = await ask('读一下第一份')
    assert.match(excerpt.body, /周二早上十点/)
    assert.deepEqual(excerpt.meta.actions, ['阅读文件'])
    await call('tool', { key: 'mac', enabled: false })
    assert.match((await ask('看看电脑配置')).body, /本机访问已关闭/)
    await call('tool', { key: 'mac', enabled: true })
    console.log('本机文件 ✓  连续追问 ✓  工具开关 ✓')
  }
  const reply = await ask('今天练琴 20 分钟 音阶')
  assert.match(reply.body, /20 分钟/)
  const event = await ask('记下 在候船厅弹了夜曲')
  assert(event.meta.memory)
  const book = await ask('把这次旅行整理成一本回忆册')
  const zip = await call('exportDoc', { id: book.meta.doc, zip: true })
  assert.equal(Buffer.from(zip.base64, 'base64').subarray(0, 2).toString(), 'PK')
  assert.deepEqual((await call('state', { space: 1 })).memories, [])
  console.log('本机管道 ✓  工作区 ✓  沙箱插件 ✓  图文手记 ✓')
  if (online) {
    await call('chat', { space: 1, text: '偏好 我喜欢巴赫' })
    const res = await ask('我在候船厅弹了什么？我喜欢哪位作曲家？限两句话。')
    assert(!res.meta.error, '模型对话没有正常返回。' + res.body.slice(0, 95))
    assert(res.body.includes('夜曲') && res.body.includes('巴赫'), '未找回指定的两段记忆')
    const saved = await call('doc', { space: 2, title: '书店暗号', body: '书店暗号是橘子电车。' })
    const found = await ask('请搜索“书店暗号”这四个字，用找到的文档回答暗号。')
    assert(saved.id && found.body.includes('橘子电车'), '未从本区文档检索到指定内容')
    assert(previews > 0, '模型没有返回流式消息')
    console.log('流式对话 ✓  跨区偏好 ✓  本机文档检索 ✓')
  }
  if (web) {
    const result = await ask('你现在能联网吗？')
    assert.match(
      result.meta.links?.[0]?.url || '',
      /^https:\/\/(?:www\.swift\.org|example\.com)\//,
      result.body.slice(0, 100),
    )
    const page = await ask('帮我读一下 ' + result.meta.links[0].url)
    assert.ok(!page.meta.error && page.meta.actions?.includes('阅读网页'), page.body.slice(0, 100))
    console.log('实际联网检查 ✓  HTTPS 公开页面 ✓')
  }
} finally {
  child.stdin.end()
  await exit
  clearTimeout(timeout)
  rmSync(dir, { recursive: true, force: true })
}
