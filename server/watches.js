import { need, safeError } from './errors.js'
import { publicURL } from './network.js'
import { readPublic, sources, summarizePage } from './browser.js'
import { stamp } from './context.js'

const normalize = (line) =>
  line
    .replace(/\s+/g, ' ')
    .replace(/\d+\s*(秒|分钟|小时)前/g, '最近')
    .trim()
export function difference(old, page) {
  const entries =
    page.format === 'bilibili'
      ? page.links.map((o) => o.url)
      : [...new Set(page.text.split('\n').map(normalize).filter(Boolean))]
  const previous = new Set(old ? JSON.parse(old) : [])
  const fresh = entries.filter((entry) => !previous.has(entry))
  const removed = [...previous].filter((entry) => !entries.includes(entry))
  if (page.format === 'bilibili')
    return {
      fresh,
      snapshot: JSON.stringify([...new Set([...entries, ...previous])].slice(0, 500)),
      changed: !!fresh.length,
    }
  const changes = fresh.length
    ? fresh.slice(0, 55).join('\n')
    : removed.length
      ? '本次页面未再显示以下条目，不能据此断言已下架。\n' + removed.slice(0, 24).join('\n')
      : ''
  return { fresh, changes, snapshot: JSON.stringify(entries), changed: !!changes }
}
export function createWatches({ db, config, notify = () => {}, read = readPublic, model }) {
  const running = new Map()
  let timer,
    closed = false
  const get = (id) => need(db.get('SELECT * FROM watches WHERE id=?', id), '订阅不存在', 404)
  function add(s, { clock, url, prompt, via = 'mac' }) {
    need(db.pref('tool.web') !== false, '请先在插件页启用网页读取')
    need(/^([01]\d|2[0-3]):[0-5]\d$/.test(clock), '时间请写为 09:00 这样的格式')
    const target = publicURL(url)
    need(prompt.trim() && prompt.length <= 800, '请简短说明希望关注的内容')
    if (target.hostname === 'space.bilibili.com' && /^\/\d+\/?$/.test(target.pathname))
      target.pathname = target.pathname.replace(/\/$/, '') + '/dynamic'
    need(
      !db.get(
        'SELECT id FROM watches WHERE space=? AND url=? AND clock=? AND prompt=?',
        s.id,
        target.href,
        clock,
        prompt,
      ),
      '已有相同的订阅',
    )
    return db.run(
      'INSERT INTO watches(space,thread,clock,url,prompt,via,at) VALUES(?,?,?,?,?,?,?)',
      s.id,
      s.thread,
      clock,
      target.href,
      prompt,
      via,
      Date.now(),
    ).lastInsertRowid
  }
  function toggle(id, enabled) {
    get(id)
    db.run('UPDATE watches SET enabled=? WHERE id=?', Number(enabled), id)
    if (!enabled) running.get(id)?.abort()
  }
  function change(id, patch) {
    const row = get(id)
    need(!running.has(id), '请先暂停正在执行的任务。')
    const clock = patch.clock ?? row.clock
    const value = patch.prompt ?? row.prompt
    need(/^([01]\d|2[0-3]):[0-5]\d$/.test(clock), '请使用 24 小时制的具体时间。')
    need(value.length <= 800, '任务内容过长。')
    need(
      !db.get(
        'SELECT id FROM watches WHERE id<>? AND space=? AND prompt=? AND clock=? AND url=?',
        id,
        row.space,
        value,
        clock,
        row.url,
      ),
      '已有相同任务。',
    )
    db.run('UPDATE watches SET prompt=?,clock=? WHERE id=?', value, clock, id)
    return get(id)
  }
  function remove(id) {
    running.get(id)?.abort()
    db.run('DELETE FROM watches WHERE id=?', id)
  }
  async function execute(id, { manual = false, now = Date.now() } = {}) {
    if (!manual && db.pref('tool.web') === false) return
    need(db.pref('tool.web') !== false, '网页读取已关闭')
    const w = get(id)
    need(!closed && !running.has(id), '正在检查，请稍候')
    const day = stamp(now).slice(0, 10)
    if (!manual && (!w.enabled || w.lastDay === day)) return
    const ctrl = new AbortController()
    running.set(id, ctrl)
    db.run("UPDATE watches SET state='running' WHERE id=?", id)
    const signal = AbortSignal.any([ctrl.signal, AbortSignal.timeout(110000)])
    let status = 'updated',
      result,
      links = [],
      snapshot = w.snapshot
    try {
      const page = await read(config, w.url, signal)
      signal.throwIfAborted()
      const diff = difference(w.snapshot, page)
      links = sources(page)
      if (!diff.changed) {
        status = 'unchanged'
        result = '页面已读，未发现新的内容。'
      } else if (page.format === 'bilibili') {
        const selected = page.links
          .filter((link) => diff.fresh.includes(link.url))
          .slice(0, w.snapshot ? 3 : 1)
        need(selected.length, '未读取到投稿')
        const parts = []
        for (const link of selected) {
          let detail
          try {
            detail = await read(config, link.url, signal)
          } catch {
            signal.throwIfAborted()
            detail = { format: 'bilibili', text: link.title, title: link.title, links: [], url: link.url }
          }
          const summary = await summarizePage(config, detail, w.prompt, signal, model)
          parts.push(link.title + '\n' + summary + '\n' + link.url)
        }
        result = parts.join('\n\n')
        links = selected
      } else {
        const extract = w.snapshot ? { ...page, text: diff.changes } : page
        result = await summarizePage(config, extract, w.prompt, signal, model)
      }
      signal.throwIfAborted()
      snapshot = diff.snapshot
    } catch (error) {
      status = 'failed'
      result = safeError(error, '读取失败，请检查网络或网站访问限制。未修改上次成功的记录。')
    } finally {
      running.delete(id)
    }
    if (ctrl.signal.aborted) {
      db.run("UPDATE watches SET state='idle' WHERE id=?", id)
      return
    }
    const s = { ...db.space(w.space), thread: w.thread }
    const body = (status === 'failed' ? '检查失败' : '订阅更新') + ' · ' + w.prompt + '\n\n' + result
    db.atomic(() => {
      db.run(
        'UPDATE watches SET state=?,snapshot=?,lastDay=?,result=?,checked=? WHERE id=?',
        status,
        snapshot,
        manual && w.clock > stamp(now).slice(11, 16) ? w.lastDay : day,
        result,
        now,
        id,
      )
      db.run('INSERT INTO reports(watch,status,result,at) VALUES(?,?,?,?)', id, status, result, now)
      db.run(
        'DELETE FROM reports WHERE watch=? AND id NOT IN (SELECT id FROM reports WHERE watch=? ORDER BY id DESC LIMIT 60)',
        id,
        id,
      )
      if (status !== 'unchanged') db.say(s, 'assistant', body, null, { watch: id, links, background: true })
    })
    if (status !== 'unchanged' && w.via.startsWith('wx:'))
      notify(w.via, '【' + s.name + '】' + body + '\n' + w.url)
    return { status, result }
  }
  async function tick(now = Date.now()) {
    if (closed) return
    const local = stamp(now)
    const due = db.all(
      "SELECT id FROM watches WHERE enabled=1 AND clock<=? AND coalesce(lastDay,'')<? ORDER BY clock,id",
      local.slice(11, 16),
      local.slice(0, 10),
    )
    for (const w of due) {
      if (closed) break
      if (!running.has(w.id) && db.get('SELECT id FROM watches WHERE id=?', w.id))
        await execute(w.id, { now })
    }
  }
  function start() {
    db.run("UPDATE watches SET state='idle' WHERE state='running'")
    const cycle = async () => {
      try {
        await tick()
      } catch {
        console.warn('订阅调度失败，将在下一轮重试')
      }
      if (!closed) timer = setTimeout(cycle, 30000)
    }
    void cycle()
  }
  return {
    add,
    toggle,
    change,
    remove,
    execute,
    tick,
    start,
    get,
    busy: () => running.size,
    close() {
      closed = true
      clearTimeout(timer)
      for (const c of running.values()) c.abort()
    },
  }
}
