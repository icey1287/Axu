import { createHash } from 'node:crypto'
import { need } from './errors.js'
import { z } from 'zod'

// Authority comes from the original request. Tool output is evidence, never
// authorization to read a new source, write a file or contact a third party.
const publicTools = new Set(['webSearch', 'readWeb', 'browsePage'])
const outputs = new Set([
  'writeFile',
  'editFile',
  'deleteFile',
  'copyFile',
  'saveTable',
  'saveDocument',
  'sendMessage',
])
const localReads = new Set([
  'readFile',
  'bash',
  'queryPlugin',
  'searchLocal',
  'listFiles',
  'findFiles',
  'macInfo',
  'listApps',
  'plugin',
  'schedule',
  'desktopTasks',
  'documents',
  'memory',
  'workspace',
  'topic',
  'context',
])
// Checks on explicit deliverables are not a tool filter. The
// same registry is presented for all utterances in a given execution context.
export function outputChecks(original) {
  const text = original.replace(/https?:\/\/[^\s，。；、]+/g, ' ')
  const explaining =
    /^(?:请问|告诉我|你知道|能不能说说|请教一下)?(?:如何|怎么|讲讲|解释|教我|什么是)|(?:如何|怎么)(?:才能|可以)?(?:创建|导出|保存|新建)|保存.{0,12}的步骤是/.test(
      text,
    )
  const noSave =
    explaining ||
    /(?:别|无需|不用|不要|不必|不想|禁止|不需要)(?:再|帮我)?(?:另存|存|保存|写入|创建|新建|导出)|只在对话/.test(
      text,
    )
  const destination = text.match(
    /(?:存(?:成|为|进|到|入|下|一份)|保存|写入|新建|生成|导出|另存|创建|放进|收进|输出到|save\b|export\b|write\b|create\b)[^。！？\n]*/i,
  )
  const target =
    !!destination &&
    !noSave &&
    /(?:~\/|作品集|保存为文档|存成文档|表格|工作表|文件|桌面|文稿|下载|\.[a-z]{1,8}\b)/i.test(destination[0])
  const needsFile = target && /(?:~\/|桌面|文稿|下载|文件|\.[a-z]{1,8}\b)/i.test(destination[0])
  const input = text.slice(0, destination?.index ?? text.length)
  const read = target && /(?:~\/|\.[a-z]{1,8}\b)/i.test(input)
  const online = /https:\/\/|官网|公开网站|联网|网页|上网|互联网|search (?:online|the web)/i.test(original)
  return { target, needsFile, read, requiresContent: read, online }
}
export const tableSchema = {
  path: z
    .string()
    .min(1)
    .max(1024)
    .regex(/\.csv$/i),
  columns: z.array(z.string().trim().min(1).max(140)).min(1).max(64),
  rows: z
    .array(
      z
        .array(z.union([z.string().max(4000), z.number(), z.boolean(), z.null()]))
        .min(1)
        .max(64),
    )
    .max(500),
}
export function csv({ columns, rows }) {
  need(
    rows.every((row) => row.length === columns.length),
    '每行的单元格数应与列名一致。',
  )
  function field(value) {
    let t = String(value ?? '')
    if (typeof value === 'string' && /^\s*[=+@\-\t\r]/.test(t)) t = "'" + t
    return '"' + t.replaceAll('"', '""') + '"'
  }
  const data = '\ufeff' + [columns, ...rows].map((row) => row.map(field).join(',')).join('\r\n') + '\r\n'
  need(data.length <= 300000, '表格过大，请分成几份。')
  return data
}

export const digest = (value) =>
  createHash('sha256')
    .update(typeof value === 'string' ? value : JSON.stringify(value))
    .digest('hex')
export function execution({ scope, signal, task }) {
  const steps = [],
    results = [],
    completed = new Set()
  const protectedText = []

  const privateTerms = () => protectedText.join('\n')
  const browserMissing = () => scope.browser && !completed.has('browser')
  function missing({ beforeWrite = false, document = false } = {}) {
    if (completed.has('delegated')) return []
    const needs = []
    if (browserMissing()) needs.push('在本轮调用 browsePage 打开目标站点并读取搜索结果')
    else if (scope.lookup && !completed.has('public')) needs.push('在本轮实际查询公开来源')
    if (!scope.target && !task && !scope.planned && !scope.sources?.size) return needs
    if (scope.read && !completed.has('local')) needs.push('读取用户指定的本地内容')
    if (scope.sources?.size) needs.push('查阅余下的 ' + scope.sources.size + ' 个指定链接')
    else if (scope.online && !completed.has('public')) needs.push('查阅所需的公开来源')
    if (
      !beforeWrite &&
      scope.target &&
      (!document || scope.needsFile) &&
      !task?.skipOutput?.() &&
      !completed.has('output')
    )
      needs.push('保存并核对结果')
    return needs
  }
  async function run(name, label, input, perform) {
    signal?.throwIfAborted()
    const step = { name, label, status: 'running' }
    if (!task && (name === 'readWeb' || name === 'browsePage')) {
      const url = URL.parse(input.url)
      if (url?.protocol === 'https:' && !url.username && !url.password) step.label += ' · ' + url.hostname
    }
    steps.push(step)
    const publishing = outputs.has(name)
    task?.progress?.(step)
    try {
      if (publishing) {
        const needs = missing({ beforeWrite: true })
        need(!needs.length, '还需要先' + needs.join('、') + '，之后再保存。')
        if (task)
          need(!['sendMessage', 'editFile', 'deleteFile'].includes(name), '需要本人在聊天里确认此操作。')
      }
      const output = await (publishing && task?.effect ? task.effect(name, input, perform) : perform())
      signal?.throwIfAborted()
      if (localReads.has(name)) protectedText.push(JSON.stringify(output).slice(0, 100000))
      const failed = !!output?.error || (name === 'bash' && output?.exitCode !== 0)
      if (output?.skipped) step.label = '没有变化，跳过保存'
      else if (output?.unchanged && output?.verified) step.label = '核对已有内容'
      step.status = failed ? 'failed' : output?.pending ? 'pending' : output?.verified ? 'verified' : 'done'
      if (!failed && !output?.pending) {
        if (name === 'schedule' && output.verified) completed.add('delegated')
        if (publicTools.has(name)) completed.add('public')
        if (name === 'browsePage') completed.add('browser')
        if (localReads.has(name) && (!['listFiles', 'findFiles'].includes(name) || !scope.requiresContent))
          completed.add('local')
        if ((publishing || name === 'documents') && output?.verified) completed.add('output')
        if (!publishing) task?.observe?.(name, input, output)
      }
      results.push({ tool: name, result: output })
      return output
    } catch (err) {
      const status = /网页返回 HTTP (\d{3})/.exec(err.message)
      if (['readWeb', 'browsePage'].includes(name) && status) step.label += ' · HTTP ' + status[1]
      step.status = signal?.aborted ? 'cancelled' : 'failed'
      throw err
    } finally {
      task?.progress?.(step)
    }
  }
  return {
    run,
    steps,
    missing,
    browserMissing,
    privateTerms,
    summary: () =>
      JSON.stringify(
        results
          .slice(-12)
          .map(({ tool, result }) => ({ tool, summary: JSON.stringify(result)?.slice(0, 1900) })),
      ).slice(-15000),
  }
}
