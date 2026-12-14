import { need } from './errors.js'
import { phrase } from './followups.js'

const trim = (text) => phrase(text).replace(/^(?:请你|请|帮我|麻烦你|给我)\s*/, '')
export function workspaceWords(text) {
  const value = trim(text)
  const make = value.match(
    /^(?:新建|创建|开)(?:一个|个)?(旅行|开发|日常)?工作区[，,：:\s]*(?:名字叫|叫做|叫|名为)?\s*[「“]?([^」”]+?)[」”]?$/,
  )
  if (make) return { create: make[2].trim(), kind: make[1] }
  const switchTo = value.match(
    /^(?:切换到|切到|切回|回到(?!话题)|打开工作区|切换工作区到)\s*[#「“]?([^」”？，,。\n]{1,32}?)[」”]?(?:的?工作区)?$/,
  )
  if (switchTo) return { change: switchTo[1].trim() }
  const temp = value.match(
    /^(?:(?:把)?这(?:一)?(?:条|次|件事)(?:消息)?)?(?:记在|记到|放到|放在|发到|交给工作区|只在(?!本地|本机|电脑|[Mm]ac)|临时用)\s*[「“]?([^，,：:」”\s]{1,32}?)[」”]?(?:工作区)?[，,：:\s]+([\s\S]+)$/,
  )
  if (temp) return { destination: temp[1], text: temp[2].trim() }
  if (/^(?:新对话|另开|开|重新开|换|新建|开始)(?:一[个段]|个)?(?:新的?)?(?:对话|话题|聊天)$/.test(value))
    return { fresh: true }
  const resume = value.match(
    /^(?:接着聊|继续聊|回到话题|继续之前的对话)\s*[「“]?([^「」“”？，,。\n]{1,44})[」”]?$/,
  )
  if (resume) return { resume: resume[1].trim() }
  return {}
}

export function contextWords(text) {
  const value = trim(text)
  if (
    /^(?:以后|接下来|这次|这段对话)?(?:只看|只用|仅用|仅)(?:本条|这一条|当前这条)(?:消息|内容)?$/.test(
      value,
    ) ||
    /^(?:关闭|别用|不要用)(?:历史和)?记忆$/.test(value)
  )
    return { op: '上下文', body: '仅本条' }
  if (/^(?:接下来|以后)?(?:只看|只参考|仅|只用)(?:这段|本|当前)?(?:聊天|对话)(?:记录|内容)?$/.test(value))
    return { op: '上下文', body: '仅本对话' }
  if (/^(?:恢复|打开|开启|启用|用|参考)(?:当前)?工作区(?:的)?记忆$/.test(value))
    return { op: '上下文', body: '工作区记忆' }
  const privateLine =
    text.match(
      /^(?:这(?:一)?条|这次)?(?:别|不要|不用)(?:帮我|再)?(?:记住?|存下|保存)(?:这(?:一)?条|这件事|这句话|下来|到记忆里)?[，,：:\s]+([\s\S]+)$/,
    ) ||
    text.match(
      /^([\s\S]+)[，,。\s]+(?:这(?:一)?条|这次)?(?:别|不要|不用)(?:帮我|再)?(?:记住?|存下|保存)(?:这(?:一)?条|这件事|这句话|下来|到记忆里)?[。！!]*$/,
    )
  if (privateLine) return { op: '单问', body: privateLine[1].trim() }
  const single = text.match(
    /^(?:单独问(?:一下|你)?|这(?:一)?(?:条|次)(?:只看本条|别用记忆|不要用记忆|不带上下文|不参考历史))[，,：:\s]+([\s\S]+)$/,
  )
  if (single) return { op: '单问', body: single[1].trim() }
}

const requests = [
  ['帮助', /^(?:帮助|怎么用|使用指南|你能做什么|你会做什么|你会什么|你能帮我(?:做)?什么|你有哪些功能)$/],
  ['空间', /^(?:看看|列出|查看|显示|有哪些|我有哪些|有什么)?(?:我的|所有|全部)?工作区(?:列表|有哪些)?$/],
  [
    '对话',
    /^(?:看看|查看|列出|我有哪些)?(?:我的|之前的|最近的|历史)?(?:对话|话题|聊天记录)(?:列表|有哪些)?$/,
  ],
  [
    '记忆',
    /^(?:看看|查看|列出|回想一下|翻翻|有哪些|我有哪些)?(?:我的|之前的|最近的|本工作区的)?(?:记忆|笔记|记录)(?:列表|有哪些)?$/,
  ],
  [
    '任务',
    /^(?:看看|查看|查一下|查查|列出)?(?:我的|之前的|刚才的|桌面)?(?:任务|任务列表|进度|任务进度|任务进展|任务进度怎么样|进度怎么样|做完了吗|做好了吗|做到哪了|任务做得怎么样了)$/,
  ],
  [
    '订阅',
    /^(?:看看|查看|列出|检查|我有哪些)?(?:我的|所有|全部)?(?:订阅|定时任务|自动化|每日提醒)(?:列表|有哪些)?$/,
  ],
  [
    '回顾',
    /^(?:把)?(?:这次|这趟)?(?:旅行|旅程|旅途)?(?:整理成|串成|做成|写成|生成|整理|做|写|回顾)(?:一[本份篇个])?(?:旅行|旅途|这次旅行|这趟旅行|旅程)?(?:回忆册|游记|回忆录)$/,
  ],
]
export function naturalAction(text) {
  if (text.startsWith('/')) return
  const value = trim(text)
  const ask = value.replace(/[?？]$/, '')
  for (const [op, re] of requests) if (re.test(ask)) return { op, body: '' }
  const find = ask.match(
    /^(?:找找|找一下|查找|翻一下|翻翻|搜搜)(?:我的|之前的|关于)?\s*(.{1,80}?)(?:的)?(?:记忆|记录|笔记)$/,
  )
  if (find) return { op: '找', body: find[1].trim() }
  if (/[？?]$/.test(value)) return
  const browser = value.match(
    /^(?:用浏览器|打开浏览器|让浏览器|在浏览器里|让桌面浏览器)(?:帮我)?[，,：:\s]*(.+)$/,
  )
  if (browser) return { op: 'browser', body: browser[1].trim() }
  const toggle = value.match(
    /^(暂停|恢复|继续|重新开启|停掉|停止)(?:每天的|我的|一下)?[「“]?([^」”\n]{1,80}?)[」”]?(?:的)?(?:定时任务|订阅|提醒|自动化)$/,
  )
  if (toggle) return { op: /暂停|停止|停掉/.test(toggle[1]) ? '暂停' : '恢复', body: toggle[2].trim() }
  const plan = value.match(/^(?:记下|记一下|记录|保存)(?:一个|我的|这份)?计划[，,：:\s]*(.+)$/)
  if (plan) return { kind: 'plan', body: plan[1] }
  const preference = value.match(
    /^(?:记住|记一下|记下|记得)(?:我的偏好是|我的偏好)?[，,：:\s]*(我(?:平时|比较|很|最|不太|特别)?(?:不喜欢|喜欢|偏爱|讨厌|不吃|不喝|爱吃|习惯|偏好|对.+过敏).+)$/,
  )
  if (preference) return { kind: 'profile', body: preference[1] }
  if (/^每天/.test(value)) {
    const daily = parseDaily(value)
    if (daily?.input.includes('https://')) return { op: 'watch', body: daily.input, clock: daily.clock }
    if (daily) return { op: '定时', body: daily.input, clock: daily.clock }
  }
}

export function developmentRequest(text) {
  const value = text.replace(/^(?:阿序|axu)[，,：:\s]*/i, '')
  if (/[？?]|怎么|如何|教程|需要哪些|^(?:开发者|开发商)|吗[。!！]?$/.test(value)) return false
  const intent = value.replace(/^(?:请你?|麻烦你|能不能|可以)?(?:帮我|给我|为我)?/, '')
  if (/^(?:开发|实现|编写代码|搭建|修复|修改代码|重构)/.test(intent) && intent !== value) return true
  return /^(?:写|做|创建|开发|搭建|重构|修复|实现|修改)(?:一?[个款份座])?[^，,？?。！!\n]{0,28}(?:程序|应用|软件|网站|小游戏|网页|节拍器|app|脚本|代码|bug|工程)/i.test(
    intent,
  )
}

export function spokenNumber(value) {
  value = value.replace('两', '二')
  if (/^\d+$/.test(value)) return Number(value)
  const chars = '零一二三四五六七八九'
  const [left, right] = value.split('十')
  return right === undefined
    ? chars.indexOf(left)
    : (left ? chars.indexOf(left) : 1) * 10 + (right ? chars.indexOf(right) : 0)
}
function parseDaily(text) {
  const clock = text.match(
    /^每天\s*(早上|上午|中午|下午|晚上|晚|凌晨)?\s*([0-9一二三四五六七八九十两零]{1,3})(?:[:：](\d\d)|[点时](?:(半)|([0-9一二三四五六七八九十零]{1,3})分)?)\s*[，,。]?\s*(?:请|帮我|告诉我|发给我|提醒我|给我|发我|汇报一下|统计一下)?\s*(.+)$/,
  )
  if (!clock) return
  let hour = spokenNumber(clock[2])
  if (/下午|晚上|晚|中午/.test(clock[1]) && hour < 12) hour += 12
  if (clock[1] === '凌晨' && hour === 12) hour = 0
  const minute = clock[4] ? 30 : spokenNumber(clock[3] || clock[5] || '0')
  need(hour >= 0 && hour < 24 && minute >= 0 && minute < 60, '时间没听清，可以说「每天晚上九点」。')
  return {
    clock: String(hour).padStart(2, '0') + ':' + String(minute).padStart(2, '0'),
    input: clock[6].trim(),
  }
}

export function schedules(db, s, plugins) {
  const pages = db
    .all('SELECT id,clock,prompt,url,enabled FROM watches WHERE space=? ORDER BY id', s.id)
    .map((w) => ({ ...w, title: w.prompt + ' · ' + new URL(w.url).host, service: 'web' }))
  const tasks = db
    .all('SELECT id,clock,slug,input,enabled FROM routines WHERE space=? ORDER BY id', s.id)
    .map((r) => {
      const plugin = plugins.active(r.slug)
      const title = (plugin?.manifest.name || '待恢复的插件') + (r.input ? ' · ' + r.input.slice(0, 50) : '')
      return { ...r, title, service: 'plugin', paused: !plugin?.enabled }
    })
  return [...pages, ...tasks].sort((a, b) => a.clock.localeCompare(b.clock))
}
