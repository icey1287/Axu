import { request } from 'node:https'
import { publicURL, resolvePublic } from './network.js'
import { need, UserError } from './errors.js'

// GET-only JSON. No bearer credentials, cookies, redirects, arbitrary ports or
// DNS re-resolution between validation and the actual TCP connection.
export async function readJSON(url, signal) {
  const u = publicURL(url)
  const address = await resolvePublic(u.hostname.replace(/^\[|\]$/g, ''))
  const timeout = AbortSignal.timeout(18000)
  return new Promise((resolve, reject) => {
    const fail = () => reject(new UserError('无法获取公开 JSON 数据'))
    const req = request(
      u,
      {
        agent: false,
        headers: { Accept: 'application/json' },
        signal: signal ? AbortSignal.any([signal, timeout]) : timeout,
        lookup: (_host, opts, cb) => {
          const family = address.includes(':') ? 6 : 4
          if (opts.all) cb(null, [{ address, family }])
          else cb(null, address, family)
        },
      },
      (res) => {
        if (res.statusCode !== 200) {
          res.destroy()
          fail()
          return
        }
        let size = 0
        const parts = []
        res.on('data', (chunk) => {
          size += chunk.length
          if (size > 512 * 1024) {
            res.destroy()
            fail()
            return
          }
          parts.push(chunk)
        })
        res.once('error', fail)
        res.once('end', () => {
          try {
            const obj = JSON.parse(Buffer.concat(parts).toString('utf8'))
            need(typeof obj === 'object' && obj, '需要 JSON 对象')
            resolve(obj)
          } catch {
            fail()
          }
        })
      },
    )
    req.once('error', fail)
    req.end()
  })
}
