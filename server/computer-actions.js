import { execFile } from 'node:child_process'
import { promisify } from 'node:util'
import { randomUUID } from 'node:crypto'
import { dirname, basename, join, relative, resolve, sep } from 'node:path'
import {
  constants,
  openSync,
  closeSync,
  fstatSync,
  readFileSync,
  writeFileSync,
  mkdirSync,
  lstatSync,
  realpathSync,
  renameSync,
  unlinkSync,
} from 'node:fs'
import { need, UserError } from './errors.js'
import { agree, decline, local, phrase } from './followups.js'
import { prettySize, redact } from './mac.js'

const changed = '文件或目录已变化。这次没有改动，请重新查看后再决定。'
const fileLimit = 16 * 1024 * 1024
const trashItem = promisify(execFile)
const systemTrash = async (file, signal) => {
  try {
    await trashItem('/usr/bin/trash', [file], { signal, env: { PATH: '/usr/bin:/bin' } })
  } catch {
    throw new UserError('没能移到废纸篓。请在访达中检查该文件的访问权限。')
  }
}
const same = (a, b) =>
  a &&
  b &&
  a.ino === b.ino &&
  a.dev === b.dev &&
  a.mtimeNs === b.mtimeNs &&
  a.ctimeNs === b.ctimeNs &&
  a.size === b.size
const metadata = (path) => lstatSync(path, { throwIfNoEntry: false, bigint: true })
const inside = (file, root) => root && (file === root || file.startsWith(root + sep))
function validate(file, root, { mkdir = false } = {}) {
  need(inside(file, root) && file !== root, '请选择具体的文件。')
  let p = root
  for (const part of ['', ...relative(root, file).split(sep).slice(0, -1)]) {
    p = join(p, part)
    if (mkdir && !metadata(p)) mkdirSync(p, { mode: 0o700, recursive: p === root })
    need(metadata(p)?.isDirectory() && realpathSync(p).normalize('NFC') === p.normalize('NFC'), changed)
  }
  const stat = metadata(file)
  if (stat) need(stat.isFile() && stat.nlink === 1n, '只处理普通文件，请选择原始文件。')
  return stat
}
function bytes(file, expected) {
  need(expected && expected.size <= fileLimit, '请选择不超过 16 MB 的普通文件。')
  const fd = openSync(file, constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK)
  try {
    need(same(fstatSync(fd, { bigint: true }), expected), changed)
    const data = readFileSync(fd)
    need(same(fstatSync(fd, { bigint: true }), expected), changed)
    return data
  } finally {
    closeSync(fd)
  }
}
function preview(text) {
  const clean = redact(text)
    .replace(/[\p{Cc}\p{Cf}]/gu, ' ')
    .trim()
  return clean.length <= 240 ? clean : clean.slice(0, 240) + '…'
}
function writeReplacement(file, original, data) {
  // Create the temporary file next to the destination, only after approval.
  const stage = join(dirname(file), '.axu-' + randomUUID())
  writeFileSync(stage, data, { flag: 'wx', mode: Number(original.mode & 0o777n) })
  try {
    need(same(metadata(file), original), changed)
    renameSync(stage, file)
  } catch (e) {
    unlinkSync(stage)
    throw e
  }
}

function pathFor(mac, input) {
  const { home, project, pathOf, display } = mac.paths
  const file = pathOf(input)
  const root = inside(file, project) ? project : home
  return { file, root, path: display(file) }
}
function sourceBytes(mac, source) {
  const work = mac.terminal.work
  let file, root
  if (work && (source.startsWith('$TMPDIR/') || inside(source, work))) {
    root = work
    file = resolve(source.replace(/^\$TMPDIR\//, work + '/'))
  } else ({ file, root } = pathFor(mac, source))
  return bytes(file, validate(file, root))
}

export function planFile(mac, op, args, { reuse = false } = {}) {
  const { file, root, path } = pathFor(mac, args.path)
  const original = validate(file, root, { mkdir: op === 'write' || op === 'copy' })
  const deleting = op === 'delete'
  if (deleting || op === 'edit') need(original, '没有找到这个文件，请先确认位置。')
  let data, summary
  if (op === 'copy') {
    data = sourceBytes(mac, args.source)
    summary = '用「' + args.source + '」的副本替换原文件，共 ' + prettySize(data.length) + '。'
  } else if (op === 'write') {
    data = Buffer.from(args.content)
    summary = '新内容共 ' + prettySize(data.length) + '。\n' + (preview(args.content) || '（空文件）')
  } else if (op === 'edit') {
    let value
    const input = bytes(file, original)
    try {
      value = new TextDecoder('utf-8', { fatal: true, ignoreBOM: true }).decode(input)
    } catch {
      throw new UserError('这个文件不是 UTF-8 文本，不能按文字编辑。')
    }
    need(!value.includes('\0'), '请选择纯文本文件。')
    const start = value.indexOf(args.oldText)
    need(start !== -1, '没有找到要改的原文。请先核对文件。')
    need(value.lastIndexOf(args.oldText) === start, '原文出现了多次，请选一段更具体的文字。')
    data = Buffer.from(value.slice(0, start) + args.newText + value.slice(start + args.oldText.length))
    summary = '将「' + preview(args.oldText) + '」改为「' + (preview(args.newText) || '删除这段文字') + '」。'
  }
  if (!original) {
    writeFileSync(file, data, { flag: 'wx', mode: 0o600 })
    need(bytes(file, validate(file, root)).equals(data), '已尝试保存，但未能核对文件内容。请在访达中检查。')
    return { path, created: true, bytes: data.length, verified: true }
  }
  if (
    reuse &&
    (op === 'write' || op === 'copy') &&
    original.size === BigInt(data.length) &&
    bytes(file, original).equals(data)
  )
    return { path, unchanged: true, verified: true, bytes: data.length }
  return {
    kind: deleting ? 'delete' : 'overwrite',
    prompt: deleting ? '要把「' + path + '」移到废纸篓吗？' : '要覆盖「' + path + '」吗？\n' + summary,
    async apply({ mac, trash, signal }) {
      const current = pathFor(mac, args.path)
      need(current.file === file && same(validate(file, current.root), original), changed)
      if (deleting) {
        await trash(file, signal)
        return local('已把「' + path + '」移到废纸篓。', { actions: ['移到废纸篓'] })
      }
      writeReplacement(file, original, data)
      need(
        bytes(file, validate(file, current.root)).equals(data),
        '已尝试更新，但未能核对文件内容。请检查原件。',
      )
      return local('已更新「' + path + '」。', {
        actions: ['更新文件'],
        files: [{ path, name: basename(path), folder: false }],
      })
    },
  }
}

// Keep unsaved content in memory, never in a model-generated command or the
// persistent question. The harness binds replies to an entrance and thread.
export function computerActions({ db, trash = systemTrash, sendExternal }) {
  const pending = new Map()
  function forget(via) {
    clearTimeout(pending.get(via)?.timer)
    pending.delete(via)
  }
  function ask(via, plan) {
    forget(via)
    const id = randomUUID()
    const timer = setTimeout(() => forget(via), 15 * 60000).unref()
    pending.set(via, { id, timer, plan })
    return local(
      plan.prompt,
      { confirmation: plan.kind, via: via === 'mac' ? 'mac' : 'wechat' },
      { kind: 'computer', id },
    )
  }
  async function answer({ via, question, text, computer, signal }) {
    if (question?.kind !== 'computer') return
    const entry = pending.get(via)
    if (entry?.id === question.id) forget(via)
    const value = phrase(text)
    if (decline(value) || /^(?:先)?(?:别|不要|不用)(?:改|覆盖|删除|删|发|发送)(?:了|吧)?$/.test(value))
      return local('好，已取消。')
    if (!entry || entry.id !== question.id) return local('这次确认已过期，没有执行。')
    const verbs = {
      overwrite: /^(?:覆盖|修改|替换|改|保存)$/,
      delete: /^(?:删除|删掉|删|移到废纸篓)$/,
      send: /^(?:发送|发出|发|发吧)$/,
      forget: /^(?:删除|忘掉|忘记)$/,
      revise: /^(?:修改|更正|更新|改)$/,
      rollback: /^(?:回退|退回)$/,
      removeSchedule: /^(?:取消订阅|删除)$/,
    }
    const action = value.replace(/^(?:好[，,]?|请|可以|确认|直接|同意|就这样)\s*/, '').replace(/[吧了]$/, '')
    if (!agree(value) && !verbs[entry.plan.kind]?.test(action)) return
    signal.throwIfAborted()
    const systemTool = ['overwrite', 'delete', 'send'].includes(entry.plan.kind)
    if (systemTool)
      need(db.pref('tool.mac') !== false && db.pref('tool.terminal') !== false, '本机操作已关闭。')
    const reply = await entry.plan.apply({
      mac: systemTool ? computer() : undefined,
      trash,
      sendExternal,
      signal,
    })
    reply.meta.channel = via
    return reply
  }
  return {
    ask,
    answer,
    close: () => {
      for (const via of pending.keys()) forget(via)
    },
  }
}
