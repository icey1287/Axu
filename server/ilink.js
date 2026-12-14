// Tencent protocol reference and current message fields:
// https://github.com/Tencent/openclaw-weixin/blob/main/docs/protocol.md
import { randomBytes, createDecipheriv } from 'node:crypto'
import manifest from '../package.json' with { type: 'json' }
import { need, UserError } from './errors.js'

export function parseWire(text) {
  return JSON.parse(text, (key, value, ctx) => {
    if (/^(?:message_id|msg_id|svr_id)$/.test(key) && typeof value === 'number') return ctx.source
    return value
  })
}
export function origin(raw) {
  const u = URL.parse(raw)
  need(
    u &&
      u.protocol === 'https:' &&
      !u.port &&
      !u.username &&
      !u.password &&
      /^[a-z0-9.-]+\.weixin\.qq\.com$/.test(u.hostname),
    '微信返回了无法验证的服务地址',
  )
  return u.origin
}
const info = { channel_version: '2.4.10', bot_agent: 'Axu/' + manifest.version }
export async function request({ base, endpoint, token, body, signal, timeout = 15000 }) {
  const headers = { 'iLink-App-Id': 'bot', 'iLink-App-ClientVersion': String((2 << 16) | (4 << 8) | 10) }
  if (body)
    Object.assign(headers, {
      'Content-Type': 'application/json',
      AuthorizationType: 'ilink_bot_token',
      'X-WECHAT-UIN': Buffer.from(String(randomBytes(4).readUInt32BE())).toString('base64'),
    })
  if (token) headers.Authorization = 'Bearer ' + token
  const deadline = AbortSignal.timeout(timeout)
  const response = await fetch(origin(base) + '/ilink/bot/' + endpoint, {
    method: body ? 'POST' : 'GET',
    headers,
    redirect: 'error',
    signal: signal ? AbortSignal.any([signal, deadline]) : deadline,
    body: body ? JSON.stringify({ ...body, base_info: info }) : undefined,
  })
  need(response.ok, '微信服务返回 HTTP ' + response.status)
  const data = parseWire(await response.text())
  if (Number(data.ret) === -14 || Number(data.errcode) === -14)
    throw Object.assign(new UserError('微信登录已失效，请重新扫码'), { expired: true })
  need(!Number(data.ret) && !Number(data.errcode), '微信暂时未能处理请求，请稍后再试。')
  return data
}
export function decodeImage(img, buf) {
  const aes = img.aeskey
    ? Buffer.from(img.aeskey, 'hex')
    : img.media?.aes_key
      ? Buffer.from(img.media.aes_key, 'base64')
      : null
  if (!aes) return buf
  const key =
    aes.length === 32 && /^[a-f0-9]{32}$/i.test(aes.toString()) ? Buffer.from(aes.toString(), 'hex') : aes
  need(key.length === 16, '附件密钥无效')
  const cipher = createDecipheriv('aes-128-ecb', key, null)
  return Buffer.concat([cipher.update(buf), cipher.final()])
}
export async function readMedia(img, signal) {
  const media = img.media
  need(media?.encrypt_query_param || media?.full_url, '微信附件缺少下载信息')
  const url =
    media.full_url ||
    'https://novac2c.cdn.weixin.qq.com/c2c/download?encrypted_query_param=' +
      encodeURIComponent(media.encrypt_query_param)
  origin(url)
  const response = await fetch(url, {
    redirect: 'error',
    signal: AbortSignal.any([signal, AbortSignal.timeout(25000)]),
  })
  need(response.ok, '无法获取微信附件')
  const chunks = []
  let bytes = 0
  for await (const part of response.body) {
    bytes += part.length
    need(bytes <= 8 * 1024 * 1024 + 16, '微信附件上限为 8 MB')
    chunks.push(part)
  }
  return decodeImage(img, Buffer.concat(chunks))
}
export const readImage = readMedia
export function outbound(user, context, text, id) {
  return {
    msg: {
      from_user_id: '',
      to_user_id: user,
      client_id: 'axu-' + id,
      message_type: 2,
      message_state: 2,
      context_token: context,
      item_list: [{ type: 1, text_item: { text } }],
    },
  }
}
