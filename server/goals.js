import { need, safeError } from './errors.js'
import { contextLevel } from './context.js'
import { goalTurn } from './goal-turn.js'
import { nextDue, scheduleLabel } from './schedule.js'

const allowed = (s) =>
  need(typeof s === 'string' && s.trim() && s.length <= 4000, '请用 4000 字以内说明要做的事。') && s.trim()

export function createGoals({ db, executeTurn, now = Date.now, notify = () => {} }) {
  const running = new Map()
  let timer,
    closed = false
  const get = (id) => need(db.get('SELECT * FROM goals WHERE id=?', id), '找不到这项定时任务。')
  const history = (id) => {
    get(id)
    return db
      .all(
        'SELECT id,scheduled,started,ended,status,attempts,steps,result FROM goal_runs WHERE goal=? ORDER BY id DESC LIMIT 32',
        id,
      )
      .map((r) => ({ ...r, steps: JSON.parse(r.steps) }))
  }
  function schedule(cadence, clock, due) {
    const next = nextDue(cadence, clock, now())
    if (cadence === 'once' && due != null) {
      need(Number.isSafeInteger(due) && due > now(), '请选择未来的时间。')
      return due
    }
    return next
  }
  function duplicate(s, { prompt, subject, clock, cadence = 'daily', via = 'mac', due }) {
    const key = (v) => v?.normalize('NFKC').toLowerCase().replace(/\s+/g, '')
    const level = contextLevel(db, s)
    const matches = db.all(
      `SELECT g.*, t.subject FROM goals g LEFT JOIN goal_topics t ON t.goal=g.id
       WHERE space=? AND clock=? AND cadence=? AND via=? AND level=?
       AND (level='space' OR thread=?) AND state NOT IN ('cancelled','finished')
       AND (cadence!='once' OR due=?)`,
      s.id,
      clock,
      cadence,
      via,
      level,
      s.thread,
      due ?? null,
    )
    return matches.find((g) => key(g.prompt) === key(prompt) || (subject && key(g.subject) === key(subject)))
  }
  function add(s, { prompt, subject, clock, cadence = 'daily', via = 'mac', due }) {
    const level = contextLevel(db, s)
    need(level !== 'single', '这段对话处于「仅本条」。先切回工作区或仅本对话，再创建长期任务。')
    const body = allowed(prompt)
    const next = schedule(cadence, clock, due)
    need(
      !duplicate(s, { prompt: body, subject, clock, cadence, via, due: next }),
      '已有相同任务，可以查看或修改。',
    )
    return db.atomic(() => {
      const id = db.run(
        'INSERT INTO goals(space,thread,via,level,prompt,clock,cadence,due,at) VALUES(?,?,?,?,?,?,?,?,?)',
        s.id,
        s.thread,
        via,
        level,
        body,
        clock,
        cadence,
        next,
        now(),
      ).lastInsertRowid
      if (subject) db.run('INSERT INTO goal_topics VALUES(?,?)', id, subject)
      return id
    })
  }
  function stop(id, state) {
    get(id)
    running.get(id)?.abort()
    db.atomic(() => {
      db.run('UPDATE goals SET enabled=0,state=?,retry=NULL,progress=NULL WHERE id=?', state, id)
      db.run(
        "UPDATE goal_runs SET status=?,ended=?,checkpoint=NULL WHERE goal=? AND status IN ('running','interrupted','retry')",
        state,
        now(),
        id,
      )
    })
  }
  function toggle(id, enabled) {
    if (!enabled) return stop(id, 'paused')
    const goal = get(id)
    if (goal.enabled) return
    need(goal.state !== 'cancelled', '任务已取消。可以重新创建。')
    const due = goal.due > now() ? goal.due : nextDue(goal.cadence, goal.clock, now())
    db.run("UPDATE goals SET enabled=1,state='idle',due=?,retry=NULL WHERE id=?", due, id)
  }
  function change(id, { prompt, subject, clock, cadence, due }) {
    const g = get(id)
    need(!running.has(id), '请先暂停正在执行的任务。')
    const nextPrompt = allowed(prompt ?? g.prompt)
    const timing = !!(clock || cadence || due)
    const next = timing ? schedule(cadence || g.cadence, clock || g.clock, due) : g.due
    const reset = nextPrompt !== g.prompt
    need(
      !db.get(
        "SELECT id FROM goals WHERE id!=? AND space=? AND prompt=? AND clock=? AND cadence=? AND via=? AND state NOT IN ('cancelled','finished') AND (cadence!='once' OR due=?)",
        id,
        g.space,
        nextPrompt,
        clock || g.clock,
        cadence || g.cadence,
        g.via,
        next,
      ),
      '已有相同任务。',
    )
    db.atomic(() => {
      if (reset) db.run('DELETE FROM goal_topics WHERE goal=?', id)
      if (subject) db.run('INSERT OR REPLACE INTO goal_topics VALUES(?,?)', id, subject)
      db.run(
        "UPDATE goal_runs SET status='cancelled',ended=?,checkpoint=NULL WHERE goal=? AND status IN ('running','retry','interrupted')",
        now(),
        id,
      )
      db.run(
        'UPDATE goals SET prompt=?,clock=?,cadence=?,due=?,state=?,retry=NULL,snapshot=?,fingerprint=?,sourceHash=?,result=?,checked=?,progress=NULL WHERE id=?',
        nextPrompt,
        clock || g.clock,
        cadence || g.cadence,
        next,
        g.enabled ? 'idle' : 'paused',
        reset ? null : g.snapshot,
        reset ? null : g.fingerprint,
        reset ? null : g.sourceHash,
        reset ? null : g.result,
        reset ? null : g.checked,
        id,
      )
    })
    return get(id)
  }
  function remove(id) {
    running.get(id)?.abort()
    db.run('DELETE FROM goals WHERE id=?', id)
  }
  function claim(goal, manual) {
    return db.atomic(() => {
      const at = now()
      // Manual runs do not consume the next scheduled slot, unless already due.
      const consumes = !manual || (goal.enabled && goal.due <= at)
      const scheduled = consumes ? goal.due : at
      let run = db.get(
        "SELECT * FROM goal_runs WHERE goal=? AND status IN ('running','interrupted','retry') ORDER BY id DESC LIMIT 1",
        goal.id,
      )
      if (run) {
        db.run("UPDATE goal_runs SET status='running',attempts=attempts+1,ended=NULL WHERE id=?", run.id)
      } else {
        const id = db.run(
          "INSERT INTO goal_runs(goal,scheduled,started,status,attempts,manual,consumes) VALUES(?,?,?,'running',1,?,?)",
          goal.id,
          scheduled,
          at,
          Number(manual),
          Number(consumes),
        ).lastInsertRowid
        run = { id }
      }
      db.run("UPDATE goals SET state='running',retry=NULL,progress='准备资料' WHERE id=?", goal.id)
      return db.get('SELECT * FROM goal_runs WHERE id=?', run.id)
    })
  }
  function settle(goal, run, task, answer) {
    const at = now(),
      body = answer.body.slice(0, 16000)
    const effects = db.all('SELECT receipt FROM goal_effects WHERE run=?', run.id)
    const attention = task.attention() || (answer.meta.error && effects.length)
    const failed = !!(answer.meta.error || attention)
    const retry = failed && !attention && !run.manual && run.attempts < 3
    const changed = !failed && !task.silent(body)
    const status = attention
      ? 'attention'
      : retry
        ? 'retry'
        : failed
          ? 'failed'
          : changed
            ? 'done'
            : 'unchanged'
    const result = attention
      ? [
          task.attention() || '上次保存后任务中断了，已暂停。请核对后再恢复。',
          ...effects.flatMap((x) => {
            const r = x.receipt && JSON.parse(x.receipt)
            return r ? ['已核对 ' + (r.path || r.title)] : []
          }),
        ].join('\n')
      : body
    const consumed = run.consumes && !retry
    const finished = consumed && goal.cadence === 'once'
    const enabled = attention || finished ? 0 : goal.enabled
    const state = attention
      ? 'attention'
      : finished && !failed
        ? 'finished'
        : !goal.enabled
          ? 'paused'
          : status
    const due =
      consumed && !finished ? nextDue(goal.cadence, goal.clock, Math.max(at, goal.due), goal.due) : goal.due
    const fingerprint = failed ? goal.fingerprint : task.fingerprint(body)
    const snapshot = failed ? goal.snapshot : task.snapshot()
    const receipt =
      changed || (!retry && failed && (attention || goal.state !== 'failed' || goal.result !== result))
    db.atomic(() => {
      db.run(
        'UPDATE goal_runs SET status=?,ended=?,result=?,meta=?,checkpoint=CASE WHEN ? THEN checkpoint ELSE NULL END WHERE id=?',
        status,
        at,
        result,
        JSON.stringify(answer.meta),
        Number(retry),
        run.id,
      )
      db.run(
        'UPDATE goals SET enabled=?,state=?,due=?,retry=?,checked=?,result=?,fingerprint=?,snapshot=?,sourceHash=?,progress=NULL WHERE id=?',
        enabled,
        state,
        due,
        retry ? at + 60000 * 2 ** (run.attempts - 1) : null,
        at,
        result,
        fingerprint,
        snapshot,
        failed ? goal.sourceHash : task.sourceHash(),
        goal.id,
      )
      if (receipt) {
        const s = db.thread(db.space(goal.space), goal.thread)
        const text = scheduleLabel(goal) + ' · ' + goal.prompt.slice(0, 50) + '\n\n' + result
        db.say(s, 'assistant', text, null, {
          ...answer.meta,
          goal: goal.id,
          background: true,
          level: goal.level,
          local: true,
          error: failed,
        })
        if (goal.via.startsWith('wx:')) notify(goal.via, '【' + s.name + '】' + text)
      }
    })
    return result
  }
  async function execute(id, { manual = false } = {}) {
    const goal = get(id)
    if (
      closed ||
      running.has(id) ||
      (!manual && goal.state !== 'running' && (!goal.enabled || goal.due > now() || goal.retry > now()))
    )
      return
    need(goal.state !== 'cancelled', '这项任务已取消。')
    const run = claim(goal, manual)
    if (!run) return
    const ctrl = new AbortController()
    running.set(id, ctrl)
    const signal = AbortSignal.any([ctrl.signal, AbortSignal.timeout(6 * 60 * 1000)])
    const task = goalTurn({ db, goal, run, signal, now })
    try {
      const didWrite = db.get('SELECT 1 FROM goal_effects WHERE run=?', run.id)
      const answer = didWrite
        ? { body: '上次写入后中断。', meta: { error: true } }
        : await executeTurn({ goal, task, signal })
      signal.throwIfAborted()
      return settle(goal, run, task, answer)
    } catch (e) {
      if (ctrl.signal.aborted) {
        if (closed)
          db.run("UPDATE goal_runs SET status='interrupted' WHERE id=? AND status='running'", run.id)
        return
      }
      return settle(goal, run, task, {
        body: signal.aborted ? '本次执行超时。' : safeError(e),
        meta: { error: true },
      })
    } finally {
      running.delete(id)
    }
  }
  async function tick() {
    if (closed) return
    const list = db.all(
      "SELECT id FROM goals WHERE (enabled=1 AND due<=? AND coalesce(retry,0)<=? AND state!='cancelled') OR state='running' ORDER BY due,id",
      now(),
      now(),
    )
    for (const { id } of list) {
      if (closed) break
      if (!running.has(id) && db.get('SELECT id FROM goals WHERE id=?', id)) await execute(id)
    }
  }
  function start() {
    if (timer || closed) return
    const check = () => tick().catch(() => {})
    timer = setInterval(check, 20000)
    timer.unref()
    void check()
  }
  return {
    get,
    history,
    add,
    duplicate,
    change,
    toggle,
    remove,
    cancel: (id) => stop(id, 'cancelled'),
    execute,
    tick,
    start,
    busy: () => running.size > 0,
    close() {
      closed = true
      clearInterval(timer)
      for (const c of running.values()) c.abort()
    },
  }
}
