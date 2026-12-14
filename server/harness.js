import { classify } from './decision.js'
import { pluginAction } from './plugin-actions.js'
import { converse, recap, kindName, stamp, contextLevel, levels } from './context.js'
import { need, safeError, UserError } from './errors.js'

const guide = [
  '「/插件」看已有功能，或直接说「帮我加一个功能，每天整理…」。',
  '「#旅行手记」切换工作区，或「#代码工坊 请求」只借用一次。',
  '「/新建 海边两日 旅行」创建空间，「/空间」查看全部。',
  '「/上下文 工作区记忆」「/上下文 仅本对话」「/上下文 仅本条」切换。临时独立提问用「/单问 问题」。',
  '「/新对话」「/对话」「/继续 2」管理当前空间的对话。',
  '「记下 在候船厅弹了夜曲」「计划 明天看海」「笔记 展馆周一休息」。',
  '「偏好 常喝手冲」跨空间共享。「/找 夜曲」查记忆，「/回顾」只串联亲历。',
  '「/文档 海边两日散步路线」「/搜索 杭州周末市集」「/读取 https://…」。',
  '「/定时 21:00 /练琴 本周」运行插件，「/暂停 P1」「/恢复 P1」管理定时插件。',
  '「/关注 09:00 https://… 仅看实习岗位」「/订阅」「/暂停 1」「/恢复 1」。',
  '「/codex 写一个节拍器」或「/agy …」，再发「/确认 1」「/取消 1」「/任务」。',
].join('\n')
const local = (body, meta = {}) => ({ body, meta: { local: true, ...meta } })
const aliases = { 记下: 'moment', 记录: 'moment', 记住: 'note', 笔记: 'note', 偏好: 'profile', 计划: 'plan' }
export function parseInput(text) {
  const mapped = text.match(/^\/?(记下|记录|笔记|记住|偏好|计划)(?:\s+|[：:，,])([\s\S]+)$/)
  if (mapped) return { kind: aliases[mapped[1]], body: mapped[2].trim() }
  if (/^(?:帮我|请)?记(?:下|录一下|一下|住)[：:\s]*/.test(text) && !/[?？]$/.test(text)) {
    const body = text.replace(/^(?:帮我|请)?记(?:下|录一下|一下|住)[：:\s]*/, '')
    if (body) return { kind: /记住/.test(text) ? 'note' : 'moment', body }
  }
  if (/^以后(?:推荐.{1,15}时)?(?:请)?记(?:住|得)/.test(text) && !/[?？]$/.test(text))
    return { kind: 'profile', body: text }
  if (
    /^(?:帮我)?(?:把这次旅行|把这趟旅行)?(?:生成|整理|写一篇)?(?:旅行回顾|旅行回忆录|回忆册|回顾这次旅行)[。！!]?$/u.test(
      text,
    )
  )
    return { op: 'recap' }
  const code = text.match(/^(?:\/|@|让|交给|请|用)?(codex|agy|antigravity)(?:\s+|[：:,，])([\s\S]+)$/i)
  if (code) return { op: code[1].toLowerCase() === 'codex' ? 'codex' : 'agy', body: code[2].trim() }
  const doc = text.match(
    /^(?:请)?(?:帮我)?(?:写|做|创建|生成|整理)(?:一篇|一个|一份)?(.{0,100}?(?:攻略|文档|文章|报告|策划书|简历|提纲|提案))([，。！\s\S]*)$/,
  )
  if (doc) return { op: 'document', body: text }
  if (/^每天/.test(text) && text.includes('https://'))
    return { op: 'watch', body: text.replace(/^每天(?:早上|上午|晚上)?\s*/, '') }
  const cmd = text.match(/^\/([^\s]+)(?:\s+([\s\S]*))?$/)
  if (cmd) return { op: cmd[1], body: cmd[2]?.trim() || '' }
  return {}
}

function route(db, id, thread, text, via, allowCommands) {
  const wx = via.startsWith('wx:')
  const focus = wx ? 'focus.wx' : 'focus.mac'
  // Share a conversation when first opened on Weixin, then hold its
  // position independently of the Mac's most recently selected thread.
  const channelKey = (space) => 'thread.' + via + '.' + space.id
  function channel(space) {
    if (!wx) return space
    const saved = db.pref(channelKey(space))
    if (saved) return db.thread(space, saved)
    db.pref(channelKey(space), space.thread)
    return space
  }
  let s = channel(db.space(id || db.pref(focus) || 1))
  if (thread) s = db.thread(s, thread)
  if (!allowCommands) return { s, text }
  const tagged = text.match(/^#([^\s#]+)(?:\s+([\s\S]+))?$/)
  const change = text.match(/^(?:\/切换\s+|切换到|切到)\s*#?(\S+)$/)
  const create = text.match(/^(?:\/新建\s+|新建工作区\s*)#?(\S+)(?:\s+(旅行|开发|日常))?$/)
  if (tagged || change || create) {
    if (create) s = db.create(create[1], { 旅行: 'travel', 开发: 'code' }[create[2]] || 'general')
    else
      s = need(
        db.spaces().find((item) => item.name === (tagged || change)[1]),
        '没找到这个工作区。用 /空间 查看或 /新建 名字 创建。',
      )
    s = channel(s)
    if (tagged?.[2]) return { s, text: tagged[2].trim(), once: true }
    db.pref(focus, s.id)
    return {
      s,
      answer: '已' + (create ? '新建并切到' : '切到') + '「' + s.name + '」，接下来的消息会留在这里。',
    }
  }
  if (text === '/新对话') {
    s = db.newThread(s, { focus: !wx })
    if (wx) db.pref(channelKey(s), s.thread)
    return { s, answer: '已开启对话 ' + s.thread + '。保留工作区记忆，旧对话可用 /对话 找回。' }
  }
  if (/^\/继续\s+\d+$/.test(text)) {
    const number = Number(text.split(/\s+/)[1])
    s = wx ? db.thread(s, number) : db.activate(s, number)
    if (wx) db.pref(channelKey(s), s.thread)
    return { s, answer: '已回到「' + s.name + '」的对话 ' + s.thread + '。' }
  }
  return { s, text }
}
export function createHarness({
  db,
  config,
  jobs,
  watches,
  browse,
  model,
  plugins,
  routines,
  preview,
  router = classify,
}) {
  // Serialize only within a thread. Other spaces and long jobs remain responsive.
  const lanes = new Map()
  const running = new Map()
  async function submit({ space, thread, text = '', image, via = 'mac', mode = 'auto', at, range }) {
    text = text.trim()
    need(text || image, '请先输入内容')
    need(text.length <= 12000, '消息太长，请分段发送')
    const target = route(db, space, thread, text, via, mode === 'auto')
    const { s } = target
    if (target.answer && !image)
      return { space: s.id, thread: s.thread, ...local(target.answer), control: true }
    const key = s.id + '.' + s.thread
    const input = target.text || (image ? '一张照片' : '')
    const previous = lanes.get(key) || Promise.resolve()
    const request = previous
      .catch(() => {})
      .then(async () => {
        const ctrl = new AbortController()
        running.set(key, ctrl)
        try {
          const answer = await turn({ s, text: input, image, at, range, via, mode, signal: ctrl.signal })
          return { space: s.id, thread: s.thread, once: target.once, ...answer }
        } finally {
          running.delete(key)
        }
      })
    lanes.set(key, request)
    try {
      return await request
    } finally {
      if (lanes.get(key) === request) lanes.delete(key)
    }
  }
  async function turn({ s, text, image, via, mode, at, range, signal }) {
    let photo, source
    const level = mode === 'auto' && /^\/单问(?:\s|$)/.test(text) ? 'single' : contextLevel(db, s)
    const literal = mode === 'auto' && level === 'single' && !text.startsWith('/')
    const parsed = mode === 'auto' && !literal ? parseInput(text) : {}
    const save = (kind, body) => {
      const memory = db.remember(s, body, kind, photo, { at, source })
      return local(
        kind === 'profile'
          ? '已记为个人偏好，所有工作区都能用。'
          : '已放进「' + s.name + '」的' + kindName[kind] + '。',
        { memory, kind },
      )
    }
    let result
    db.atomic(() => {
      if (image) photo = db.photo(image)
      source = db.say(s, 'user', text, photo, {
        via: via === 'mac' ? 'mac' : 'wechat',
        level,
        local: !!(parsed.kind || parsed.op || image || mode !== 'auto'),
      })
      if (image || parsed.kind || mode === 'moment')
        result = save(parsed.kind || 'moment', parsed.kind ? parsed.body : text)
    })
    if (!result)
      try {
        let lastUpdate = 0
        const onText =
          via !== 'mac' || !preview
            ? undefined
            : (partial) => {
                const now = Date.now()
                if (signal.aborted || now - lastUpdate < 90) return
                lastUpdate = now
                preview(s.id + '.' + s.thread, partial)
              }
        const args = { db, s, text, before: source, config, signal, model, range, level, onText }
        if (!literal) result = await pluginAction({ text, plugins, jobs, s, via, signal, mode })
        let { op, body } = parsed
        if (['codex', 'agy', 'document'].includes(mode)) {
          op = mode
          body = text
        }
        // A plain independent question does not pass through classification,
        // automatic travel capture or model-selected tools.
        if (!result && !op && level === 'single') op = 'chat'
        if (!result && !op) {
          const noQuestion =
            !/[?？]|请问|如何|推荐|怎么|哪里|什么|会不会|有没有|打算|准备|想去|明天|预计|计划|能否|如果|吗[。！!]*$/.test(
              text,
            )
          const lived =
            noQuestion &&
            /(刚才|刚刚|刚到|去了|吃了|喝了|走过|看到了|拍了|逛了|住在|到达了|路过了|今天.{0,18}了)/.test(
              text,
            )
          if (level === 'space' && s.type === 'travel' && lived) result = save('moment', text)
          else if (
            /^(?:帮我|请|可以帮我|麻烦你)(?:开发|实现|编写代码|写个程序|搭建|修复|修改代码|重构)/.test(text)
          )
            op = 'coding'
          else if (/^(?:帮我|请)?(?:搜一下|搜索|查一下|帮我搜|上网查)/.test(text)) {
            op = '搜索'
            body = text.replace(/^(?:帮我|请)?(?:搜一下|搜索|查一下|帮我搜|上网查)\s*/, '')
          } else if (text.startsWith('https://')) {
            op = '读取'
            body = text
          } else op = await router(config, text, signal)
          signal.throwIfAborted()
          if (op === 'plugin' && (!plugins || !/(?:插件|功能|阿序)/.test(text))) op = 'chat'
          if (op === 'plugin') {
            result = await pluginAction({ text, plugins, jobs, s, via, signal, mode: 'plugin' })
          }
          if (op === 'moment' && level === 'space' && s.type === 'travel' && noQuestion)
            result = save('moment', text)
          if (op === 'moment') op = 'chat'
          body ??= text
        }
        if (!result)
          switch (op) {
            case '单问':
              need(body, '请在 /单问 后写下问题。这条不读取历史或记忆。')
              result = await converse({ ...args, text: body })
              break
            case '上下文': {
              const target = Object.keys(levels).find((key) => levels[key] === body)
              need(!body || target, '可选 工作区记忆、仅本对话、仅本条。')
              result = local(
                '当前对话使用「' +
                  levels[contextLevel(db, s, target)] +
                  '」。\n/上下文 工作区记忆、/上下文 仅本对话、/上下文 仅本条。\n仅影响对话和文档起草。明确指令和插件仍按各自权限运行。对话保存在 Mac 上。',
              )
              break
            }
            case 'chat':
              result = await converse(args)
              break
            case '帮助':
            case 'help':
              result = local(guide)
              break
            case '空间':
              result = local(
                db
                  .spaces()
                  .map((item) => (item.id === s.id ? '当前 → ' : '') + '#' + item.name)
                  .join('\n'),
              )
              break
            case '对话':
              result = local(
                db
                  .all('SELECT id,title FROM threads WHERE space=? ORDER BY at DESC LIMIT 15', s.id)
                  .map((t) => (t.id === s.thread ? '当前 → ' : '') + t.id + ' · ' + (t.title || '新对话'))
                  .join('\n') + '\n/继续 编号',
              )
              break
            case '找':
            case '记忆': {
              const matches = body ? db.find(s, body, 10) : db.recall(s, '')
              result = local(
                matches.length
                  ? matches
                      .map(
                        (m) =>
                          '[' +
                          m.id +
                          ' · ' +
                          kindName[m.kind] +
                          ' · ' +
                          stamp(m.at) +
                          '] ' +
                          m.body.slice(0, 200),
                      )
                      .join('\n')
                  : '没有匹配的记忆。',
                { refs: matches.map((m) => m.id) },
              )
              break
            }
            case '回顾':
            case 'recap':
              result = await recap({ ...args, polish: body === '润色' })
              break
            case '文档':
            case 'document':
              need(body, '请说明要写的主题，例如 /文档 周末看海的行李清单')
              result = await converse({ ...args, text: body, document: true })
              break
            case 'codex':
            case 'coding':
            case 'agy': {
              const agent = op === 'agy' ? 'agy' : 'codex'
              const id = jobs.create(s, agent, body, via)
              const dir = jobs.get(id).cwd
              result = local(
                (agent === 'agy' ? 'Antigravity' : 'Codex') +
                  ' · 任务 ' +
                  id +
                  ' 等待确认\n' +
                  body.slice(0, 240) +
                  '\n目录 ' +
                  dir +
                  '\n' +
                  (via !== 'mac' && db.pref('project.' + s.id)
                    ? '已有项目需要在 Mac 确认。'
                    : '发 /确认 ' + id + ' 开始，或 /取消 ' + id + '。'),
                { job: id },
              )
              break
            }
            case '确认':
            case '取消': {
              need(/^\d+$/.test(body), '请输入任务编号')
              jobs.action(Number(body), op === '确认' ? 'approve' : 'cancel', via)
              result = local('任务 ' + body + (op === '确认' ? ' 已送入队列。' : ' 已请求取消。'), {
                job: Number(body),
              })
              break
            }
            case '任务': {
              const items = db.all('SELECT * FROM jobs WHERE space=? ORDER BY id DESC LIMIT 10', s.id)
              result = local(
                items
                  .map(
                    (j) =>
                      j.id +
                      ' · ' +
                      j.status +
                      ' · ' +
                      j.prompt.slice(0, 70) +
                      (String(j.id) === body && j.result ? '\n' + j.result.slice(0, 1200) : ''),
                  )
                  .join('\n') || '这个工作区还没有任务。',
              )
              break
            }
            case '读取':
            case '搜索': {
              need(db.pref('tool.web') !== false, '请先在插件页启用网页读取')
              need(body, '请补充网址或搜索词。')
              result = await browse({ s, body, search: op === '搜索', signal })
              break
            }
            case '定时': {
              const task = body.match(/^(\d\d:\d\d)\s+(\/[\s\S]+)$/)
              const match = task && plugins.match(task[2])
              need(match, '请使用 /定时 09:00 /插件命令 参数')
              const id = routines.add(s, { ...match, clock: task[1], via })
              result = local('已设为每天 ' + task[1] + ' 执行，编号 P' + id)
              break
            }
            case '关注':
            case 'watch': {
              const url = body.match(/https:\/\/[^\s，。！、]+/u)?.[0]
              const time = body.match(/(?:^|\s)(\d{1,2})(?:(?:[:：](\d{2}))|点(?:半)?)/)
              need(url, '请用 /关注 09:00 https://… 希望留意的变化')
              let hour = Number(time?.[1] ?? 9)
              if (/^每天晚上/.test(text) && hour < 12) hour += 12
              const clock =
                String(hour).padStart(2, '0') + ':' + (time?.[2] || (time?.[0].includes('半') ? '30' : '00'))
              const prompt =
                body
                  .replace(url, '')
                  .replace(time?.[0] || '', '')
                  .trim() || '总结新增内容，标注原文链接'
              const id = watches.add(s, { clock, url, prompt, via })
              result = local(
                '已设为每天 ' + clock + ' 检查。编号 ' + id + '，变化会留在「' + s.name + '」。',
                { watch: id },
              )
              break
            }
            case '订阅': {
              const web = db
                .all('SELECT id,clock,prompt,url,enabled FROM watches WHERE space=?', s.id)
                .map((w) => ({ ...w, label: w.id, title: w.prompt.slice(0, 54) + '\n' + w.url }))
              const extensions = db
                .all('SELECT id,clock,slug,input,enabled FROM routines WHERE space=?', s.id)
                .map((r) => {
                  const plugin = plugins.active(r.slug)
                  return {
                    ...r,
                    label: 'P' + r.id,
                    title:
                      '/' +
                      (plugin?.manifest.command || r.slug) +
                      ' ' +
                      r.input.slice(0, 80) +
                      (plugin?.enabled ? '' : ' · 插件已停用'),
                  }
                })
              const lines = [...web, ...extensions]
                .sort((a, b) => a.clock.localeCompare(b.clock))
                .map((r) => r.label + ' · ' + r.clock + ' ' + (r.enabled ? '' : '已暂停 ') + r.title)
              result = local(lines.join('\n') || '还没有订阅。')
              break
            }
            case '暂停':
            case '恢复': {
              const parsed = body.match(/^(P?)(\d+)$/i)
              need(parsed, '请填写 /订阅 中的编号，例如 1 或 P1')
              const service = parsed[1] ? routines : watches
              const task = service.get(Number(parsed[2]))
              need(task.space === s.id, '请确认订阅编号与工作区')
              service.toggle(task.id, op === '恢复')
              result = local('已' + op + '订阅 ' + body + '。')
              break
            }
            default:
              throw new UserError('没有识别到这个指令。发 /帮助 查看用法。')
          }
      } catch (e) {
        result = local(signal.aborted ? '已停止生成。' : safeError(e), { error: true })
      }
    // Natural-language commands (including plugin invocations) are local too.
    // Do not send their raw arguments to the conversation model on the next turn.
    if (result.meta?.local || result.meta?.error || result.meta?.job || result.meta?.memory)
      db.run("UPDATE messages SET meta=json_set(meta,'$.local',json('true')) WHERE id=?", source)
    result.meta = { ...result.meta, level }
    const message = db.say(s, 'assistant', result.body, null, result.meta)
    return { ...result, message }
  }
  return {
    submit,
    busy: () => [...running.keys()],
    stop: (s) => running.get(s.id + '.' + s.thread)?.abort(),
    close: () => {
      for (const entry of running.values()) entry.abort()
    },
  }
}
