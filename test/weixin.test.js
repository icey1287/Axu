import test from 'node:test'
import assert from 'node:assert/strict'
import { createCipheriv, randomBytes } from 'node:crypto'
import { createWeixin, channelFor } from '../server/weixin.js'
import { parseWire, decodeImage, origin } from '../server/ilink.js'
import { fixture } from './helpers.js'
import { chatStory, desktopStory } from '../scripts/demos/weixin.js'

const user = { user: 'me', bot: 'my-bot', token: 'not-a-real-token', base: 'https://ilinkai.weixin.qq.com' }
const message = {
  from_user_id: 'me',
  to_user_id: 'my-bot',
  context_token: 'context',
  message_id: '111111',
  message_type: 1,
  item_list: [{ type: 1, text_item: { text: '记下 你好' } }],
}
const blocked = (signal) =>
  new Promise((_, fail) => signal.addEventListener('abort', () => fail(Error()), { once: true }))

test('只响应扫码所有者，同一消息及重启后的重放均被过滤，失效上下文不会吞掉回执', async (t) => {
  const ctx = fixture(t)
  ctx.db.pref('wx.account', user)
  let count = 0,
    fail = true
  const sent = []
  const opts = {
    ...ctx,
    api: async ({ endpoint, body, signal }) => {
      if (endpoint === 'getupdates') return blocked(signal)
      if (fail) throw Error()
      sent.push(body.msg)
    },
    submit: async ({ text }) => {
      count++
      return { space: 1, body: '记录成功', meta: {} }
    },
  }
  const wx = createWeixin(opts)
  wx.start()
  await wx.receive({
    msgs: [{ ...message, from_user_id: 'stranger' }, { ...message, group_id: 'g' }, message, message],
    get_updates_buf: 'cursor',
  })
  assert.equal(count, 1)
  assert.equal(wx.status().pending, 1)
  assert.ok(!JSON.stringify(wx.status()).includes(user.token))
  wx.close()
  fail = false
  const next = createWeixin(opts)
  next.start()
  await next.receive({ msgs: [message] })
  await next.flush()
  assert.equal(count, 1)
  assert.equal(sent[0].context_token, 'context')
  assert.equal(sent[0].to_user_id, 'me')
  assert.equal(sent[0].message_state, 2)
  assert.equal(next.status().pending, 0)
  next.disconnect()
  next.notify(channelFor(user), '不应送达')
  assert.equal(ctx.db.all('select * from outbox').length, 0)
})
test('扫码和验证码只绑定官方返回的本人，不向 UI 暴露令牌', async (t) => {
  const ctx = fixture(t)
  const wx = createWeixin({
    ...ctx,
    api: async ({ endpoint, signal }) => {
      if (endpoint.startsWith('get_bot_qrcode'))
        return { qrcode: 'test', qrcode_img_content: 'https://example.com' }
      if (endpoint.includes('&verify_code=123'))
        return {
          status: 'confirmed',
          bot_token: user.token,
          ilink_bot_id: user.bot,
          ilink_user_id: user.user,
          baseurl: user.base,
        }
      if (endpoint.startsWith('get_qrcode_status')) return { status: 'need_verifycode' }
      return blocked(signal)
    },
  })
  await wx.pair()
  assert.equal(wx.status().state, 'verify')
  wx.verify('123')
  await new Promise((r) => setImmediate(r))
  assert.equal(wx.status().connected, true)
  assert.equal(wx.status().qr, undefined)
  assert.ok(!JSON.stringify(wx.status()).includes(user.token))
  wx.disconnect()
})
test('保留 uint64 编号，校验服务地址，图片支持两种密钥编码', () => {
  const obj = parseWire('{"message_id":18446744073709551615}')
  assert.equal(obj.message_id, '18446744073709551615')
  assert.throws(() => origin('https://evil.invalid/weixin.qq.com'))
  const key = randomBytes(16)
  const enc = createCipheriv('aes-128-ecb', key, null)
  const buf = Buffer.concat([enc.update(Buffer.from('测试照片')), enc.final()])
  for (const k of [key, Buffer.from(key.toString('hex'))])
    assert.equal(decodeImage({ media: { aes_key: k.toString('base64') } }, buf).toString(), '测试照片')
})

test('演示中的微信消息经过收发队列和插件，临时练琴不影响旅费合计', async () => {
  const turns = await chatStory()
  assert.deepEqual(
    turns.map((t) => t.expenses.length),
    [1, 2, 2, 2],
  )
  assert.deepEqual(
    turns.at(-1).expenses.map((x) => x.category),
    ['交通', '餐饮'],
  )
  assert.equal(turns.at(-1).practice[0].piece, '夜曲')
})

test('微信派工和启用都能直接说好，自动检查通过就能用', async () => {
  const stream = await desktopStory()
  assert.match(stream[1].text, /开始吗/)
  assert.equal(stream[2].text, '好，开始吧')
  assert.doesNotMatch(JSON.stringify(stream), /[a-f0-9]{10,}|\/|任务\s*\d|对话\s*\d|ext-/)
  assert.match(stream[4].text, /要启用吗/)
  assert.equal(stream[5].text, '好')
  assert.match(stream[6].text, /已启用/)
  assert.match(stream[8].text, /交通 · 船票/)
})

test('微信说停止生成立即打断本人的后台回复，不排到生成结束后，不误停 Mac 或其他账号', async (t) => {
  const { createHarness } = await import('../server/harness.js')
  const ctx = fixture(t)
  ctx.db.pref('wx.account', user)
  const started = Promise.withResolvers()
  const harness = createHarness({
    ...ctx,
    config: { key: 'fake' },
    model: async (c, system, text, { signal }) => {
      const wait = blocked(signal)
      started.resolve(signal)
      return wait
    },
  })
  const sent = []
  const wx = createWeixin({
    ...ctx,
    submit: harness.submit,
    api: async ({ endpoint, body, signal }) => {
      if (endpoint === 'getupdates') return blocked(signal)
      sent.push(body.msg.item_list[0].text_item.text)
    },
  })
  wx.start()
  const envelope = (id, text) => ({
    ...message,
    message_id: id,
    item_list: [{ type: 1, text_item: { text } }],
  })
  const pending = wx.receive({ msgs: [envelope('a', '讲一个长故事')] })
  const cancel = envelope('b', '停止生成')
  try {
    const signal = await started.promise
    await wx.receive({ msgs: [{ ...cancel, from_user_id: 'someone-else' }] })
    assert.equal(signal.aborted, false)
    await wx.receive({ msgs: [cancel, cancel] })
    assert.equal(signal.aborted, true)
    await pending
    await wx.flush()
    assert.equal(sent.length, 1)
    assert.match(sent[0], /已停止生成/)
    assert.equal(ctx.db.history(ctx.db.space(1), 10).length, 2)
    await wx.receive({ msgs: [envelope('c', '/停止')] })
    await wx.flush()
    assert.match(sent[1], /没有正在生成/)
  } finally {
    harness.close()
    wx.close()
    await pending
  }
})

test('在 Mac 测试微信连接仅发给扫码人，失败不重复发送、无待发消息和私聊内容', async (t) => {
  const ctx = fixture(t)
  ctx.db.pref('wx.account', { ...user, context: 'reply' })
  const sent = []
  const wx = createWeixin({
    ...ctx,
    api: async ({ endpoint, body, signal }) => {
      if (endpoint === 'getupdates') return blocked(signal)
      assert.equal(endpoint, 'sendmessage')
      sent.push(body.msg)
      if (sent.length > 1) throw Error('unavailable')
    },
  })
  await assert.rejects(wx.testConnection(), /请先连接微信/)
  wx.start()
  try {
    await wx.testConnection('somebody', 'PRIVATE')
    assert.equal(sent[0].to_user_id, 'me')
    assert.equal(sent[0].context_token, 'reply')
    assert.match(sent[0].item_list[0].text_item.text, /微信连接测试/)
    assert.doesNotMatch(JSON.stringify(sent), /PRIVATE|somebody/)
    await assert.rejects(wx.testConnection(), /微信未确认/)
    assert.equal(wx.status().pending, 0)
    assert.equal(ctx.db.all('select * from messages').length, 0)
    wx.disconnect()
    await assert.rejects(wx.testConnection(), /请先连接微信/)
    assert.equal(sent.length, 2)
  } finally {
    wx.close()
  }
})

test('微信不自动附上仅出现在搜索结果里的候选链接', async (t) => {
  const ctx = fixture(t)
  ctx.db.pref('wx.account', user)
  const sent = []
  const wx = createWeixin({
    ...ctx,
    api: async ({ endpoint, body, signal }) => {
      if (endpoint === 'getupdates') return blocked(signal)
      sent.push(body.msg.item_list[0].text_item.text)
    },
    submit: async () => ({
      space: 1,
      body: '没有匹配结果',
      meta: { searchOnly: true, links: [{ title: '飞书帮助', url: 'https://example.org/' }] },
    }),
  })
  t.after(() => wx.close())
  wx.start()
  await wx.receive({ msgs: [message] })
  await wx.flush()
  assert.equal(sent.length, 1)
  assert.match(sent[0], /没有匹配结果/)
  assert.doesNotMatch(sent[0], /飞书|example.org/)
})
