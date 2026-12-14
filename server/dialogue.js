import { redact } from './mac.js'

// The store is the event log. Project complete exchanges, never raw execution
// data, approvals or drafts. A background notification can interleave a pair.
function* exchanges(rows) {
  let question
  for (const row of rows) {
    if (row.meta.background) continue
    if (row.role === 'user') question = row
    else if (row.role === 'assistant') {
      if (question && (!row.meta.replyTo || row.meta.replyTo === question.id)) yield [question, row]
      question = undefined
    }
  }
}

function excerpt(text, limit) {
  const clean = redact(text)
  if (clean.length <= limit) return clean
  const head = Math.floor((limit - 12) * 0.55)
  return clean.slice(0, head) + '\n[…]\n' + clean.slice(-(limit - head - 12))
}

export function dialogue(db, s, before, { level, via, project, inactive = new Set() }) {
  const kept = [],
    ids = [],
    protectedHistory = [],
    queries = [],
    links = []
  const result = { history: kept, historyIds: ids, queries, links, protectedHistory }
  if (level === 'single' || before === 0) return result
  const visible = ({ meta, body, photo }) =>
    meta.level === level &&
    !photo &&
    !meta.mediaSource &&
    !meta.retired &&
    !meta.error &&
    !meta.confirmation &&
    !meta.job &&
    body !== '[已删除的记录]' &&
    (!meta.channel || meta.channel === via) &&
    (!meta.projectTag || meta.projectTag === project?.()) &&
    !meta.learned?.some((id) => inactive.has(id)) &&
    !meta.context?.some((id) => inactive.has(id))

  let remaining = 8000
  const pairs = [...exchanges(db.history(s, 128, before))]
  for (const [q, a] of pairs.reverse()) {
    const m = a.meta
    if (!visible(q) || !visible(a)) continue
    // Explicit inclusion for conversation results. Local command payloads
    // stay private even when the command has a human-readable receipt.
    if (!(m.dialogue ?? (m.historyCount != null || m.links?.length || (!q.meta.local && !m.local)))) continue
    if (via && q.meta.via && q.meta.via !== (via === 'mac' ? 'mac' : 'wechat')) continue
    const limit = kept.length < 4 ? 2100 : 640
    const question = excerpt(q.body, Math.min(limit, 1200))
    const answer = excerpt(a.body, limit)
    if (remaining < question.length + answer.length) break
    remaining -= question.length + answer.length
    kept.unshift({ role: 'user', content: question }, { role: 'assistant', content: answer })
    // Carry the origin of private context forward without classifying
    // every ordinary conversation topic as a local record.
    if (m.context?.length || m.documents?.length || m.privateSources || (m.local && !m.links?.length))
      protectedHistory.push(question, answer)
    ids.unshift(q.id, a.id)
    if (m.queries) queries.push(...m.queries)
    if (m.links) links.push(...m.links)
    if (kept.length >= 24) break
  }
  return result
}
