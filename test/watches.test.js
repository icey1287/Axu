import test from 'node:test'
import assert from 'node:assert/strict'
import { fixture } from './helpers.js'
import { createWatches } from '../server/watches.js'
import { publicURL, resolvePublic } from '../server/network.js'
import { parseFeed } from '../server/browser.js'

test('页面检查可补跑，重复不通知，失败不覆盖上次快照', async (t) => {
  const ctx = fixture(t)
  const s = ctx.db.space(1)
  let content = '招聘岗位 A',
    checks = 0
  const notices = []
  const watches = createWatches({
    ...ctx,
    notify: (to, msg) => notices.push(msg),
    read: async () => {
      checks++
      if (!content) throw Error()
      return { text: content, links: [], url: 'https://example.org/', title: '公告' }
    },
  })
  const id = watches.add(s, {
    clock: '09:00',
    url: 'https://example.org/',
    prompt: '只看新增',
    via: 'wx:owner',
  })
  const at = (day, hour) => new Date(2026, 11, day, hour).getTime()
  await watches.tick(at(1, 7))
  await watches.tick(at(1, 13))
  await watches.tick(at(1, 14))
  assert.equal(checks, 1)
  await watches.tick(at(2, 13))
  assert.equal(notices.length, 1)
  const snapshot = watches.get(id).snapshot
  content = ''
  await watches.tick(at(3, 10))
  assert.equal(watches.get(id).state, 'failed')
  assert.equal(watches.get(id).snapshot, snapshot)
  content = '招聘岗位 A\n招聘岗位 B'
  await watches.tick(at(4, 10))
  assert.equal(notices.length, 3)
  assert.match(notices[2], /岗位 B/)
  assert.doesNotMatch(notices[2], /岗位 A/)
})
test('网页入口拒绝回环、内网、非 HTTPS、混合 DNS 和非标准端口', async () => {
  for (const url of [
    'http://example.com',
    'https://127.0.0.1',
    'https://[::1]/',
    'https://[::ffff:127.0.0.1]',
    'https://x.local',
    'https://10.0.0.5',
    'file:///etc',
    'https://0x7f000001',
    'https://name@example.com',
    'https://example.com:3000',
  ])
    assert.throws(() => publicURL(url))
  await assert.rejects(
    resolvePublic('example.com', async () => [{ address: '8.8.8.8' }, { address: '10.0.0.1' }]),
  )
})
test('RSS 和 Atom 保留标题、正文和链接', () => {
  const url = 'https://example.com'
  const rss = parseFeed(
    '<rss><channel><title>主页</title><item><title>新文章</title><link>https://example.org/a</link></item></channel></rss>',
    url,
  )
  assert.equal(rss.links[0].title, '新文章')
  const atom = parseFeed(
    '<feed><entry><title>新文章</title><link href="/abc"/><summary>摘要</summary></entry></feed>',
    url,
  )
  assert.equal(atom.links[0].url, 'https://example.com/abc')
})

test('请求的摘要失败时保留上次记录，下次继续处理未读更新', async (t) => {
  const ctx = fixture(t)
  const s = ctx.db.space(1)
  let text = '校招公告'
  let online = true
  const watches = createWatches({
    ...ctx,
    config: { key: 'test' },
    read: async () => ({ text, links: [], url: 'https://example.org/', title: '公告' }),
    model: async () => {
      if (!online) throw Object.assign(Error(), { statusCode: 429 })
      return '摘要 ' + text
    },
  })
  const id = watches.add(s, { clock: '09:00', url: 'https://example.org/', prompt: '岗位变化' })
  const check = (day) => watches.tick(new Date(2026, 11, day, 11).getTime())
  await check(1)
  const first = watches.get(id).snapshot
  assert.ok(first)
  text = '工程实习'
  online = false
  await check(2)
  assert.equal(watches.get(id).state, 'failed')
  assert.equal(watches.get(id).snapshot, first)
  assert.match(watches.get(id).result, /额度/)
  online = true
  await check(3)
  assert.match(watches.get(id).result, /摘要 工程实习/)
})
