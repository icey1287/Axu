import { agree, decline, local, phrase } from './followups.js'
import { categories, signals } from './memory-signals.js'
import { contextLevel } from './context.js'

export function observe({ db, s, text, level, signal, before, assistant }) {
  if (level !== 'space' || !db.learning(s) || assistant?.request.active || assistant?.request.web) return
  const { facts, tool } = signals(text)
  if (!tool && !facts.length) return
  return {
    facts,
    tool,
    finish(result) {
      if (
        !facts.length ||
        signal?.aborted ||
        result.meta?.error ||
        result.meta?.job ||
        result.question ||
        contextLevel(db, s) !== 'space'
      )
        return
      const ids = db.learn(s, before, facts)
      if (ids.length) result.meta.learned = ids
    },
  }
}

export function memoryRequest({ db, s, text, question, level }) {
  const q = phrase(text).replace(/^(?:请你?|帮我|麻烦你)/, '')
  const toggle = q.match(/^(打开|开启|恢复|启用|关闭|停用|暂停|关掉)(?:这个工作区的?)?(?:自动|主动)记忆$/)
  if (toggle) {
    const enabled = /^(打开|开启|恢复|启用)/.test(q)
    db.learning(s, enabled)
    return local(
      '已' +
        (enabled ? '开启' : '暂停') +
        '「' +
        s.name +
        '」的主动记忆。' +
        (enabled ? '只会在使用工作区记忆时生效。' : '已有记忆会保留，暂停期间不再自动学习或引用它们。'),
    )
  }
  if (level !== 'space') return
  if (question?.kind === 'forget' && (agree(q) || decline(q))) {
    if (decline(q)) return local('好，保留这条记忆。')
    const current = db.get(
      "SELECT id FROM memories WHERE id=? AND space=? AND kind='learned' AND at=? AND body=?",
      question.id,
      s.id,
      question.at,
      question.body,
    )
    if (!current) return local('那条记忆已经变了，请重新确认要忘掉的内容。')
    db.forget(current.id)
    return local('已忘掉这条主动记忆。原聊天仍然保留。')
  }
  const list =
    /^(?:你(?:都)?(?:从聊天里|自动|主动|从对话中)?记住了(?:我的|我)?(?:些|哪些|什么|哪些事|些什么)|你(?:都)?记得我(?:什么|哪些事|的哪些偏好)|(?:看看|列出|查看|显示)(?:我的)?(?:聊天中记下的|主动记忆|自动记忆|偏好和习惯))[？?]?$/.test(
      q,
    )
  const forget = q.match(
    /^(?:忘掉|忘记|别再记|删除)(?:这条记忆|关于|我之前说的)?[「“]?(.{1,76}?)[」”]?(?:的)?(?:主动记忆|自动记忆|记忆|偏好|这件事|这条记录)?$/,
  )
  if (!list && !forget) return
  if (forget && /^(?:删除|别再记)/.test(q) && !/(?:记忆|偏好|这件事)$/.test(q)) return
  const rows = db.all(
    'SELECT m.*,l.category FROM learned l JOIN memories m ON m.id=l.memory WHERE l.space=? AND instr(m.body,?)>0 ORDER BY m.at DESC,m.id DESC LIMIT 16',
    s.id,
    forget?.[1] || '',
  )
  if (!rows.length)
    return local(forget ? '在这里没有找到匹配的主动记忆。' : '我还没从这个工作区的聊天里记下什么。')
  if (forget && rows.length === 1) {
    const { id, at, body } = rows[0]
    return local('要忘掉「' + body + '」吗？原聊天会保留。', {}, { kind: 'forget', id, at, body })
  }
  return local(
    (forget ? '有几条符合，可以说得再具体一点。' : '在「' + s.name + '」里，我从聊天中记下了这些。') +
      '\n' +
      rows.map((m) => '· ' + categories[m.category] + '　' + m.body).join('\n'),
    { refs: rows.map((m) => m.id) },
  )
}
