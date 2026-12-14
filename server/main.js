import { createInterface } from 'node:readline'
import { DatabaseSync } from 'node:sqlite'
import { mkdirSync } from 'node:fs'
import { join } from 'node:path'
import { config } from './config.js'
import { createRuntime } from './runtime.js'
import { createController } from './controller.js'
import { computerLink } from './computer-use.js'
import { safeError } from './errors.js'

process.umask(0o077)
const send = (value) => process.stdout.write(JSON.stringify(value) + '\n')
// If a second copy of the bundle is launched, it must not start another
// Weixin poller or double-run today's tasks. SQLite releases the lock on exit.
mkdirSync(config.home, { mode: 0o700, recursive: true })
const owner = new DatabaseSync(join(config.home, 'runner.sqlite'))
try {
  owner.exec('BEGIN EXCLUSIVE')
} catch {
  send({ event: 'conflict', error: '已有阿序在运行。请从菜单栏打开现有窗口。' })
  process.exit(2)
}
let timer,
  stopping = false
function changed() {
  if (timer || stopping) return
  timer = setTimeout(() => {
    timer = null
    if (!stopping) send({ event: 'changed' })
  }, 90)
}
const link = computerLink(send)
const runtime = createRuntime(config, {
  computer: link.call,
  changed,
  preview: (key, partial) => {
    if (!stopping && !process.stdout.writableNeedDrain) send({ event: 'preview', key, partial })
  },
})
const handle = createController(runtime)
const input = createInterface({ input: process.stdin, crlfDelay: Infinity })
async function request(raw) {
  let id
  try {
    if (raw.length > 13 * 1024 * 1024) throw Error()
    const message = JSON.parse(raw)
    if (message.computer) return link.receive(message)
    id = message.id
    if (!Number.isSafeInteger(id) || typeof message.method !== 'string') throw Error()
    const result = await handle(message.method, message.params)
    if (!stopping) send({ id, result })
  } catch (e) {
    if (!stopping) send({ id, error: safeError(e, '未能完成请求，请检查本机服务。') })
  }
}
async function stop() {
  if (stopping) return
  stopping = true
  clearTimeout(timer)
  setTimeout(() => process.exit(1), 8000).unref()
  await runtime.close()
  owner.close()
  process.exit(0)
}
input.on('line', (line) => {
  if (!stopping) void request(line)
})
input.once('close', stop)
process.on('SIGINT', stop)
process.on('SIGTERM', stop)
process.stdout.on('error', stop)
runtime.start()
send({ event: 'ready', version: 1 })
