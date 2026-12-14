import { spawn } from 'node:child_process'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve as absolute } from 'node:path'
import { createInterface } from 'node:readline'
import { once } from 'node:events'
import assert from 'node:assert/strict'

const online = process.argv.includes('--model')
const web = process.argv.includes('--web')
const entry = process.argv.slice(2).find((p) => !p.startsWith('--')) || 'server/main.js'
const dir = mkdtempSync(join(tmpdir(), 'axu-pipe-'))
const child = spawn(process.execPath, [entry], {
  env: {
    HOME: dir,
    PATH: process.env.PATH,
    AXU_CONFIG: online ? process.env.AXU_CONFIG || absolute('.env') : join(dir, 'no-settings'),
    AXU_PLUGINS: join(dir, 'Plugins'),
    AXU_PROJECTS: join(dir, 'Projects'),
    AXU_HOME: join(dir, 'data'),
    ...(!online
      ? { AXU_API_KEY: '' }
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
  online || web ? 140000 : 25000,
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
  assert.equal(first.system.hasKey, online)
  const ask = (text) => call('chat', { space: 2, text })
  const reply = await ask('/练琴 20 分钟 音阶')
  assert.match(reply.body, /20 分钟/)
  const event = await ask('记下 在候船厅弹了夜曲')
  assert(event.meta.memory)
  const book = await ask('/回顾')
  const zip = await call('exportDoc', { id: book.meta.doc, zip: true })
  assert.equal(Buffer.from(zip.base64, 'base64').subarray(0, 2).toString(), 'PK')
  assert.deepEqual((await call('state', { space: 1 })).memories, [])
  console.log('本机管道 ✓  工作区 ✓  沙箱插件 ✓  图文手记 ✓')
  if (online) {
    await call('chat', { space: 1, text: '偏好 我喜欢巴赫' })
    const res = await ask('我在候船厅弹了什么？我喜欢哪位作曲家？限两句话，附上记忆编号。')
    assert(!res.meta.error, '模型对话没有正常返回')
    assert(res.body.includes('夜曲') && res.body.includes('巴赫'), '未找回指定的两段记忆')
    const saved = await call('doc', { space: 2, title: '书店暗号', body: '书店暗号是橘子电车。' })
    const found = await ask('请用 searchLocal 搜索“书店暗号”这四个字，用找到的文档回答暗号。')
    assert(saved.id && found.body.includes('橘子电车'), '未从本区文档检索到指定内容')
    assert(previews > 0, '模型没有返回流式消息')
    console.log('流式对话 ✓  跨区偏好 ✓  本机文档检索 ✓')
  }
  if (web) {
    const result = await ask('/读取 https://example.com/')
    assert.equal(result.meta.links?.[0]?.url, 'https://example.com/', result.body.slice(0, 100))
    console.log('按需启动本机浏览器 ✓  HTTPS 公开页面 ✓')
  }
} finally {
  child.stdin.end()
  await exit
  clearTimeout(timeout)
  rmSync(dir, { recursive: true, force: true })
}
