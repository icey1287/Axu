import { lookup } from 'node:dns/promises'
import { createServer } from 'node:http'
import { connect } from 'node:net'
import { once } from 'node:events'
import ipaddr from 'ipaddr.js'
import { need, UserError } from './errors.js'

export function publicAddress(ip) {
  if (!ipaddr.isValid(ip)) return false
  const parsed = ipaddr.process(ip)
  return parsed.range() === 'unicast'
}
export function publicURL(input) {
  const u = URL.parse(input)
  need(
    u && u.protocol === 'https:' && !u.port && !u.username && !u.password && input.length < 2400,
    '请输入公开的 HTTPS 网页链接',
  )
  const host = u.hostname.replace(/^\[|\]$/g, '').replace(/\.$/, '')
  if (ipaddr.isValid(host)) need(publicAddress(host), '仅限公网地址')
  else
    need(
      host.includes('.') && !/(^|\.)(localhost|local|internal|home|lan|arpa|onion)$/.test(host),
      '不支持本机或内网地址',
    )
  return u
}
export async function resolvePublic(host, resolve = lookup) {
  let records
  try {
    records = await resolve(host, { all: true })
  } catch {
    throw new UserError('无法解析 ' + host + ' 的域名，请检查网址或网络。')
  }
  need(records.length && records.every((r) => publicAddress(r.address)), '域名未解析到可访问的公网地址')
  // Let Node choose among the verified addresses. Pinning only the first A
  // record made an entire site appear offline if that route was slow.
  return {
    autoSelectFamily: true,
    autoSelectFamilyAttemptTimeout: 500,
    lookup(name, opts, done) {
      if (name !== host) return done(new Error('Unexpected hostname'))
      if (opts.all) return done(null, records)
      const first = records[0]
      done(null, first.address, first.family)
    },
  }
}

// Chromium connects through an ephemeral CONNECT proxy. Resolve *and* dial the
// validated IP here, so a redirect or DNS change cannot target a private service.
export async function tunnel() {
  const sockets = new Set()
  const server = createServer((req, res) => res.writeHead(403).end())
  server.on('connection', (socket) => {
    sockets.add(socket)
    socket.on('error', () => socket.destroy())
    socket.on('close', () => sockets.delete(socket))
    socket.setTimeout(30000, () => socket.destroy())
  })
  server.on('connect', async (req, client, head) => {
    try {
      const match = req.url.match(/^([a-z0-9.-]+|\[[0-9a-f:]+\]):443$/i)
      need(match, '仅允许 HTTPS')
      const u = publicURL('https://' + match[1])
      const host = u.hostname.replace(/^\[|\]$/g, '')
      const network = await resolvePublic(host)
      if (client.destroyed) return
      const dest = connect({ host, port: 443, ...network })
      dest.setTimeout(30000, () => dest.destroy())
      dest.on('error', () => client.destroy())
      dest.on('close', () => client.destroy())
      client.once('close', () => dest.destroy())
      dest.once('connect', () => {
        client.write('HTTP/1.1 200 Connection Established\r\n\r\n')
        if (head.length) dest.write(head)
        client.pipe(dest)
        dest.pipe(client)
      })
    } catch {
      client.destroy()
    }
  })
  server.listen(0, '127.0.0.1')
  await once(server, 'listening')
  return {
    url: 'http://127.0.0.1:' + server.address().port,
    close() {
      server.close()
      for (const s of sockets) s.destroy()
    },
  }
}
