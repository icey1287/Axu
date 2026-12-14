import { existsSync, mkdirSync, realpathSync, statSync } from 'node:fs'
import { isAbsolute, join, resolve, sep, dirname, basename } from 'node:path'
import { rememberQuestion, taskTitle } from './followups.js'
import { review } from './plugin-actions.js'
import { homedir } from 'node:os'
import { need, safeError } from './errors.js'
import { dispatchCodex, dispatchAntigravity, executable, sidecarReady } from './desktop.js'

const inside = (path, parent) => path === parent || path.startsWith(parent + sep)
function canonicalParent(path) {
  if (existsSync(path)) return realpathSync(path)
  return join(canonicalParent(dirname(path)), basename(path))
}
export function projectFolder(c, dir) {
  need(isAbsolute(dir) && existsSync(dir) && statSync(dir).isDirectory(), '请选择一个已存在的项目文件夹')
  const path = realpathSync(dir)
  const home = realpathSync(c.home)
  need(
    path !== '/' && !inside(homedir(), path) && !inside(path, home) && !inside(home, path),
    '请指定独立项目目录，避开主目录和阿序的数据目录',
  )
  return path
}
export const jobQuery =
  'SELECT j.*,d.external,d.cursor,d.marker,d.phase,d.plugin,d.purpose FROM jobs j LEFT JOIN desktop d ON d.job=j.id '
export function createJobs({ db, config: c, notify = () => {}, runAgent, plugins }) {
  const current = new Map()
  let closed = false
  const pathFor = (s) =>
    db.pref('project.' + s.id) || resolve(canonicalParent(resolve(c.projects)), 'space-' + s.id)
  const folderFor = (job) => (job.plugin ? plugins.pathFor(job.plugin) : pathFor({ id: job.space }))
  function bind(s, dir) {
    const path = dir ? projectFolder(c, dir) : null
    db.pref('project.' + s.id, path)
    return pathFor(s)
  }
  function create(s, agent, prompt, via = 'mac', plugin = null, purpose = 'development') {
    need(['codex', 'agy'].includes(agent), '不支持的执行器')
    if (!runAgent) {
      if (agent === 'codex')
        need(executable(c.codex) && executable(c.python), '请安装 Codex Desktop 与 Python 3.9 或更高版本')
      else
        need(
          !db.pref('sidecarDisconnected.' + s.id) && sidecarReady(c, s.id),
          '请先在设置中连接此工作区的 Antigravity Desktop。',
        )
    }
    need(prompt?.trim(), '请说明希望它完成的任务')
    const cwd = plugin ? plugins.pathFor(plugin) : pathFor(s)
    return db.atomic(() => {
      const id = db.run(
        "INSERT INTO jobs(space,thread,agent,prompt,status,via,at,cwd) VALUES(?,?,?,?,'pending',?,?,?)",
        s.id,
        s.thread,
        agent,
        prompt,
        via,
        Date.now(),
        cwd,
      ).lastInsertRowid
      db.run(
        "INSERT INTO desktop(job,marker,phase,plugin,purpose) VALUES(?,?,'pending',?,?)",
        id,
        '【来自阿序 · ' + new Date().toLocaleString('sv-SE', { hour12: false }) + '】',
        plugin,
        purpose,
      )
      return id
    })
  }
  const get = (id) => need(db.get(jobQuery + 'WHERE j.id=?', id), '找不到该任务', 404)
  function write(job, status, result, question) {
    const s = { ...db.space(job.space), thread: job.thread }
    const title = {
      done: '已返回',
      handed: '已交给桌面',
      failed: '执行失败',
      cancelled: '已取消',
      interrupted: '已中断',
    }[status]
    const body = question
      ? result
      : (job.agent === 'codex' ? 'Codex' : 'Antigravity') +
        ' · 「' +
        taskTitle(job) +
        '」' +
        title +
        (result ? '\n\n' + result : '')
    db.atomic(() => {
      db.run('UPDATE jobs SET status=?,result=?,finished=? WHERE id=?', status, result, Date.now(), job.id)
      const message = db.say(s, 'assistant', body, null, {
        job: job.id,
        background: true,
        plugin: job.plugin,
      })
      rememberQuestion(db, s, job.via, message, question)
    })
    if (job.via.startsWith('wx:')) notify(job.via, '【' + s.name + '】' + body)
  }
  function start() {
    for (const job of db.all(jobQuery + "WHERE j.status='running'")) {
      if (
        job.marker &&
        ['queued', 'opened', 'started'].includes(job.phase) &&
        (job.external || job.agent === 'agy')
      )
        void run(job, true)
      else write(job, 'interrupted', '派发时阿序退出，未自动重发。请先在桌面核对。')
    }
    pump()
  }
  function pump() {
    if (closed) return
    for (const job of db.all(jobQuery + "WHERE j.status='queued' ORDER BY j.id")) {
      if (current.size >= 3) return
      if (![...current.values()].some((v) => v.cwd === job.cwd)) void run(job)
    }
  }
  function previous(job) {
    return db.get(
      jobQuery +
        "WHERE j.space=? AND j.thread=? AND j.agent=? AND j.cwd=? AND d.purpose=? AND j.id<? AND d.external IS NOT NULL AND (d.phase IN ('queued','started','opened') OR (j.agent='agy' AND j.status='handed')) ORDER BY j.id DESC LIMIT 1",
      job.space,
      job.thread,
      job.agent,
      job.cwd,
      job.purpose,
      job.id,
    )?.external
  }
  async function run(job, observe = false) {
    db.run("UPDATE jobs SET status='running' WHERE id=?", job.id)
    const controller = new AbortController()
    current.set(job.id, { controller, cwd: job.cwd })
    const report = (data) => {
      if (closed) return
      if (data.event === 'prepared')
        db.run(
          'UPDATE desktop SET external=?,cursor=?,phase=? WHERE job=?',
          data.threadId,
          data.cursor,
          'prepared',
          job.id,
        )
      else if (['queued', 'opened', 'started'].includes(data.event))
        db.run('UPDATE desktop SET phase=? WHERE job=?', data.event, job.id)
    }
    try {
      need(job.cwd === folderFor(job), '工作目录已更改，请重新派单')
      if (!existsSync(job.cwd) && (job.plugin || !db.pref('project.' + job.space)))
        mkdirSync(job.cwd, { recursive: true, mode: 0o700 })
      need(projectFolder(c, job.cwd) === job.cwd, '目录发生变化，需要重新确认')
      const scope = db.space(job.space)
      if (job.plugin && !observe) db.pref('buildBase.' + job.id, plugins.fingerprint(job.plugin))
      const title = '[阿序 / ' + scope.name + '] ' + job.prompt.replace(/\s+/g, ' ').slice(0, 44)
      const instruction = job.plugin
        ? await plugins.brief(job.plugin, job.prompt, controller.signal)
        : job.purpose === 'browser'
          ? '这是已确认的浏览器查阅任务。用户指定 Chrome 或本机浏览器时，请使用浏览器扩展连接已有 Chrome，在新标签页核对，无法连接时明确说明。不要读取无关标签或个人信息。只读核对公开资料，返回链接、来源和未能验证的内容。不要修改文件、登录、提交表单、购买或发消息。\n\n' +
            job.prompt
          : '请在当前工作区内完成，不上传或外发，不读取凭据。结束时用中文说明产物、验证和限制。\n\n' +
            job.prompt
      const external = observe ? job.external : previous(job)
      const request = { ...job, instruction, title, external, observe }
      const response = runAgent
        ? await runAgent(c[request.agent], request, controller.signal, report)
        : await (job.agent === 'codex' ? dispatchCodex : dispatchAntigravity)(
            c,
            request,
            controller.signal,
            report,
          )
      controller.signal.throwIfAborted()
      const { status, result } =
        typeof response === 'string' ? { status: 'done', result: response } : response
      let text = result,
        question
      if (job.plugin && status === 'done') {
        const built = await plugins.stage(job.plugin, result, db.pref('buildBase.' + job.id))
        text = built.body
        question = review(built.item)
        db.pref('buildBase.' + job.id, null)
      }
      write(job, status, text, question)
    } catch (e) {
      if (closed) return
      if (controller.signal.aborted) write(job, 'handed', '已停止跟踪。桌面任务仍可能运行，请在桌面端停止。')
      else write(job, 'failed', safeError(e, '无法派发，请检查项目目录与桌面应用状态。'))
    } finally {
      current.delete(job.id)
      if (!closed) queueMicrotask(pump)
    }
  }
  function action(id, op, via = 'mac', { replying = false } = {}) {
    const job = get(id)
    need(
      via === 'mac' || (job.via === via && (job.plugin || !db.pref('project.' + job.space))),
      '绑定已有项目的任务或其他入口发起的任务，请在 Mac 上操作。',
      403,
    )
    if (op === 'approve') {
      need(job.status === 'pending', '此任务已处理')
      need(job.cwd === folderFor(job), '工作目录已更改，请重新派发')
      need(Date.now() - job.at < 24 * 3600 * 1000, '确认已过期，请重新派单')
      db.run("UPDATE jobs SET status='queued' WHERE id=?", id)
      queueMicrotask(pump)
    } else if (op === 'detach') {
      need(job.status === 'running' && current.has(id), '此任务未在运行')
      current.get(id).controller.abort()
    } else {
      need(
        op === 'cancel' && ['pending', 'queued'].includes(job.status),
        '已经交给桌面，请在桌面端停止任务。',
      )
      if (replying)
        db.run("UPDATE jobs SET status='cancelled',result='',finished=? WHERE id=?", Date.now(), job.id)
      else write(job, 'cancelled', '')
    }
    return get(id)
  }
  return {
    create,
    action,
    start,
    bind,
    pathFor,
    get,
    close() {
      closed = true
      for (const { controller } of current.values()) controller.abort()
    },
    busy: () => current.size,
  }
}
