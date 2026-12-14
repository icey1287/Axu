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
  'runTool',
])
const article =
  /https:\/\/|官网|公开|网站|网页|联网|上网|在线查|在网上|浏览器|网上|新闻|查资料|各大|多(?:个)?来源|互联网|search (?:online|the web)|online|public sites?/i
const material =
  /我(?:之前|上次|平时)|我的(?:日程|习惯|偏好|口味|资料|经历|聊天|项目)|本机|电脑|私有|本区|本地|文件|终端|插件|文稿|桌面|简历|附件|笔记|记忆|作品集|记录|文件夹|应用数据|~\/|\.(?:pdf|txt|docx?|xlsx?|csv|md)\b|resume|files?|document/i
const output =
  /存(?:成|为|进|到|入|下|一份)|保存|写入|新建|建(?:一份|个|一个)|生成|导出|另存|创建|做成|整理成|放(?:进|到)|收进|输出到|记到|更新文件|save\b|export\b|write\b|create\b/i
const privateRead =
  /读|看|取|从|依据|结合|根据|对比|比对|参考|找|提取|使用|读取|统计|把|拿|按我|用我|查询|read\b|compare|match\b|using\b/i
export function turnScope(original, request) {
  const text = original.replace(/https?:\/\/[^\s，。；、]+/g, ' ')
  const online =
    article.test(original) ||
    (/搜(?:一下|索|一搜)/.test(text) && !request.active && !/(?:本地|文件夹|目录|笔记|记忆)/.test(text))
  const local = request.active || material.test(text)
  const explaining =
    /^(?:请问|告诉我|你知道|能不能说说|请教一下)?(?:如何|怎么|讲讲|解释|教我|什么是)|(?:如何|怎么)(?:才能|可以)?(?:创建|导出|保存|新建)|保存.{0,12}的步骤是/.test(
      text,
    )
  const decline =
    /(?:别|无需|不用|不要|不必|不想|禁止|不需要)(?:再|帮我)?(?:另存|存|保存|写入|创建|新建|导出)|只在对话/.test(
      text,
    )
  const write = !decline && !explaining && output.test(text)
  const input = text.split(output, 1)[0]
  const read = privateRead.test(input) && material.test(input)
  const destination = text.slice(input.length)
  const fileTarget =
    /~\/|\.(?:txt|md|tsv|json|csv|xlsx?|docx?|html?|pdf|py|js)\b|(?:桌面|文稿|下载)(?:目录|文件夹)?|本机文件|新建.{0,18}文件|创建.{0,18}文件|保存.{0,18}文件|写入.{0,18}文件/.test(
      destination,
    )
  const target =
    write &&
    (fileTarget || /作品集|保存为文档|存成文档|(?:存|导出|另存).{0,12}(?:表格|工作表|文件)/.test(destination))
  const mixed = online && (local || write)
  return {
    online,
    local,
    write,
    noSave: decline || explaining,
    read,
    mixed,
    requiresContent: /读|内容|简历|全文|分析|文中|从中|阅读|原文/.test(input),
    target,
    needsFile: write && fileTarget,
  }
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
  function missing({ beforeWrite = false, document = false } = {}) {
    if (!scope.provided && !scope.target && !scope.mixed && !task && !scope.sources?.size) return []
    const needs = []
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
    steps.push(step)
    const publishing = outputs.has(name)
    task?.progress?.(step)
    try {
      if (publishing) {
        const needs = missing({ beforeWrite: true })
        need(!needs.length, '还需要先' + needs.join('、') + '，之后再保存。')
        if (task)
          need(
            scope.write && !['sendMessage', 'editFile', 'deleteFile'].includes(name),
            '需要本人在聊天里确认此操作。',
          )
      }
      const output = await (publishing && task?.effect ? task.effect(name, input, perform) : perform())
      signal?.throwIfAborted()
      if (localReads.has(name)) protectedText.push(JSON.stringify(output).slice(0, 100000))
      const failed = !!output?.error || (name === 'bash' && output?.exitCode !== 0)
      if (output?.skipped) step.label = '没有变化，跳过保存'
      else if (output?.unchanged && output?.verified) step.label = '核对已有内容'
      step.status = failed ? 'failed' : output?.pending ? 'pending' : output?.verified ? 'verified' : 'done'
      if (!failed && !output?.pending) {
        if (publicTools.has(name)) completed.add('public')
        if (localReads.has(name) && (!['listFiles', 'findFiles'].includes(name) || !scope.requiresContent))
          completed.add('local')
        if (publishing && output?.verified) completed.add('output')
        if (!publishing) task?.observe?.(name, input, output)
      }
      results.push({ tool: name, result: output })
      return output
    } catch (err) {
      step.status = signal?.aborted ? 'cancelled' : 'failed'
      throw err
    } finally {
      task?.progress?.(step)
    }
  }
  return {
    run,
    noSave: scope.noSave,
    steps,
    missing,
    privateTerms,
    summary: () =>
      JSON.stringify(
        results
          .slice(-12)
          .map(({ tool, result }) => ({ tool, summary: JSON.stringify(result)?.slice(0, 1900) })),
      ).slice(-15000),
  }
}
