import { spawn, execFile } from 'node:child_process'
import { createInterface } from 'node:readline'
import { fileURLToPath } from 'node:url'
import { join } from 'node:path'
import {
  accessSync,
  constants,
  statSync,
  existsSync,
  writeFileSync,
  readFileSync,
  renameSync,
  unlinkSync,
} from 'node:fs'
import { isAbsolute } from 'node:path'
import { setTimeout as delay } from 'node:timers/promises'
import { UserError, need } from './errors.js'

export function executable(name) {
  if (!name) return null
  const paths = isAbsolute(name)
    ? [name]
    : (process.env.PATH || '')
        .split(':')
        .filter(isAbsolute)
        .map((dir) => join(dir, name))
  return (
    paths.find((path) => {
      try {
        accessSync(path, constants.X_OK)
        return statSync(path).isFile()
      } catch {
        return false
      }
    }) || null
  )
}

export function childEnvironment() {
  const listed = [
    'HOME',
    'USER',
    'LOGNAME',
    'PATH',
    'TMPDIR',
    'LANG',
    'LC_ALL',
    'SHELL',
    'TERM',
    '__CF_USER_TEXT_ENCODING',
  ]
  return Object.fromEntries(listed.filter((key) => process.env[key]).map((key) => [key, process.env[key]]))
}
export const bridgePath = fileURLToPath(new URL('../bridge/desktop.py', import.meta.url))
const messages = {
  missing: '桌面对话已归档、移走或不存在。请在阿序中新开对话再派发。',
  queue: '未能放入桌面队列。请检查 Codex Desktop 版本与 queue 支持。',
  busy: '该桌面对话仍有排队中的消息，请先在 Desktop 查看。',
  history: '未找到桌面记录，未发送任务。',
  rpc: '创建桌面线程失败，请确认 Codex Desktop 已安装并登录。',
  bridge: '桌面通信异常。请打开对应线程核对是否已投递。',
}

export function dispatchCodex(c, job, signal, report) {
  const binary = need(executable(c.codex), '找不到 Desktop 的 Codex 通信程序')
  const python = need(executable(c.python), '需要 Python 3.9 或更新版本')
  return new Promise((done, fail) => {
    const child = spawn(python, ['-B', bridgePath], {
      cwd: job.cwd,
      stdio: ['pipe', 'pipe', 'ignore'],
      env: { ...childEnvironment(), CODEX_BIN: binary, PYTHONUTF8: '1' },
      signal,
    })
    const rl = createInterface({ input: child.stdout })
    let completed = false
    child.once('error', () => fail(new UserError('无法连接桌面会话')))
    child.once('close', () => {
      if (!completed) fail(new UserError('桌面连接意外退出，请核对会话记录'))
    })
    rl.on('line', (line) => {
      try {
        const data = JSON.parse(line)
        if (data.event === 'error') throw new UserError(messages[data.code] || messages.bridge)
        if (data.event === 'aborted') throw new UserError('对话已在 Desktop 中停止。')
        if (data.event === 'completed' || data.event === 'detached') {
          completed = true
          done({
            result: data.result || '请在 Desktop 查看进展。',
            status: data.event === 'completed' ? 'done' : 'handed',
          })
        } else report(data)
      } catch (e) {
        completed = true
        child.kill()
        fail(e)
      }
    })
    child.stdin.on('error', () => {})
    child.stdin.end(
      JSON.stringify({
        threadId: job.external,
        plugin: !!job.plugin,
        observe: job.observe,
        cursor: job.cursor,
        marker: job.marker,
        cwd: job.cwd,
        title: job.title,
        prompt: job.instruction,
      }),
    )
  })
}

export function sidecarDir(c, id) {
  return join(c.home, 'antigravity', String(id))
}
export function sidecarReady(c, id) {
  try {
    return Date.now() - statSync(join(sidecarDir(c, id), 'heartbeat')).mtimeMs < 18000
  } catch {
    return false
  }
}
export async function dispatchAntigravity(c, job, signal, report) {
  const dir = sidecarDir(c, job.space)
  need(sidecarReady(c, job.space), '请先打开 Antigravity Desktop，并按设置中的说明绑定此工作区的 Sidecar。')
  const path = join(dir, 'task-' + job.id)
  if (!job.observe) {
    const msg = {
      title: job.title,
      threadId: job.external,
      prompt: job.marker + '\n项目目录 ' + job.cwd + '\n' + job.instruction,
    }
    writeFileSync(path + '.tmp', JSON.stringify(msg), { mode: 0o600 })
    renameSync(path + '.tmp', path + '.json')
    report({ event: 'queued' })
  }
  for (let i = 0; i < 60; i++) {
    if (existsSync(path + '.receipt')) {
      const out = JSON.parse(readFileSync(path + '.receipt', 'utf8'))
      unlinkSync(path + '.receipt')
      need(out.ok, '任务未送达。请确认 Antigravity 已登录，并检查当前工作区绑定的项目。')
      report({ event: 'prepared', threadId: out.id || job.external || null, cursor: 0 })
      return { status: 'handed', result: '已交给 Antigravity Desktop。进度与结果请在桌面会话中查看。' }
    }
    await delay(1000, undefined, { signal })
  }
  if (existsSync(path + '.json')) unlinkSync(path + '.json')
  throw new UserError('未收到桌面回执，重试前请查看 Antigravity。')
}
export function openThread(job) {
  const id = job.external
  if (job.agent === 'codex') need(id && /^[0-9a-f-]{36}$/i.test(id), '没有可打开的桌面会话')
  const target = job.agent === 'codex' ? ['codex://threads/' + id] : ['-a', 'Antigravity']
  return new Promise((ok, fail) =>
    execFile('/usr/bin/open', target, { env: childEnvironment() }, (err) =>
      err ? fail(new UserError('请检查对应的桌面应用')) : ok(),
    ),
  )
}
