import { createMedia, recentMedia, mediaCaption } from './media.js'
import { scheduleLabel } from './schedule.js'
import { observe, memoryRequest } from './learning.js'
import { computerActions } from './computer-actions.js'
import { createAssistant } from './assistant-tools.js'
import { classify } from './decision.js'
import { contextWords, developmentRequest, naturalAction, schedules, workspaceWords } from './language.js'
import { pluginAction } from './plugin-actions.js'
import { local, offerJob, taskReply, rememberQuestion, takeQuestion, taskTitle } from './followups.js'
import { converse, recap, kindName, stamp, contextLevel, levels } from './context.js'
import { need, safeError, UserError } from './errors.js'

const guide = [
  '直接告诉我想做什么。比如——',
  '「新建一个旅行工作区，叫海边两日」「切到旅行手记」',
  '「记下，候船厅有架钢琴」「记住我喜欢巴赫」「帮我找找候船厅的记录」',
  '「你从聊天里记住了什么？」「忘掉关于红茶的记忆」「暂停主动记忆」',
  '「这条记在日常，今天练琴 35 分钟 夜曲」「这周练了多久？」',
  '「另开一个话题」「接着聊海边」「单独问一下，……」「恢复工作区记忆」',
  '「写一份海边两日攻略」「把这次旅行整理成一本回忆册」',
  '「有哪些插件？」「帮我做一个旅行记账插件」',
  '「每天晚上九点告诉我这周练了多久」「看看我的订阅」「暂停练琴提醒」',
  '「杭州明天要带伞吗？」「看一下我的电脑配置」「下载里最近有哪些文件？」「总结第二个」',
  '也可以发照片、文档或录音，再问「最后一行写了什么」「帮我总结一下」。',
  '「看看练琴软件里上周的练习时间」「把统计结果存进文稿」',
  '「让 Codex 写一个节拍器」「打开浏览器查一下实习岗位」「看看任务进度」',
  '等我问要不要开始时，说「好」或「算了」就行。微信里说「停止生成」可以打断回复。',
].join('\n')
const aliases = { 记下: 'moment', 记录: 'moment', 记住: 'note', 笔记: 'note', 偏好: 'profile', 计划: 'plan' }
export function parseInput(text) {
  text = text.replace(/^(?:阿序|axu)[，,：:\s]+/i, '')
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
  const code = text.match(
    /^(?:\/|@|(?:请(?:你)?|麻烦你|帮我)?(?:让|叫|找|交给|请|用)?)\s*(codex|agy|antigravity)(?:\s+desktop)?(?:[\s：:,，]+|(?=帮|写|改|开发|做|把|打开|查))([\s\S]+)$/i,
  )
  if (code && !/^(?:的|是什么|为什么|如何|怎么|支持|能否|会不会|好不好)/.test(code[2]))
    return { op: code[1].toLowerCase() === 'codex' ? 'codex' : 'agy', body: code[2].trim() }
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
  const words = workspaceWords(text)
  const tagged = words.destination
    ? [text, words.destination, words.text]
    : text.match(/^#([^\s#]+)(?:\s+([\s\S]+))?$/)
  const change = words.change ? [text, words.change] : text.match(/^(?:\/切换\s+|切换到|切到)\s*#?(\S+)$/)
  const create = words.create
    ? [text, words.create, words.kind]
    : text.match(/^(?:\/新建\s+|新建工作区\s*)#?(\S+)(?:\s+(旅行|开发|日常))?$/)
  if (tagged || change || create) {
    if (create) s = db.create(create[1], { 旅行: 'travel', 开发: 'code' }[create[2]] || 'general')
    else
      s = need(
        db.spaces().find((item) => item.name === (tagged || change)[1]),
        '没找到这个工作区。可以说「看看我的工作区」，也可以告诉我想新建一个什么工作区。',
      )
    s = channel(s)
    if (tagged?.[2]) return { s, text: tagged[2].trim(), once: true }
    db.pref(focus, s.id)
    return {
      s,
      answer: '已' + (create ? '新建并切到' : '切到') + '「' + s.name + '」，接下来的消息会留在这里。',
    }
  }
  if (text === '/新对话' || words.fresh) {
    s = db.newThread(s, { focus: !wx })
    if (wx) db.pref(channelKey(s), s.thread)
    return { s, answer: '好，我们另起一个话题。之前的对话还在，想接着聊时告诉我关键词。' }
  }
  if (words.resume) {
    const candidates = db.all(
      "SELECT DISTINCT t.id,t.title,t.at FROM threads t LEFT JOIN messages m ON m.space=t.space AND m.thread=t.id WHERE t.space=? AND (instr(t.title,?)>0 OR (m.role='user' AND instr(m.body,?)>0)) ORDER BY t.at DESC LIMIT 5",
      s.id,
      words.resume,
      words.resume,
    )
    if (!candidates.length) return { s, answer: '没找到这段话题。可以说「看看我的对话」，再选一个关键词。' }
    if (candidates.length > 1)
      return {
        s,
        answer:
          '有几段对话都提到了它。想接着聊哪一段？\n' +
          candidates.map((t) => '「' + t.title + '」').join('\n'),
      }
    const target = candidates[0]
    s = wx ? db.thread(s, target.id) : db.activate(s, target.id)
    if (wx) db.pref(channelKey(s), s.thread)
    return { s, answer: '已回到「' + (target.title || s.name) + '」。' }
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
  scan,
  transcribe,
  plugins,
  routines,
  goals,
  now = Date.now,
  preview,
  router = classify,
  launch,
  trash,
  sendExternal,
}) {
  const media = createMedia({ db, model, scan, transcribe })
  const actions = computerActions({ db, trash, sendExternal })
  // Serialize only within a thread. Other spaces and long jobs remain responsive.
  const lanes = new Map()
  const running = new Map()
  async function submit({
    space,
    thread,
    text = '',
    image,
    attachment,
    via = 'mac',
    mode = 'auto',
    at,
    range,
    recordKind,
    updatePlugin,
    polish,
    signal: parent,
  }) {
    text = text.trim()
    if (!text && attachment?.voiceMessage && via.startsWith('wx:')) {
      text = await media.dictate(attachment, config, parent)
      attachment = undefined
    }
    need(!image || !attachment, '请一次发一份附件。')
    need(text || image || attachment, '请先输入内容')
    need(text.length <= 12000, '消息太长，请分段发送')
    const target = route(db, space, thread, text, via, mode === 'auto' && !image && !attachment)
    const { s } = target
    if (target.answer && !image) {
      takeQuestion(db, s, via)
      return { space: s.id, thread: s.thread, ...local(target.answer), control: true }
    }
    const key = s.id + '.' + s.thread
    const input = target.text || (image ? '一张照片' : attachment ? '附件 · ' + attachment.name : '')
    // A settings change during classification must never redirect a pending prompt.
    const snapshot = { ...config }
    const previous = lanes.get(key) || Promise.resolve()
    const request = previous
      .catch(() => {})
      .then(async () => {
        if (parent?.aborted)
          return {
            space: s.id,
            thread: s.thread,
            once: target.once,
            ...local('已停止生成。', { error: true }),
          }
        const ctrl = new AbortController()
        const signal = parent ? AbortSignal.any([ctrl.signal, parent]) : ctrl.signal
        running.set(key, ctrl)
        try {
          const answer = await turn({
            config: snapshot,
            s,
            text: input,
            image,
            attachment,
            at,
            range,
            via,
            mode,
            recordKind,
            updatePlugin,
            polish,
            signal,
          })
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
  async function turn({
    config,
    s,
    text,
    image,
    attachment,
    via,
    mode,
    at,
    range,
    recordKind,
    updatePlugin,
    polish,
    signal,
  }) {
    const question = takeQuestion(db, s, via)
    let photo, source, assistant, learning
    const control = mode === 'auto' ? contextWords(text) : null
    const level =
      mode === 'auto' && (control?.op === '单问' || /^\/单问(?:\s|$)/.test(text))
        ? 'single'
        : contextLevel(db, s)
    const literal = mode === 'auto' && level === 'single' && !text.startsWith('/')
    const parsed =
      control || (mode === 'auto' && !literal ? naturalAction(text, now()) || parseInput(text) : {})
    const prior =
      !image &&
      !attachment &&
      mode === 'auto' &&
      (!parsed.op || parsed.op === 'document') &&
      !parsed.kind &&
      recentMedia(db, s, via, level, text)
    const withMedia = !!(image || attachment || prior)
    let memory
    const save = (kind, body) => {
      const memory = db.remember(s, body, kind, photo, { at, source })
      if (kind === 'moment' && level === 'space') db.infer(s, memory)
      return local(
        kind === 'profile'
          ? '已记为个人偏好，所有工作区都能用。'
          : '已放进「' + s.name + '」的' + kindName[kind] + '。',
        { memory, kind },
      )
    }
    let result
    db.atomic(() => {
      if (image && level !== 'single') photo = db.photo(image)
      source = db.say(
        s,
        'user',
        attachment && !text.startsWith('附件 · ') ? '附件 · ' + attachment.name + '\n' + text : text,
        photo,
        {
          via: via === 'mac' ? 'mac' : 'wechat',
          level,
          local: !!(parsed.kind || parsed.op || withMedia || mode !== 'auto'),
        },
      )
      if (image && level === 'space') {
        const kind = parsed.kind || recordKind || 'moment'
        const saved = save(kind, parsed.kind ? parsed.body : mode === 'moment' ? text : mediaCaption(text))
        memory = saved.meta.memory
      } else if (!withMedia && (parsed.kind || mode === 'moment'))
        result = save(
          parsed.kind || (mode === 'moment' ? recordKind : undefined) || 'moment',
          parsed.kind ? parsed.body : text,
        )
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
        const makeAssistant = (material) =>
          createAssistant({ ...args, via, browse, plugins, jobs, launch, actions, material })
        if (withMedia) {
          const runTask =
            level === 'single'
              ? undefined
              : async (material) => {
                  assistant = makeAssistant(material)
                  return converse({ ...args, assistant, material })
                }
          result = await media.answer({
            ...args,
            source,
            via,
            photo,
            memory,
            prior,
            image,
            attachment,
            runTask,
            text:
              control?.op === '单问'
                ? control.body
                : attachment && text === '附件 · ' + attachment.name
                  ? ''
                  : text,
            onlySave: !!parsed.kind || mode === 'moment',
          })
        }
        if (!result) assistant = makeAssistant()
        if (level !== 'single') args.assistant = assistant
        if (!result && !control && !literal && mode === 'auto')
          result = memoryRequest({ ...args, question }) || (await assistant.answer(question))
        if (!result && !control && !literal && mode === 'auto')
          result = taskReply({ db, s, via, jobs, text, question })
        if (
          !control &&
          !literal &&
          !result &&
          !['定时', 'watch', '修改定时', '取消定时', '暂停', '恢复'].includes(parsed.op)
        )
          result = await pluginAction({
            db,
            text,
            plugins,
            jobs,
            s,
            via,
            signal,
            mode,
            question,
            updatePlugin,
          })
        let { op, body } = parsed
        if (['codex', 'agy', 'document', 'browser'].includes(mode)) {
          op = mode
          body = text
        }
        if (mode === 'recap') {
          op = 'recap'
          body = polish ? '润色' : ''
        }
        // A plain independent question does not pass through classification,
        // automatic travel capture or model-selected tools.
        if (!result && !op && level === 'single') op = 'chat'
        if (!result && !op && mode === 'auto' && !developmentRequest(text)) result = await assistant.direct()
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
          if (developmentRequest(text)) op = 'coding'
          else if (assistant.mixed || assistant.request.active || assistant.request.web) op = 'chat'
          else if (level === 'space' && s.type === 'travel' && lived) result = save('moment', text)
          else op = await router(config, text, signal)
          signal.throwIfAborted()
          if (op === 'plugin' && (!plugins || !/(?:插件|功能|阿序)/.test(text))) op = 'chat'
          if (op === 'plugin') {
            result = await pluginAction({ db, text, plugins, jobs, s, via, signal, mode: 'plugin' })
          }
          if (op === 'moment' && level === 'space' && s.type === 'travel' && noQuestion)
            result = save('moment', text)
          if (op === 'moment') op = 'chat'
          body ??= text
        }
        if (!result)
          switch (op) {
            case '单问':
              need(body, '可以说「单独问一下，……」，这条不读取历史或记忆。')
              result = await converse({ ...args, text: body })
              break
            case '上下文': {
              const target = Object.keys(levels).find((key) => levels[key] === body)
              need(!body || target, '可选 工作区记忆、仅本对话、仅本条。')
              result = local(
                '当前对话使用「' +
                  levels[contextLevel(db, s, target)] +
                  '」。想改回去，说「恢复工作区记忆」就好。对话仍保存在 Mac 上。',
              )
              break
            }
            case 'chat':
              if (mode === 'auto') learning = observe(args)
              result = await converse({ ...args, learning })
              break
            case '帮助':
            case 'help':
              result = local(guide)
              break
            case '空间':
              result = local(
                db
                  .spaces()
                  .map((item) => '「' + item.name + '」' + (item.id === s.id ? ' · 当前' : ''))
                  .join('\n'),
              )
              break
            case '对话':
              result = local(
                db
                  .all('SELECT id,title FROM threads WHERE space=? ORDER BY at DESC LIMIT 15', s.id)
                  .map((t) => '「' + (t.title || '新话题') + '」' + (t.id === s.thread ? ' · 当前' : ''))
                  .join('\n') + '\n可以说「接着聊……」，带上话题中的关键词。',
              )
              break
            case '找':
            case '记忆': {
              const matches = body ? db.find(s, body, 10) : db.recall(s, '')
              result = local(
                matches.length
                  ? matches
                      .map((m) => '[' + kindName[m.kind] + ' · ' + stamp(m.at) + '] ' + m.body.slice(0, 200))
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
              need(body, '请告诉我主题，比如「写一份周末看海的行李清单」。')
              result = await converse({ ...args, text: body, document: true })
              break
            case 'codex':
            case 'coding':
            case '浏览器':
            case 'browser':
            case 'agy': {
              const browser = op === '浏览器' || op === 'browser'
              const agent = browser
                ? db.pref('browserAgent.' + s.id) || 'codex'
                : op === 'coding'
                  ? db.pref('codeAgent.' + s.id) || 'codex'
                  : op
              const id = jobs.create(s, agent, body, via, null, browser ? 'browser' : 'development')
              result = offerJob({ db, s, via, jobs, id })
              break
            }
            case '任务': {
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
              const next = taskReply({ db, s, via, jobs, text: '待确认的任务' })
              if (next?.question)
                result = local(
                  list +
                    '\n\n' +
                    (next.question.ids.length === 1
                      ? '现在开始吗？'
                      : '想先做哪件？说「先做」加上关键词就行。'),
                  {},
                  next.question,
                )
              else result = local(list)
              break
            }
            case '读取':
            case '搜索': {
              result = await assistant.explicit(body, op === '搜索')
              break
            }
            case '定时': {
              const task = parsed.clock ? [null, parsed.clock, body] : body.match(/^(\d\d:\d\d)\s+([\s\S]+)$/)
              const match = task && (!parsed.cadence || parsed.cadence === 'daily') && plugins?.match(task[2])
              if (task && !match && goals) {
                const id = goals.add(s, {
                  prompt: task[2],
                  clock: task[1],
                  cadence: parsed.cadence,
                  due: parsed.due,
                  via,
                })
                result = local(
                  '好，' + scheduleLabel(goals.get(id)) + ' 我会' + task[2] + '。结果会回到这里。',
                  { goal: id },
                )
                break
              }
              need(match, '请告诉我每天几点、用哪个插件。比如「每天晚上九点告诉我这周练了多久」。')
              routines.add(s, { ...match, clock: task[1], via })
              result = local(
                '好，每天 ' +
                  task[1] +
                  ' 我会用「' +
                  plugins.active(match.slug).manifest.name +
                  '」把结果发到这里。',
              )
              break
            }
            case '关注':
            case 'watch': {
              const url = body.match(/https:\/\/[^\s，。！、]+/u)?.[0]
              const time = body.match(/(?:^|\s)(\d{1,2})(?:(?:[:：](\d{2}))|点(?:半)?)/)
              need(url, '请带上要关注的网址，比如「每天九点看看 https://example.com 有什么变化」。')
              let hour = Number(time?.[1] ?? 9)
              if (/^每天晚上/.test(text) && hour < 12) hour += 12
              const clock =
                parsed.clock ??
                String(hour).padStart(2, '0') + ':' + (time?.[2] || (time?.[0].includes('半') ? '30' : '00'))
              const prompt =
                body
                  .replace(url, '')
                  .replace(time?.[0] || '', '')
                  .trim() || '总结新增内容，标注原文链接'
              const id = watches.add(s, { clock, url, prompt, via })
              result = local(
                '每天 ' + clock + ' 我会检查 ' + new URL(url).host + '，变化会留在「' + s.name + '」。',
                { watch: id },
              )
              break
            }
            case '订阅': {
              const items = schedules(db, s, plugins)
              result = local(
                items
                  .map(
                    (r) =>
                      (r.label || r.clock) + ' · ' + r.title + (r.enabled && !r.paused ? '' : '（已暂停）'),
                  )
                  .join('\n') || '还没有订阅。',
              )
              break
            }
            case '取消定时':
            case '修改定时':
            case '暂停':
            case '恢复': {
              const items = schedules(db, s, plugins).filter(
                (r) => body && (r.title.includes(body) || r.clock === body || r.url?.includes(body)),
              )
              need(items.length, '当前工作区没找到对应的提醒。可以说「看看我的订阅」。')
              need(
                items.length === 1,
                '有几项提醒都符合，请再说具体一点。\n' +
                  items.map((r) => r.clock + ' · ' + r.title).join('\n'),
              )
              const task = items[0]
              if (op === '修改定时' || op === '取消定时') {
                need(task.service === 'goal', '请在 Mac 的「自动化」页管理这项订阅。')
                if (op === '修改定时') {
                  const g = goals.change(task.id, parsed.update)
                  result = local(
                    '已改为' + scheduleLabel(g) + ' · ' + g.prompt + (g.enabled ? '。' : '（已暂停）。'),
                  )
                } else {
                  goals.cancel(task.id)
                  result = local('已取消「' + task.title + '」。')
                }
                break
              }
              const service = task.service === 'goal' ? goals : task.service === 'web' ? watches : routines
              service.toggle(task.id, op === '恢复')
              result = local('已' + op + (task.label || '每天 ' + task.clock) + ' 的「' + task.title + '」。')
              break
            }
            default:
              throw new UserError('我没听明白。直接描述你想做的事，或者问我「你能做什么？」')
          }
      } catch (e) {
        result = local(signal.aborted ? '已停止生成。' : safeError(e), { error: true })
      } finally {
        assistant?.close()
      }
    if (learning) learning.finish(result)
    // Natural-language commands (including plugin invocations) are local too.
    // Do not send their raw arguments to the conversation model on the next turn.
    if (result.meta?.local || result.meta?.error || result.meta?.job || result.meta?.memory)
      db.run("UPDATE messages SET meta=json_set(meta,'$.local',json('true')) WHERE id=?", source)
    result.meta = { ...result.meta, level }
    const message = db.say(s, 'assistant', result.body, null, result.meta)
    rememberQuestion(db, s, via, message, result.question)
    return { body: result.body, meta: result.meta, message }
  }
  // A scheduled turn has no user control messages and does not consume a
  // pending confirmation. It can read the original workspace, never a newer chat.
  async function executeGoal({ goal, task, signal }) {
    const s = db.thread(db.space(goal.space), goal.thread)
    const args = {
      db,
      s,
      config: { ...config },
      before: 0,
      signal,
      model,
      level: goal.level,
      text: goal.prompt,
    }
    const assistant = createAssistant({ ...args, via: goal.via, task, browse, plugins, jobs, actions })
    try {
      return await converse({ ...args, assistant })
    } finally {
      assistant.close()
    }
  }
  return {
    executeGoal,
    submit,
    busy: () => [...running.keys()],
    stop: (s) => running.get(s.id + '.' + s.thread)?.abort(),
    close: () => {
      actions.close()
      for (const entry of running.values()) entry.abort()
    },
  }
}
