import { z } from 'zod'
import { need } from './errors.js'
import { local } from './followups.js'
import { parseSchedule, scheduleLabel } from './schedule.js'
import { redact } from './mac.js'

export function schedules(db, s, plugins) {
  const pages = db
    .all('SELECT id,thread,via,clock,prompt,url,enabled FROM watches WHERE space=? ORDER BY id', s.id)
    .map((w) => ({ ...w, title: w.prompt + ' · ' + new URL(w.url).host, service: 'web' }))
  const tasks = db
    .all('SELECT id,thread,via,clock,slug,input,enabled FROM routines WHERE space=? ORDER BY id', s.id)
    .map((r) => {
      const plugin = plugins.active(r.slug)
      const title = (plugin?.manifest.name || '待恢复的插件') + (r.input ? ' · ' + r.input.slice(0, 50) : '')
      return { ...r, title, service: 'plugin', paused: !plugin?.enabled }
    })
  const goals = db
    .all(
      "SELECT id,thread,via,clock,cadence,due,prompt AS title,enabled,level,state FROM goals WHERE space=? AND state <> 'cancelled' ORDER BY id",
      s.id,
    )
    .map((g) => ({ ...g, service: 'goal', label: scheduleLabel(g) }))
  return [...pages, ...tasks, ...goals].sort((a, b) => a.clock.localeCompare(b.clock))
}

const short = z.string().trim().min(1).max(180)
export const scheduleFields = {
  action: z.enum(['list', 'create', 'update', 'pause', 'resume', 'cancel']),
  target: short.optional().describe('原任务的标题片段或时间。接着上一项说时可省略。'),
  prompt: z
    .string()
    .trim()
    .min(1)
    .max(4000)
    .optional()
    .describe('要定时执行的完整独立指令，保留条件、来源和输出，去掉运行时间和寒暄。'),
  subject: short
    .optional()
    .describe('创建时，照抄用户原话里能区分任务的完整对象，包含限定条件，不包含委托语气或时间。'),
  when: short.optional().describe('创建或改时间时，照抄用户原话中表示时间和频率的片段。'),
  clock: z
    .string()
    .regex(/^([01]\d|2[0-3]):[0-5]\d$/)
    .optional()
    .describe('Mac 本地时间 HH:mm'),
  cadence: z
    .string()
    .regex(/^(daily|weekdays|week[0-6]|once|interval[1-9]\d{0,3})$/)
    .optional()
    .describe('daily、weekdays、week0 周日到 week6 周六、once 或 interval 加分钟数'),
  date: z
    .string()
    .regex(/^\d{4}-\d\d-\d\d$/)
    .optional()
    .describe('单次的当地日期 YYYY-MM-DD'),
}
const display = (r) =>
  (r.label || '每天 ' + r.clock) + ' · ' + r.title + (r.enabled && !r.paused ? '' : '（已暂停）')
const ref = (r) => ({ service: r.service, id: r.id })
const same = (a, b) => a?.service === b.service && a.id === b.id
export function scheduledItems({ db, s, plugins, level }) {
  return schedules(db, s, plugins).filter((r) =>
    level === 'thread' ? r.level === 'thread' && s.thread === r.thread : r.level !== 'thread',
  )
}
export function describeSchedule(items) {
  return items.map(display).join('\n') || '这里还没有定时任务。'
}
function calendar({ when, cadence, clock, date }, evidence, now, prior) {
  if (prior && !when && !cadence && !clock && !date) return {}
  need(when && evidence.includes(when), '希望我在什么时候做？请告诉我频率和具体时间。')
  // Use the quoted fragment as evidence, independent of its position in the sentence.
  // A machine-readable value cannot override a complete literal time.
  const literal = parseSchedule(when, now, true)
  if (literal?.clock) clock = literal.clock
  if (literal?.cadence) cadence = literal.cadence
  cadence ||= prior?.cadence || (prior && 'daily')
  need(cadence, '是只做一次，还是按什么频率重复？')
  if (cadence.startsWith('interval')) return { clock: clock || '00:00', cadence }
  clock ||= prior?.clock
  need(clock, '希望几点执行？')
  if (cadence !== 'once') return { clock, cadence }
  if (literal?.due) return { clock, cadence, due: literal.due }
  let day = date
  if (!day && prior?.cadence === 'once') day = new Date(prior.due).toLocaleDateString('sv-SE')
  need(day, '要在哪一天执行？')
  const run = new Date(day + 'T' + clock + ':00')
  need(
    Number.isFinite(+run) &&
      run.toLocaleDateString('sv-SE') === day &&
      run.toTimeString().slice(0, 5) === clock,
    '请核对日期和时间。',
  )
  return { clock, cadence, due: +run }
}

function createGoal(ctx, args, evidence) {
  const { s, goals, via, now } = ctx
  const when = calendar(args, evidence, now())
  const { subject, prompt } = args
  need(subject && evidence.includes(subject) && prompt, '要跟进什么？请告诉我具体要做的事。')
  const details = { prompt, subject, ...when, via }
  const existing = goals.duplicate(s, details)
  const id = existing?.id ?? goals.add(s, details)
  const row = goals.get(id)
  need(row.space === s.id && row.via === via, '未核实任务归属。')
  const item = { ...row, service: 'goal', label: scheduleLabel(row), title: row.prompt }
  return {
    text: (existing ? '已有这项任务，没有重复创建。' : '已安排，结果会回到这里。') + '\n' + display(item),
    ref: ref(item),
    verified: true,
    duplicate: !!existing,
  }
}

// All identifiers and ownership come from the local store. A model can refer
// to a visible subject, never choose an arbitrary row id or recipient.
export function manageSchedule(ctx, args, { previous, evidence, stage }) {
  const { goals, watches, routines, now } = ctx
  const { action, target, prompt } = args
  const items = scheduledItems(ctx)
  if (action === 'list') return { text: describeSchedule(items), refs: items.map(ref) }
  if (prompt) {
    need(redact(prompt) === prompt, '定时任务里不能保留密钥。')
    for (const url of prompt.match(/https?:\/\/[^\s，。；、）]+/g) || [])
      need(evidence.includes(url), '请在原话中提供要跟踪的网址。')
  }
  if (action === 'create') return createGoal(ctx, args, evidence)
  const candidates = target
    ? items.filter((r) => r.title.includes(target) || r.clock === target || r.url?.includes(target))
    : items.filter((r) => same(previous, r))
  const task = need(
    candidates.length === 1 && candidates[0],
    candidates.length
      ? '有多项符合，请再说具体一点。\n' + describeSchedule(candidates)
      : '你指的是哪项定时任务？可以用任务里的几个字来区分。',
  )
  const service = task.service === 'goal' ? goals : task.service === 'web' ? watches : routines
  let text
  if (action === 'update') {
    const when = calendar(args, evidence, now(), task)
    need(Object.keys(when).length || prompt, '要修改时间还是任务内容？')
    need(
      task.service === 'goal' || !when.cadence || when.cadence === 'daily',
      '固定订阅每天执行，其他频率可以另建任务。',
    )
    service.change(task.id, {
      ...when,
      prompt,
      subject: prompt && args.subject && evidence.includes(args.subject) ? args.subject : undefined,
    })
    text = '已修改'
  } else if (action === 'cancel') {
    if (task.service !== 'goal') {
      const snapshot = service.get(task.id)
      return stage({
        kind: 'removeSchedule',
        prompt: '要取消「' + task.title + '」并删除它的订阅记录吗？',
        apply() {
          const row = service.get(task.id)
          need(
            row.space === snapshot.space &&
              row.at === snapshot.at &&
              row.clock === snapshot.clock &&
              row.input === snapshot.input &&
              row.prompt === snapshot.prompt,
            '订阅已修改，请重新确认。',
          )
          service.remove(task.id)
          return local('已取消「' + task.title + '」。')
        },
      })
    }
    goals.cancel(task.id)
    need(goals.get(task.id).state === 'cancelled', '没有取消这项任务。')
    return { text: '已取消「' + task.title + '」。', verified: true }
  } else {
    const enabled = action === 'resume'
    service.toggle(task.id, enabled)
    need(!!service.get(task.id).enabled === enabled, '任务状态没有更新。')
    text = enabled ? '已恢复' : '已暂停'
  }
  const current = need(
    scheduledItems(ctx).find((r) => same(task, r)),
    '没能核实任务状态。',
  )
  return { text: text + ' · ' + display(current), ref: ref(current), verified: true }
}
