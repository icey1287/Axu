import { need } from './errors.js'

// Keep wall-clock recurrence in local calendar days. 24 hours is not always a
// day. Intervals, on the other hand, are elapsed time anchored to the first run.
const weekdays = '日一二三四五六'
export function spokenNumber(value) {
  value = value.replace('两', '二')
  if (/^\d+$/.test(value)) return Number(value)
  const chars = '零一二三四五六七八九'
  const [left, right] = value.split('十')
  return right === undefined
    ? chars.indexOf(left)
    : (left ? chars.indexOf(left) : 1) * 10 + (right ? chars.indexOf(right) : 0)
}
export function scheduleLabel({ cadence = 'daily', clock, due }) {
  if (cadence.startsWith('interval')) return '每 ' + cadence.slice(8) + ' 分钟'
  if (cadence === 'once') return (due ? new Date(due).toLocaleDateString('zh-CN') : '单次') + ' ' + clock
  const prefix =
    cadence === 'daily' ? '每天' : cadence === 'weekdays' ? '工作日' : '每周' + weekdays[+cadence.slice(-1)]
  return prefix + ' ' + clock
}
export function nextDue(cadence, clock, after, anchor = after) {
  need(/^([01]\d|2[0-3]):[0-5]\d$/.test(clock), '请使用 24 小时制，例如 08:30。')
  const interval = /^interval([1-9]\d{0,3})$/.exec(cadence)
  if (interval) {
    const minutes = Number(interval[1])
    need(minutes >= 5, '运行间隔至少为五分钟。')
    const ms = 60000 * minutes
    return anchor + Math.max(1, Math.floor((after - anchor) / ms) + 1) * ms
  }
  need(/^(daily|weekdays|week[0-6]|once)$/.test(cadence), '请指定每天、工作日、每周几或只运行一次。')
  const date = new Date(after)
  const [hour, min] = clock.split(':').map(Number)
  for (let offset = 0; offset < 8; offset++) {
    const d = new Date(date.getFullYear(), date.getMonth(), date.getDate() + offset, hour, min)
    if (+d <= after) continue
    if (
      cadence === 'daily' ||
      cadence === 'once' ||
      (cadence === 'weekdays' && d.getDay() > 0 && d.getDay() < 6) ||
      cadence === 'week' + d.getDay()
    )
      return +d
  }
  throw Error('Invalid calendar')
}
// A time expression can also introduce a routine or an event the user is
// describing. Check the speaker before scheduling or rejecting a past time.
function describesRoutine(body) {
  const value = body.trim()
  if (/请你|帮我|麻烦你|提醒我|通知我|发给我/.test(value)) return false
  return (
    /^(?:我(?:们|自己)?|他(?:们)?|她(?:们)?|大家|自己|就会|会去|都会|都要|我家|通常|一般|经常|总是|习惯|已经|刚(?:才|刚)|都在|还在|正在|有[个一]|准备去|打算|习惯于)/.test(
      value,
    ) || /(?:[过好完]了|来着|而已|是吗|为什么|怎么回事)$/.test(value)
  )
}
export function parseSchedule(input, now = Date.now(), edit = false) {
  const text = input
    .replace(/^(?:请|请你|帮我|麻烦你|从现在开始|今后|以后|设置(?:一个)?(?:定时任务|自动化)[，,：:\s]*)+/, '')
    .trim()
  const interval = text.match(
    /^每(?:隔)?([0-9一二三四五六七八九十两零]{1,3})?(?:个)?(小时|分钟)(?:一次)?\s*[，,：:]?\s*([\s\S]*)$/,
  )
  if (interval) {
    const minutes = spokenNumber(interval[1] || '1') * (interval[2] === '小时' ? 60 : 1)
    if (!edit && (!interval[3] || describesRoutine(interval[3]))) return
    const cadence = 'interval' + minutes
    const due = nextDue(cadence, '00:00', now)
    return { cadence, clock: new Date(due).toTimeString().slice(0, 5), body: interval[3].trim(), due }
  }
  const time = text.match(
    /^(每天|每日|每个?工作日|工作日|周一到周五|每(?:周|星期)[日天一二三四五六0-6]|今天|明天|后天)?(?:的)?\s*(早上|早晨|上午|中午|下午|傍晚|晚上|晚|凌晨)?\s*([0-9一二三四五六七八九十两零]{1,3})(?:[:：](\d\d)|[点时](?:(半)|([0-9一二三四五六七八九十零]{1,3})分?)?)\s*[，,。:：]?\s*([\s\S]*)$/,
  )
  if (!time || (!time[1] && !edit) || (!edit && (!time[7] || describesRoutine(time[7])))) return
  let h = spokenNumber(time[3])
  let m = time[5] ? 30 : spokenNumber(time[4] || time[6] || '0')
  if (/下午|晚|中午/.test(time[2]) && h < 12) h += 12
  if (time[2] === '凌晨' && h === 12) h = 0
  need(h >= 0 && h < 24 && m >= 0 && m < 60, '时间没听清，可以说「每天晚上九点」。')
  const clock = ('0' + h).slice(-2) + ':' + ('0' + m).slice(-2)
  const when = time[1] || ''
  const day = when.slice(-1).replace('天', '日')
  const cadence = /工作日|周一到周五/.test(when)
    ? 'weekdays'
    : /^每(周|星期)/.test(when)
      ? 'week' + (/\d/.test(day) ? day : weekdays.indexOf(day))
      : /^(今|明|后)天$/.test(when)
        ? 'once'
        : when
          ? 'daily'
          : undefined
  let due
  if (cadence === 'once') {
    const date = new Date(now)
    date.setDate(date.getDate() + ['今天', '明天', '后天'].indexOf(when))
    date.setHours(h, m, 0, 0)
    due = +date
    need(due > now, '这个时间已经过去了，请说一个未来的时间。')
  }
  const body = time[7].trim().replace(/^(?:请你?|帮我|告诉我|发给我|给我|发我|汇报一下|统计一下)(?=.)/, '')
  return { cadence, clock, body, due }
}
export function scheduleCommand(value, now) {
  const edit = value.match(
    /^(?:把|将)?[「“]?([^」”\n]{1,80}?)[」”]?(?:的)?(?:定时任务|后台任务|任务|自动化|提醒)(?:的)?(时间|内容|目标)?(?:改到|改成|改为|换成|调整为|调整到)\s*([\s\S]+)$/,
  )
  if (edit) {
    const timing = edit[2] === '内容' || edit[2] === '目标' ? null : parseSchedule(edit[3], now, true)
    if (timing)
      return {
        op: '修改定时',
        body: edit[1].trim(),
        update: {
          clock: timing.clock,
          cadence: timing.cadence,
          due: timing.due,
          prompt: timing.body || undefined,
        },
      }
    need(edit[2] !== '时间', '请告诉我执行时间，例如每周二下午三点。')
    return { op: '修改定时', body: edit[1].trim(), update: { prompt: edit[3].trim() } }
  }
  const stop = value.match(
    /^(取消|暂停|恢复|继续|重新开启|停掉|停止)(?:每天的|我的|一下)?[「“]?([^」”\n]{1,80}?)[」”]?(?:的)?(?:定时任务|后台任务|任务|订阅|提醒|自动化)$/,
  )
  if (stop)
    return {
      op: stop[1] === '取消' ? '取消定时' : /暂停|停止|停掉/.test(stop[1]) ? '暂停' : '恢复',
      body: stop[2].trim(),
    }
  const plan = parseSchedule(value, now)
  if (!plan) return
  // The single URL watcher can run offline from the model. Anything involving
  // comparison or other sources uses the shared conversation loop.
  const single =
    plan.cadence === 'daily' &&
    /^.{0,10}https:\/\/\S+/.test(plan.body) &&
    plan.body.match(/https:\/\//g)?.length === 1 &&
    !/对比|比较|筛选|以及|汇总|查询|搜索|结合|整理成|另存|保存|记忆|插件|本地|电脑|读写|文件|导出/.test(
      plan.body,
    )
  return { ...plan, op: single ? 'watch' : '定时' }
}
