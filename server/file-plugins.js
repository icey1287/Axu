import { execFile } from 'node:child_process'
import { promisify } from 'node:util'
import { mkdtemp, rm, open, writeFile, lstat, realpath } from 'node:fs/promises'
import { constants } from 'node:fs'
import { tmpdir } from 'node:os'
import { isAbsolute, join, parse } from 'node:path'
import { z } from 'zod'
import { need, UserError } from './errors.js'

const run = promisify(execFile)
const label = z
  .string()
  .trim()
  .min(1)
  .max(32)
  .regex(/^[^\p{Cc}\p{Cf}/\\:]+$/u)
const format = {
  suffix: z.enum(['txt', 'md', 'json', 'csv', 'png', 'jpg', 'pdf', 'wav', 'mid']),
  label,
}
// A file transformer has no chat entry, model, web, or state grants. The
// source file is selected by the native parent, never by plugin code.
export const converterSchema = z
  .object({
    api: z.literal(2),
    name: label,
    description: z.string().trim().min(1).max(180),
    version: z.string().regex(/^\d+\.\d+\.\d+$/),
    converter: z.discriminatedUnion('input', [
      z.object({ ...format, input: z.literal('file') }).strict(),
      z
        .object({ ...format, input: z.literal('audio'), sampleRate: z.number().int().min(8000).max(48000) })
        .strict(),
    ]),
  })
  .strict()

// This policy is deliberately separate from the assistant shell. There is
// no access to the home directory, shell, network or mutable filesystem.
const isolation = String.raw`(version 1)
(deny default)
(allow sysctl-read)
(allow process-exec file-map-executable (literal (param "NODE")))
(allow file-read* file-map-executable (subpath "/System/Library") (subpath "/usr/lib")
  (regex #"^/opt/homebrew/.*[.]dylib$"))
(allow file-read* (literal (param "NODE")) (literal (param "SCRIPT"))
  (literal "/dev/urandom") (literal "/dev/random") (literal "/dev/null") (literal "/"))
(allow file-read-metadata)
`

const maximum = 128 * 1024 * 1024
async function readBytes(path) {
  const fd = await open(path, constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK)
  try {
    const info = await fd.stat()
    need(info.isFile() && info.size > 0 && info.size <= maximum, '请选择一份不超过 128 MB 的普通文件。')
    return await fd.readFile()
  } finally {
    await fd.close()
  }
}

// Standard audio input is a mono Float32 WAV at the requested sample rate.
// Only the host talks to macOS codecs. No paths are passed to the worker.
async function contents(file, format, folder, signal) {
  need(isAbsolute(file), '请在 Mac 上选择文件。')
  const stat = await lstat(file)
  need(
    stat.isFile() && stat.size > 0 && stat.size <= 256 * 1024 * 1024,
    '请选择一份不超过 256 MB 的普通文件。',
  )
  if (format.input === 'file') return readBytes(file)
  const target = join(folder, 'audio.wav')
  try {
    await run(
      '/usr/bin/afconvert',
      [file, target, '-f', 'WAVE', '-d', 'LEF32@' + format.sampleRate, '-c', '1'],
      {
        signal,
        timeout: 45000,
        env: { PATH: '/usr/bin:/bin' },
        maxBuffer: 65536,
      },
    )
  } catch {
    signal.throwIfAborted()
    throw new UserError('无法解码录音，请换一段 WAV、M4A 或 MP3 试试。')
  }
  return readBytes(target)
}

async function worker(path, data, test, signal) {
  const args = [
    '-D',
    'NODE=' + process.execPath,
    '-D',
    'SCRIPT=' + path,
    '-p',
    isolation,
    process.execPath,
    '--openssl-config=/dev/null',
    '--permission',
    '--no-addons',
    '--max-old-space-size=384',
    '--allow-fs-read=' + path,
    path,
  ]
  if (test) args.push('--test')
  const job = run('/usr/bin/sandbox-exec', args, {
    env: { LANG: 'en_US.UTF-8' },
    cwd: '/',
    maxBuffer: 8 * 1024 * 1024,
    signal,
    killSignal: 'SIGKILL',
    timeout: test ? 30000 : 600000,
  })
  job.child.stdin.on('error', () => {})
  job.child.stdin.end(data)
  let out
  try {
    const { stdout } = await job
    out = JSON.parse(stdout)
  } catch {
    signal.throwIfAborted()
    throw new UserError('插件运行失败或超时，请检查插件版本和文件。')
  }
  return outputFile(out)
}
function outputFile(out) {
  if (typeof out?.error === 'string') throw new UserError(out.error.slice(0, 250))
  need(typeof out?.base64 === 'string' && out.base64.length > 0, '插件没有生成文件。')
  const bytes = Buffer.from(out.base64, 'base64')
  need(
    bytes.toString('base64') === out.base64 && bytes.length <= 5 * 1024 * 1024,
    '插件返回的文件无效或超过 5 MB。',
  )
  const summary =
    typeof out.summary === 'string' ? out.summary.replace(/[\p{Cc}\p{Cf}]/gu, ' ').slice(0, 120) : ''
  return { bytes, summary }
}

export function filePlugins({ db, scope, source, active, env }) {
  const busy = new Map()
  const cancel = (slug) => busy.get(slug)?.abort()
  function check({ slug, hash }) {
    const current = active(slug)
    need(current?.enabled && current.manifest.converter, '请先在 Mac 上启用这个文件插件。')
    need(current.hash === hash, '启用的版本已变化，请重新选择。')
    const item = source(slug)
    need(item.hash === hash, '插件内容已更新，请重新审阅。')
    return item
  }
  async function runFile(item, selection) {
    const { slug, manifest, code } = item
    const test = !selection
    need(!busy.has(slug), '这个插件还在运行，请稍后再试。')
    const controller = new AbortController()
    busy.set(slug, controller)
    const signal = scope ? AbortSignal.any([scope.signal, controller.signal]) : controller.signal
    scope?.calls.add(controller)
    let folder
    try {
      signal.throwIfAborted()
      folder = await realpath(await mkdtemp(join(tmpdir(), 'axu-convert-')))
      const script = join(folder, 'convert.cjs')
      if (manifest.api === 2) await writeFile(script, code, { flag: 'wx', mode: 0o600 })
      const format = manifest.converter
      const input = test ? Buffer.alloc(0) : await contents(selection.path, format, folder, signal)
      signal.throwIfAborted()
      const { bytes, summary } =
        manifest.api === 3
          ? outputFile(await env.run(item, input, { test, signal }))
          : await worker(script, input, test, signal)
      signal.throwIfAborted()
      if (test) return 1
      check(item)
      const title =
        parse(selection.path)
          .name.replace(/[\p{Cc}\p{Cf}/\\:]/gu, ' ')
          .trim()
          .slice(0, 80) || manifest.name
      const id = db.run(
        'INSERT INTO artifacts(space,title,suffix,label,summary,bytes,at) VALUES(?,?,?,?,?,?,?)',
        selection.space,
        title,
        format.suffix,
        format.label,
        summary,
        bytes,
        Date.now(),
      ).lastInsertRowid
      return { id, summary }
    } catch (error) {
      if (signal.aborted) throw new UserError('已取消文件转换。')
      if (error instanceof UserError) throw error
      throw new UserError('未能读取所选文件或保存作品。请检查文件位置和权限。')
    } finally {
      busy.delete(slug)
      if (folder) await rm(folder, { recursive: true, force: true }).catch(() => {})
      scope?.calls.delete(controller)
    }
  }
  return { test: (item) => runFile(item), convert: (args) => runFile(check(args), args), cancel }
}
