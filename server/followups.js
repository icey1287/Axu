// Only a question written by the harness can turn the next short answer into
// approval. Text from a model, plugin, notification or web page has no authority.
const key = (via) => 'lastQuestion.' + via
export function rememberQuestion(db, s, via, message, question) {
  if (question) db.pref(key(via), { space: s.id, thread: s.thread, message, question, at: Date.now() })
}
export function takeQuestion(db, s, via) {
  const last = db.pref(key(via))
  if (!last) return
  db.pref(key(via), null)
  if (last.space !== s.id || last.thread !== s.thread || Date.now() - last.at > 15 * 60000) return
  if (db.history(s, 1)[0]?.id === last.message) return last.question
}

export const local = (body, meta = {}, question) => ({
  body,
  meta: { local: true, ...meta },
  ...(question ? { question } : {}),
})
export const phrase = (text) =>
  text
    .trim()
    .replace(/^(?:阿序|axu)[，,：:\s]+/i, '')
    .replace(/[。！!.~～\s]+$/u, '')
export const agree = (text) =>
  /^(?:好[的啊呀嘞哇哒吧]?|可以[的呀啊]?|行[啊呀]?|同意|没问题|确定|确认|对[的]?|是[的]?|ok|就这么办)$/i.test(
    text,
  )
export const decline = (text) =>
  /^(?:先)?(?:算了|取消|不用了?|不要了?|别做了?|不做了?|不了|放弃|不要开始|不启用|别启用|不需要了?)(?:吧|了)?$/.test(
    text,
  )
export function taskTitle(job) {
  const title = job.prompt
    .replace(/\s+/g, ' ')
    .trim()
    .replace(/^(?:请|帮我|麻烦你)?(?:做|写|开发|创建|实现|搭建)(?:一?[个款份])?/, '')
  return (title || job.prompt).slice(0, 46)
}
const named = (job) => '「' + taskTitle(job) + '」'
const invitation = (ids) => ({ kind: 'job', ids })
const pending = (db, s, via) =>
  db.all(
    "SELECT * FROM jobs WHERE space=? AND thread=? AND via=? AND status='pending' AND at>? ORDER BY id DESC",
    s.id,
    s.thread,
    via,
    Date.now() - 86400000,
  )
function choose(entries) {
  const shortlist = entries.slice(0, 6)
  return local(
    '有几件事在等你确认。想先做哪件？\n' +
      shortlist.map((j) => '· ' + named(j)).join('\n') +
      '\n回复「先做…」或「取消…」，说个关键词就行。',
    {},
    invitation(shortlist.map((j) => j.id)),
  )
}

export function offerJob({ db, s, via, jobs, id, parent }) {
  const job = jobs.get(id)
  const who = job.agent === 'codex' ? 'Codex Desktop' : 'Antigravity Desktop'
  const lead = job.plugin
    ? '我可以请 ' +
      who +
      (parent ? ' 修改「' + parent + '」。' : ' 做这个插件。') +
      '写好后，我来跑一遍检查。'
    : job.purpose === 'browser'
      ? '我可以请 ' + who + ' 打开浏览器，只查阅公开资料。'
      : '我可以把这件事交给 ' + who + '，在「' + s.name + '」的项目里完成。'
  const bound = !job.plugin && db.pref('project.' + s.id)
  const prompt = job.prompt.slice(0, 250) + (job.prompt.length > 250 ? '…' : '')
  const atMac = via !== 'mac' && bound
  const choices = pending(db, s, via).map((j) => j.id)
  const next = atMac ? '这是已绑定的项目，请在 Mac 的「桌面任务」中确认。' : '现在开始吗？'
  return local(
    (job.plugin ? '' : prompt + '\n\n') + lead + (bound && !atMac ? '\n项目目录 ' + bound : '') + '\n' + next,
    { job: id, ...(job.plugin ? { plugin: job.plugin } : {}) },
    atMac ? undefined : invitation(choices),
  )
}

export function taskProgress(db, s) {
  const items = db.all(
    'SELECT * FROM jobs WHERE space=? AND thread=? ORDER BY id DESC LIMIT 6',
    s.id,
    s.thread,
  )
  const names = {
    pending: '等你确认',
    queued: '排队中',
    running: '桌面处理中',
    done: '已完成',
    handed: '已交给桌面',
    failed: '未完成',
    cancelled: '已取消',
    interrupted: '已中断',
  }
  const list =
    items
      .map(
        (j) =>
          '「' +
          taskTitle(j) +
          '」' +
          (names[j.status] || '待查看') +
          (j.result ? '\n' + j.result.slice(0, 300) : ''),
      )
      .join('\n\n') || '这段对话还没有桌面任务。'
  return list
}

export function taskReply({ db, s, via, jobs, question, text }) {
  if (!jobs) return
  const value = phrase(text)
  const active = question?.kind === 'job'
  const choice = value.match(
    /^(?:请|帮我)?(?:先)?(做|开始|确认|取消|不要做|别做)(?:一下)?[「“]?([^「」“”！？?，,。]{2,44}?)[」”]?(?:那个|这个|那项|这个插件|那个插件)?(?:任务|这件事)?(?:吧|了)?$/,
  )
  const start =
    /^(?:(?:好[的啊]?|行|可以|没问题)[，,\s]*)?(?:(?:请|那就|现在|直接|确认|可以)?(?:开始|开工|动手|派工|执行|去做|安排|交给\s*(?:Codex|Antigravity))(?:做|开发|执行)?(?:吧|了)?|就这么做|按这个做|去吧)$/i.test(
      value,
    )
  const cancel = decline(value) || /^(?:先)?(?:取消|撤销|别做|不要做)(?:这个|这项|刚才的)?任务$/.test(value)
  const lookup =
    /^(?:帮我)?(?:看看|查看|列出)?(?:我的|现在的)?(?:待确认的?任务|待办任务|有什么需要确认的|有哪些任务待确认)[？?]?$/.test(
      value,
    )
  if (!start && !cancel && !choice && !lookup && !(active && agree(value))) return
  const tasks = pending(db, s, via)
  if (lookup) {
    if (!tasks.length) return local('这段对话里没有等待确认的任务。')
    if (tasks.length > 1) return choose(tasks)
    return offerJob({ db, s, via, jobs, id: tasks[0].id })
  }
  const negative = cancel || (!!choice && ['取消', '不要做', '别做'].includes(choice[1]))
  const plain = start || cancel || agree(value)
  // Do not reinterpret an unrelated "yes" or "cancel" as a standing order.
  if (plain && !active) return
  let selected = tasks
  if (!plain && choice) {
    const keyword = choice[2].trim()
    selected = tasks.filter((t) => t.prompt.includes(keyword))
    if (!selected.length) return
    if (!active && !negative && selected.length === 1)
      return offerJob({ db, s, via, jobs, id: selected[0].id })
  }
  if (!selected.length) return local('这件事已处理或确认时间已过，我没有再派一次。')
  if (selected.length > 1) return choose(selected)
  const job = selected[0]
  if (!negative && !question?.ids?.includes(job.id)) return offerJob({ db, s, via, jobs, id: job.id })
  jobs.action(job.id, negative ? 'cancel' : 'approve', via, { replying: true })
  const who = job.agent === 'codex' ? 'Codex Desktop' : 'Antigravity Desktop'
  return local(negative ? '好，已取消' + named(job) + '。' : '好，正在交给 ' + who + '。做好了告诉你。', {
    job: job.id,
  })
}
