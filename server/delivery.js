import { execFile } from 'node:child_process'
import { request } from 'node:https'
import { promisify } from 'node:util'
import { publicURL, resolvePublic } from './network.js'
import { need, UserError } from './errors.js'
import { local } from './followups.js'
import { redact } from './mac.js'

const mail = promisify(execFile)
const script = `on run argv
  set dest to item 1 of argv
  set heading to item 2 of argv
  set bodyText to item 3 of argv
  tell application id "com.apple.mail"
    set draft to make new outgoing message with properties {visible:false, subject:heading, content:bodyText}
    tell draft to make new to recipient at end of to recipients with properties {address:dest}
    return send draft
  end tell
end run`

async function post(target, content, signal) {
  const url = publicURL(target)
  const network = await resolvePublic(url.hostname.replace(/^\[|\]$/g, ''))
  signal.throwIfAborted()
  let type = 'text/plain'
  if (/^\s*[\[{]/.test(content)) {
    try {
      JSON.parse(content)
      type = 'application/json'
    } catch {}
  }
  const status = await new Promise((resolve, reject) => {
    const req = request(
      url,
      {
        ...network,
        signal,
        method: 'POST',
        agent: false,
        headers: { 'content-type': type + '; charset=utf-8', 'content-length': Buffer.byteLength(content) },
      },
      (res) => {
        res.destroy()
        resolve(res.statusCode)
      },
    )
    req.once('error', reject)
    req.end(content)
  })
  need(status >= 200 && status < 300, '收件地址返回 HTTP ' + status + '，未确认送达。')
}

async function deliver({ target, subject, content }, parent) {
  // Arguments are data. The AppleScript program and request method are fixed.
  const signal = AbortSignal.any([parent, AbortSignal.timeout(45000)])
  try {
    if (target.startsWith('https://')) return await post(target, content, signal)
    const { stdout } = await mail(
      '/usr/bin/osascript',
      ['-e', script, '--', target, subject || '', content],
      { signal, env: { PATH: '/usr/bin:/bin' } },
    )
    need(stdout.trim() === 'true', '「邮件」没有确认发送成功。请检查发件箱。')
  } catch (error) {
    if (error instanceof UserError) throw error
    throw new UserError(
      target.startsWith('https://')
        ? '未确认送达，请检查收件方。我没有自动重发。'
        : '未确认发信成功，请检查 Mac 的「邮件」账户、发件箱和自动化权限。我没有自动重发。',
    )
  }
}

export function deliveryTargets(text, urls) {
  if (!/发送|发给|发到|寄给|转发|发封|发一封|发邮件|推送|webhook|\bpost\b/i.test(text)) return []
  return [...new Set([...urls, ...(text.match(/[a-z0-9][a-z0-9_.%+-]*@[a-z0-9.-]+\.[a-z]{2,}/gi) || [])])]
}
export function planDelivery(targets, args) {
  const { target, content, subject = '' } = args
  need(targets.includes(target), '收件人或地址要和你消息里写的一样。')
  const http = target.startsWith('https://')
  if (http) need(!publicURL(target).hash, '收件地址不能带片段标记。')
  need(
    content.trim() && !/[\0\p{Cf}]/u.test(content) && !/[\p{Cc}\p{Cf}]/u.test(subject),
    '请使用可预览的文字。',
  )
  need(redact(content) === content && redact(subject) === subject, '内容中可能有凭据，请去掉后再发。')
  const recipient = http ? '提交到 ' + target : '用 Mac 的「邮件」发给 ' + target
  return {
    kind: 'send',
    prompt: '要' + recipient + '吗？\n\n' + (!http && subject ? '主题　' + subject + '\n\n' : '') + content,
    async apply({ sendExternal = deliver, signal }) {
      await sendExternal({ target, subject: http ? '' : subject, content }, signal)
      return local('已发送至 ' + target + '。', { actions: ['对外发送'] })
    },
  }
}
