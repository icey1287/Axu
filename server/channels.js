import { workspaceWords, compound } from './language.js'
import { need } from './errors.js'

export function route(db, id, thread, text, via, allowCommands, selection) {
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
  const words = selection || workspaceWords(text)
  const tagged = words.destination
    ? [text, words.destination, words.text]
    : text.match(/^#([^\s#]+)(?:\s+([\s\S]+))?$/)
  if (!tagged && !words.create && !selection && !text.startsWith('/') && compound(text)) return { s, text }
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
      "SELECT DISTINCT t.id,t.title,t.at FROM threads t LEFT JOIN messages m ON m.space=t.space AND m.thread=t.id WHERE t.space=? AND t.id<>? AND (instr(t.title,?)>0 OR (m.role='user' AND instr(m.body,?)>0)) ORDER BY t.at DESC LIMIT 5",
      s.id,
      s.thread,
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

export function topicsIn(db, s) {
  return db
    .all('SELECT id,title FROM threads WHERE space=? ORDER BY at DESC LIMIT 15', s.id)
    .map((t) => '「' + (t.title || '新话题') + '」' + (t.id === s.thread ? ' · 当前' : ''))
    .join('\n')
}
export function spacesIn(db, s) {
  return db
    .spaces()
    .map((item) => '「' + item.name + '」' + (item.id === s.id ? ' · 当前' : ''))
    .join('\n')
}
