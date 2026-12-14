import { setTimeout as delay } from 'node:timers/promises'
import { createHash, randomUUID } from 'node:crypto'
import { need, safeError, UserError } from './errors.js'
import { request, origin, readImage, readMedia, outbound } from './ilink.js'

const pause = (ms, signal) => delay(ms, null, { signal }).catch(() => {})
export const channelFor = (account) =>
  account
    ? 'wx:' +
      createHash('sha256')
        .update(account.user + '|' + account.bot)
        .digest('hex')
        .slice(0, 24)
    : null

export function createWeixin({ db, config, submit, api = request, photo = readImage, download = readMedia }) {
  let account = db.pref('wx.account')
  let live,
    currentTurn,
    login,
    flushing = false,
    draining = false
  let state = account ? 'connecting' : 'off',
    reason = '',
    lastContact = 0
  const base = config.weixin
  function status() {
    const via = channelFor(account)
    return {
      state,
      reason,
      connected: !!account,
      owner: via,
      ready: !!account?.context,
      lastContact,
      pending: via ? db.get('SELECT count(*) n FROM outbox WHERE owner=?', via).n : 0,
      focus: db.pref('focus.wx') || 1,
      qr: login?.image,
      expires: login?.expires,
    }
  }
  async function pair() {
    need(!account, '微信已经连接')
    login?.ctrl.abort()
    const item = { ctrl: new AbortController(), host: base, expires: Date.now() + 5 * 60000 }
    login = item
    reason = ''
    state = 'loading'
    try {
      const data = await api({
        base,
        endpoint: 'get_bot_qrcode?bot_type=3',
        body: { local_token_list: [] },
        signal: item.ctrl.signal,
      })
      need(data.qrcode && data.qrcode_img_content, '未收到微信二维码')
      item.value = data.qrcode
      const { default: QRCode } = await import('qrcode')
      item.image = await QRCode.toDataURL(data.qrcode_img_content, {
        margin: 2,
        width: 310,
        errorCorrectionLevel: 'M',
      })
      if (login === item) {
        state = 'wait'
        void check(item)
      }
      return status()
    } catch (e) {
      if (login === item) {
        login = null
        state = 'off'
        reason = safeError(e, '暂时无法获取二维码，请检查网络。')
      }
      throw new UserError(reason || '扫码已取消')
    }
  }
  async function check(item, code) {
    const signal = item.ctrl.signal
    while (login === item && !signal.aborted && Date.now() < item.expires) {
      try {
        const endpoint =
          'get_qrcode_status?qrcode=' +
          encodeURIComponent(item.value) +
          (code ? '&verify_code=' + encodeURIComponent(code) : '')
        const r = await api({ base: item.host, endpoint, signal, timeout: 35000 })
        if (signal.aborted || login !== item) return
        if (r.status === 'confirmed') {
          need(r.bot_token && r.ilink_bot_id && r.ilink_user_id, '微信未返回完整的本人标识，已停止连接。')
          account = {
            base: origin(r.baseurl || item.host),
            bot: r.ilink_bot_id,
            user: r.ilink_user_id,
            token: r.bot_token,
          }
          db.pref('wx.account', account)
          login = null
          reason = ''
          start()
          return
        }
        if (['expired', 'verify_code_blocked', 'binded_redirect'].includes(r.status)) break
        if (r.status === 'scaned_but_redirect') item.host = origin('https://' + r.redirect_host)
        if (r.status === 'need_verifycode') {
          state = 'verify'
          reason = code ? '数字不匹配，请重新输入。' : ''
          return
        }
        if (r.status === 'scaned') {
          state = 'scanned'
          code = null
        }
      } catch (e) {
        if (e instanceof UserError) {
          reason = e.message
          break
        }
      }
      await pause(1000, signal)
    }
    if (login === item) {
      login = null
      state = 'off'
      reason = reason || '二维码已过期或不可用，请重新扫码。'
    }
  }
  function verify(code) {
    need(state === 'verify' && login && /^\d{1,12}$/.test(code), '请填写微信显示的数字')
    state = 'scanned'
    reason = ''
    void check(login, code)
  }
  // Only send to the account confirmed by iLink. A connection check never
  // queues itself for future delivery, and accepts no recipient or user text.
  function send(active, text, id) {
    return api({
      base: active.base,
      endpoint: 'sendmessage',
      token: active.token,
      signal: live.signal,
      body: outbound(active.user, active.context, text, id),
    })
  }
  async function testConnection() {
    const active = account
    need(active && live && !live.signal.aborted && state !== 'expired', '请先连接微信。')
    need(active.context, '请先在微信 ClawBot 里给阿序发一句话。')
    try {
      await send(
        active,
        '这是从 Mac 发来的微信连接测试。可以直接问我「我的电脑上有什么？」或「你现在能联网吗？」',
        randomUUID(),
      )
    } catch (error) {
      if (error.expired) throw error
      throw new UserError('微信未确认收到测试消息。请先在微信 ClawBot 里给我发一句话，再试一次。')
    }
    need(active === account && !live.signal.aborted, '微信连接已改变。')
  }
  function notify(owner, body) {
    if (!owner || owner !== channelFor(account)) return
    const chars = Array.from(body.slice(0, 7800))
    while (chars.length)
      db.run(
        'INSERT INTO outbox(owner,body,at) VALUES(?,?,?)',
        owner,
        chars.splice(0, 1350).join(''),
        Date.now(),
      )
    // Notify can be called inside a transaction. Only send committed rows.
    queueMicrotask(() => void flush())
  }
  async function flush() {
    if (flushing || !account?.context || !live || live.signal.aborted) return
    flushing = true
    const active = account,
      owner = channelFor(active)
    try {
      for (let i = 0; i < 12 && active === account; i++) {
        const row = db.get('SELECT * FROM outbox WHERE owner=? ORDER BY id LIMIT 1', owner)
        if (!row) return
        try {
          await send(active, row.body, owner.slice(3) + '-' + row.id)
          db.run('DELETE FROM outbox WHERE id=?', row.id)
        } catch {
          db.run('UPDATE outbox SET tries=tries+1 WHERE id=?', row.id)
          break
        }
      }
    } finally {
      flushing = false
    }
  }
  // Match the owner returned by the QR exchange, never the first arbitrary sender.
  function receive(payload) {
    if (!account) return
    const owner = channelFor(account)
    let interrupt = false
    db.atomic(() => {
      for (const msg of payload.msgs || []) {
        if (
          msg.from_user_id !== account.user ||
          msg.message_type !== 1 ||
          msg.group_id ||
          msg.room_id ||
          msg.chatroom_id
        )
          continue
        if (msg.to_user_id && msg.to_user_id !== account.bot) continue
        if (!msg.context_token && !account.context) continue
        const mid =
          msg.message_id ||
          msg.msg_id ||
          msg.client_id ||
          createHash('sha256').update(JSON.stringify(msg)).digest('hex')
        const id = owner + '/' + mid
        if (db.get('SELECT id FROM seen WHERE id=?', id)) continue
        db.run('INSERT INTO seen(id,at) VALUES(?,?)', id, Date.now())
        if (msg.context_token) account.context = msg.context_token
        // An interrupt must bypass the serialized inbox, but only after sender
        // verification and deduplication. It never targets an unrelated Mac turn.
        if (
          msg.item_list?.length === 1 &&
          /^(?:\/停止|(?:请|帮我)?(?:停止生成|停止回复|别再生成了|先停一下|停一下|停下吧|停止回答))[！。!]*$/.test(
            msg.item_list[0].text_item?.text?.trim(),
          )
        ) {
          interrupt = true
          continue
        }
        db.run('INSERT INTO inbox(owner,payload) VALUES(?,?)', owner, JSON.stringify(msg.item_list || []))
      }
      if (payload.get_updates_buf) account.cursor = payload.get_updates_buf
      db.pref('wx.account', account)
      db.run('DELETE FROM seen WHERE at<?', Date.now() - 30 * 86400000)
    })
    if (interrupt) {
      if (currentTurn?.owner === owner) currentTurn.controller.abort()
      else notify(owner, '没有正在生成的微信回复。已交给桌面的任务请在桌面应用中停止。')
    }
    return drain()
  }
  async function drain() {
    if (draining || !account || !live || live.signal.aborted) return
    draining = true
    const active = account,
      signal = live.signal,
      via = channelFor(active)
    try {
      while (active === account && !signal.aborted) {
        const row = db.get('SELECT * FROM inbox WHERE owner=? ORDER BY id LIMIT 1', via)
        if (!row) break
        const items = JSON.parse(row.payload)
        // Never re-run a partially delivered action after an unclean shutdown.
        if (row.processing) {
          db.run('DELETE FROM inbox WHERE id=?', row.id)
          notify(via, '上一条消息处理时服务重启了。请检查记录，需要时重新发送。')
          continue
        }
        db.run('UPDATE inbox SET processing=1 WHERE id=?', row.id)
        let reply
        try {
          const text = items
            .map((i) => i.text_item?.text || i.voice_item?.text || '')
            .filter(Boolean)
            .join('\n')
          const controller = new AbortController()
          currentTurn = { owner: via, controller }
          const token = AbortSignal.any([signal, controller.signal])
          const attachments = items.filter(
            (item) => item.image_item || item.file_item || (item.voice_item && !item.voice_item.text?.trim()),
          )
          need(attachments.length <= 1, '请一次发送一份附件，配文可以一起发。')
          const item = attachments[0]
          let image, attachment
          if (item?.image_item) image = await photo(item.image_item, token)
          else if (item) {
            const data = item.file_item || item.voice_item
            need(!data.len || Number(data.len) <= 8 * 1024 * 1024, '请发一份 8 MB 以内的附件。')
            const bytes = await download(data, token)
            if (item.file_item && /\.(?:png|jpe?g|webp)$/i.test(data.file_name)) image = bytes
            else {
              const name = item.file_item
                ? data.file_name
                : bytes.subarray(0, 12).toString('ascii').includes('SILK')
                  ? '语音.silk'
                  : bytes.toString('ascii', 0, 4) === 'RIFF'
                    ? '语音.wav'
                    : '语音.m4a'
              need(name, '请发送带文件名和扩展名的附件。')
              attachment = { name, bytes, voiceMessage: !!item.voice_item }
            }
          }
          need(text || image || attachment, '请发文字、照片、录音或文档。')
          token.throwIfAborted()
          const answer = await submit({
            text,
            image,
            attachment,
            via,
            signal: token,
          })
          const space = db.space(answer.space)
          const links = (answer.meta.searchOnly ? [] : answer.meta.links)
            ?.filter((link) => !answer.body.includes(link.url))
            .slice(0, 3)
            .map((l) => l.title.slice(0, 40) + ' ' + l.url)
            .join('\n')
          reply =
            '【' +
            space.name +
            (answer.once ? ' · 临时' : '') +
            '】' +
            answer.body +
            (links ? '\n\n' + links : '')
        } catch (e) {
          reply = currentTurn?.controller.signal.aborted
            ? '已停止生成。'
            : safeError(e, '暂时无法处理，请在 Mac 上查看。')
        } finally {
          currentTurn = undefined
        }
        if (!signal.aborted && active === account) {
          db.run('DELETE FROM inbox WHERE id=?', row.id)
          notify(via, reply)
        }
      }
    } finally {
      draining = false
    }
  }
  async function poll(active, signal) {
    let failures = 0
    void drain()
    while (!signal.aborted && active === account) {
      try {
        const payload = await api({
          base: active.base,
          endpoint: 'getupdates',
          token: active.token,
          body: { get_updates_buf: active.cursor || '' },
          signal,
          timeout: 38000,
        })
        if (signal.aborted || active !== account) break
        state = 'online'
        reason = ''
        failures = 0
        lastContact = Date.now()
        void receive(payload).catch(() => {
          reason = '本地收件处理失败，消息保留在收件箱。'
        })
        if (payload.msgs?.length) void flush()
        await pause(350, signal)
      } catch (e) {
        if (signal.aborted) break
        if (e.expired) {
          state = 'expired'
          reason = '微信登录失效，请断开后重新扫码。'
          break
        }
        if (e.name === 'TimeoutError') continue
        state = 'reconnecting'
        reason = '连接中断，正在自动重试。'
        await pause(Math.min(60000, 1200 * 2 ** Math.min(6, failures++)), signal)
      }
    }
  }
  function start() {
    if (!account) return
    live?.abort()
    live = new AbortController()
    state = 'connecting'
    void poll(account, live.signal)
  }
  function close() {
    live?.abort()
    login?.ctrl.abort()
    login = null
  }
  function disconnect() {
    close()
    const via = channelFor(account)
    account = null
    db.atomic(() => {
      if (via) {
        db.run('DELETE FROM outbox WHERE owner=?', via)
        db.run('DELETE FROM inbox WHERE owner=?', via)
      }
      db.pref('wx.account', null)
      db.pref('focus.wx', null)
    })
    reason = ''
    state = 'off'
  }
  return {
    start,
    close,
    status,
    pair,
    verify,
    disconnect,
    receive,
    notify,
    testConnection,
    flush,
    busy: () => draining || flushing,
  }
}
