import test from 'node:test'
import assert from 'node:assert/strict'
import { fixture } from './helpers.js'
import { createWatches } from '../server/watches.js'
import { publicURL, resolvePublic } from '../server/network.js'
import { staticPage, decodePage } from '../server/static-page.js'
import { getPublic } from '../server/web-request.js'
import { createBrowser, pageError, parseFeed } from '../server/browser.js'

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

test('多地址网站交由 Node 从已验证的地址中选择，不重新查询 DNS', async () => {
  const records = [
    { address: '8.8.8.8', family: 4 },
    { address: '1.1.1.1', family: 4 },
  ]
  let count = 0
  const options = await resolvePublic('example.org', async () => {
    count++
    return records
  })
  assert.equal(options.autoSelectFamily, true)
  const lookup = (host, opts) =>
    new Promise((resolve, reject) =>
      options.lookup(host, opts, (err, value) => (err ? reject(err) : resolve(value))),
    )
  assert.deepEqual(await lookup('example.org', { all: true }), records)
  assert.equal(await lookup('example.org', {}), records[0].address)
  await assert.rejects(lookup('elsewhere.org', { all: true }))
  assert.equal(count, 1)
  await assert.rejects(
    resolvePublic('example.org', async () => {
      throw Error('private')
    }),
    /解析 example.org/,
  )
})
test('联网检查区分单个网页超时、DNS 和浏览器启动问题，错误不包含地址参数', async () => {
  const sites = []
  const browser = createBrowser({}, async (_, url) => {
    sites.push(url)
    if (sites.length === 1) throw pageError({ name: 'TimeoutError' }, 'one.test')
    return { url, title: 'Example', text: 'sample', links: [] }
  })
  const result = await browser.check(new AbortController().signal)
  assert.equal(result.url, sites[1])
  assert.notEqual(sites[0], sites[1])
  const failure = pageError(Error('net::ERR_TIMED_OUT https://site.net/?secret=private'), 'site.net')
  assert.match(failure.message, /site\.net.*超时/)
  assert.doesNotMatch(failure.message, /secret|private/)
  assert.match(pageError(Error('browserType.launch'), 'site.net').message, /Chrome/)
})

test('静态网页提取主要内容、段落和可公开的链接，脚本和隐藏内容不进摘录', async () => {
  const html =
    '<html><title>时间 &amp; 地址</title><body><nav>导航词</nav><main><script>alert("脚本内容")</script><header hidden>隐藏内容</header><style>CSS内容</style><p>明天下午三点半在西门见。</p><p>请记得带上水杯。</p><a href="/schedule">查看日程</a><a href="https://localhost/path">内页</a></main></body></html>'
  const page = await staticPage(html, 'https://example.org/hello')
  assert.equal(page.title, '时间 & 地址')
  assert.match(page.text, /西门见。\n请记得带上水杯。/)
  assert.doesNotMatch(page.text, /脚本内容|导航词|隐藏内容|CSS内容/)
  assert.deepEqual(page.links, [{ title: '查看日程', url: 'https://example.org/schedule' }])
  assert.equal(
    decodePage({ type: 'text/html;charset=gbk', body: Buffer.from([0xd6, 0xd0, 0xce, 0xc4]) }),
    '中文',
  )
  assert.equal(
    await staticPage(
      '<html><body><div>正在加载中……</div><script>fake()</script></body></html>',
      'https://example.org/',
    ),
    undefined,
  )
  await assert.rejects(
    staticPage('<html><title>人机验证</title><body>请先登录</body></html>', 'https://example.org/'),
    /登录/,
  )
})
test('网页传输开始前检查域名、公开地址和中止信号', async () => {
  await assert.rejects(getPublic('https://elsewhere.org/', { domains: ['example.com'] }), /未获授权/)
  await assert.rejects(getPublic('https://localhost/test', {}), /内网/)
  await assert.rejects(getPublic('https://example.org/', { signal: AbortSignal.abort() }), /aborted/i)
})
