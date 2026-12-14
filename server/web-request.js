import pkg from '../package.json' with { type: 'json' }
import { get } from 'node:https'
import { brotliDecompressSync, gunzipSync, inflateSync } from 'node:zlib'
import { publicURL, resolvePublic } from './network.js'
import { need, UserError } from './errors.js'

// The page reader and the plugin JSON client use the same anonymous transport.
// Each redirect is a new request, with its own host and DNS checks.
const compression = new Map([
  ['gzip', gunzipSync],
  ['br', brotliDecompressSync],
  ['deflate', inflateSync],
])
export async function getPublic(input, { signal, domains, accept, maxBytes, redirects = 0 }) {
  let url = publicURL(input)
  for (let step = 0; ; step++) {
    signal?.throwIfAborted()
    const host = url.hostname.replace(/^\[|\]$/g, '')
    if (domains) need(domains.includes(url.hostname), '跳转的域名未获授权')
    const network = await resolvePublic(host)
    signal?.throwIfAborted()
    const response = await new Promise((resolve, reject) => {
      get(
        url,
        {
          ...network,
          signal,
          agent: false,
          headers: {
            Accept: accept,
            'Accept-Encoding': 'gzip, br, deflate',
            'Accept-Language': 'zh-CN,zh;q=0.9,en;q=0.6',
            'User-Agent': 'Axu/' + pkg.version + ' (+https://github.com/icey1287/Axu)',
          },
        },
        resolve,
      ).once('error', reject)
    })
    try {
      const { headers, statusCode } = response
      if ([301, 302, 303, 307, 308].includes(statusCode)) {
        need(step < redirects && headers.location, '网页跳转次数过多或不支持跳转。')
        const next = URL.parse(headers.location, url)
        url = publicURL(next?.href || '')
        continue
      }
      need(statusCode === 200, '网页返回 HTTP ' + statusCode)
      const max = '内容过大，请换一个更精简的页面。'
      need(!headers['content-length'] || Number(headers['content-length']) <= maxBytes, max)
      const chunks = []
      let size = 0
      for await (const part of response) {
        size += part.length
        need(size <= maxBytes, max)
        chunks.push(part)
      }
      const encoding = (headers['content-encoding'] || 'identity').toLowerCase()
      let body = Buffer.concat(chunks, size)
      if (encoding !== 'identity') {
        const decode = need(compression.get(encoding), '网页使用了不支持的压缩格式。')
        body = decode(body, { maxOutputLength: maxBytes })
      }
      return { url: url.href, type: headers['content-type'] || '', body }
    } finally {
      response.destroy()
    }
  }
}

export async function readJSON(url, signal) {
  const timeout = AbortSignal.timeout(18000)
  try {
    const { body } = await getPublic(url, {
      accept: 'application/json',
      maxBytes: 512 * 1024,
      signal: signal ? AbortSignal.any([timeout, signal]) : timeout,
    })
    const value = JSON.parse(body.toString('utf8'))
    need(typeof value === 'object' && value, '需要 JSON 对象')
    return value
  } catch {
    signal?.throwIfAborted()
    throw new UserError('无法获取公开 JSON 数据')
  }
}
