import { spawn } from 'node:child_process'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { createInterface } from 'node:readline'
import { once } from 'node:events'
import assert from 'node:assert/strict'

const dir = mkdtempSync(join(tmpdir(), 'axu-pipe-'))
const child = spawn(process.execPath, [process.argv[2] || 'server/main.js'], {
  env: {
    HOME: dir,
    PATH: process.env.PATH,
    AXU_CONFIG: join(dir, 'no-settings'),
    AXU_HOME: join(dir, 'data'),
    AXU_API_KEY: '',
  },
  stdio: ['pipe', 'pipe', 'inherit'],
})
const lines = createInterface({ input: child.stdout })
const { promise, resolve, reject } = Promise.withResolvers()
const waiting = new Map()
const exit = once(child, 'exit')
const timeout = setTimeout(() => {
  child.kill()
  process.exitCode = 1
}, 25000)
let next = 0
lines.on('line', (raw) => {
  const m = JSON.parse(raw)
  if (m.event === 'ready') resolve()
  else if (m.id) {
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
  assert.equal(first.system.hasKey, false)
  const ask = (text) => call('chat', { space: 2, text })
  const reply = await ask('/练琴 20 分钟 音阶')
  assert.match(reply.body, /20 分钟/)
  const event = await ask('记下 早餐吃了面线糊')
  assert(event.meta.memory)
  const book = await ask('/回顾')
  const zip = await call('exportDoc', { id: book.meta.doc, zip: true })
  assert.equal(Buffer.from(zip.base64, 'base64').subarray(0, 2).toString(), 'PK')
  assert.deepEqual((await call('state', { space: 1 })).memories, [])
  console.log('本机管道 ✓  工作区 ✓  沙箱插件 ✓  图文手记 ✓')
} finally {
  child.stdin.end()
  await exit
  clearTimeout(timeout)
  rmSync(dir, { recursive: true, force: true })
}
