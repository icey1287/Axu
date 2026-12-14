import { stamp } from './context.js'
import { need, safeError } from './errors.js'

export function createRoutines({ db, plugins, notify = () => {} }) {
  const running = new Map()
  let timer,
    closed = false
  const get = (id) => need(db.get('SELECT * FROM routines WHERE id=?', id), '定时任务不存在', 404)
  function add(s, { slug, clock, text = '', via = 'mac' }) {
    need(plugins.active(slug)?.enabled, '请先启用插件')
    need(/^([01]\d|2[0-3]):[0-5]\d$/.test(clock), '请使用 HH:mm 时间')
    need(text.length <= 1200, '参数过长')
    need(
      !db.get(
        'SELECT 1 FROM routines WHERE space=? AND slug=? AND clock=? AND input=?',
        s.id,
        slug,
        clock,
        text,
      ),
      '已有相同任务',
    )
    return db.run(
      'INSERT INTO routines(space,thread,slug,clock,input,via,at) VALUES(?,?,?,?,?,?,?)',
      s.id,
      s.thread,
      slug,
      clock,
      text,
      via,
      Date.now(),
    ).lastInsertRowid
  }
  function toggle(id, state) {
    get(id)
    db.run('UPDATE routines SET enabled=? WHERE id=?', Number(state), id)
    if (!state) running.get(id)?.abort()
  }
  function change(id, patch) {
    const row = get(id)
    need(!running.has(id), '请先暂停正在执行的任务。')
    const clock = patch.clock ?? row.clock
    const value = patch.prompt ?? row.input
    need(/^([01]\d|2[0-3]):[0-5]\d$/.test(clock), '请使用 24 小时制的具体时间。')
    need(value.length <= 1200, '任务内容过长。')
    need(
      !db.get(
        'SELECT id FROM routines WHERE id<>? AND space=? AND input=? AND clock=? AND slug=?',
        id,
        row.space,
        value,
        clock,
        row.slug,
      ),
      '已有相同任务。',
    )
    db.run('UPDATE routines SET input=?,clock=? WHERE id=?', value, clock, id)
    return get(id)
  }
  function remove(id) {
    running.get(id)?.abort()
    db.run('DELETE FROM routines WHERE id=?', id)
  }
  async function execute(id, { manual = false, now = Date.now() } = {}) {
    const r = get(id)
    const s = { ...db.space(r.space), thread: r.thread }
    const plugin = plugins.active(r.slug)
    const day = stamp(now).slice(0, 10)
    need(!closed && !running.has(id), '已经在运行')
    if (!manual && (!r.enabled || r.lastDay === day || !plugin?.enabled)) return
    need(plugin?.enabled, '插件未启用，任务已跳过')
    const ctrl = new AbortController()
    running.set(id, ctrl)
    // Claim first. A crash must not silently repeat plugin writes on restart.
    if (!manual || r.clock <= stamp(now).slice(11, 16))
      db.run('UPDATE routines SET lastDay=? WHERE id=?', day, id)
    let output
    try {
      output = await plugins.invoke(r.slug, s, r.input, ctrl.signal)
    } catch (e) {
      output = { body: '运行失败 · ' + safeError(e), meta: { error: true } }
    } finally {
      running.delete(id)
    }
    if (ctrl.signal.aborted) return
    const body = plugin.manifest.name + ' · ' + r.clock + '\n\n' + output.body
    db.atomic(() => {
      db.run('UPDATE routines SET result=? WHERE id=?', output.body, id)
      db.say(s, 'assistant', body, null, { ...output.meta, background: true })
    })
    if (r.via.startsWith('wx:')) notify(r.via, '【' + s.name + '】' + body)
    return output.body
  }
  async function tick(now = Date.now()) {
    const local = stamp(now)
    const due = db.all(
      "SELECT id FROM routines WHERE enabled=1 AND clock<=? AND coalesce(lastDay,'')<? ORDER BY clock,id",
      local.slice(11, 16),
      local.slice(0, 10),
    )
    for (const row of due) {
      if (closed) break
      if (!running.has(row.id) && db.get('SELECT id FROM routines WHERE id=?', row.id))
        await execute(row.id, { now })
    }
  }
  function start() {
    const loop = async () => {
      try {
        await tick()
      } catch {
        console.warn('定时插件调度异常')
      }
      if (!closed) timer = setTimeout(loop, 30000)
    }
    void loop()
  }
  return {
    get,
    add,
    toggle,
    change,
    remove,
    execute,
    start,
    tick,
    busy: () => running.size,
    close() {
      closed = true
      clearTimeout(timer)
      for (const c of running.values()) c.abort()
    },
  }
}
