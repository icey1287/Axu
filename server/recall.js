import { execFile } from 'node:child_process'
import { topics } from './memory-signals.js'

const general =
  /我(?:的|平时|一般|都|有哪些)?(?:兴趣|爱好|口味|偏好|习惯|喜好|喜欢|近况|职业|工作|情况)|你对我|了解我|适合我的|认识我|关于我|我(?:最近|现在|近来)?在忙|结合我的|我是谁|我叫什么|我住哪|about me|my (?:favorite|habits|preferences)|what do I like/i
const day = 86400000
export function rankLearned(entries, text, similarity, terms) {
  const keys = new Set(terms(text))
  const related = new Set(topics(text))
  const broad = general.test(text)
  const now = Date.now()
  const ranked = []
  for (const m of entries) {
    const days = Math.max(0, (now - m.at) / day)
    if (m.category === 'phase' && days > 35 && !/以前|当时|去年|过去|之前|那时|上个月/.test(text)) continue
    const style = m.slot.startsWith('style:')
    const entity = m.slot.split(':').at(-1)
    const match = entity.length >= 2 && text.toLowerCase().includes(entity)
    const sameDomain = JSON.parse(m.topics).some((topic) => related.has(topic))
    const lexical = terms(m.body).filter(
      (k) =>
        keys.has(k) &&
        !/^(喜欢|我喜|我想|个性|我是|我不|不喜|我爱|我在|现在|最近|一个|我有|我会|推荐|请你|我常|每次|每周|一下|最近|关于|怎样|我对|如何)$/.test(
          k,
        ),
    ).length
    const semantic = similarity.get(m.id) || 0
    let score = (style ? 7 : 0) + (match ? 6 : 0) + (sameDomain ? 4 : 0) + Math.min(4, lexical * 1.5)
    if (semantic >= 0.79 || score > 0 || broad) score += Math.max(0, semantic - 0.52) * 6
    if (broad || !text) score += 1
    if (/忙|近况|近来/.test(text) && m.category === 'phase') score += 3
    if (/习惯/.test(text) && m.category === 'habit') score += 2
    if (!score) continue
    ranked.push({ m, score: score + 1 / (days + 1) })
  }
  return ranked
    .sort((a, b) => b.score - a.score)
    .slice(0, broad ? 8 : 5)
    .map((x) => x.m)
}

function embed(reader, texts, signal) {
  return new Promise((resolve, reject) => {
    const p = execFile(
      reader,
      ['--axu-embed'],
      { timeout: 3500, maxBuffer: 1024 * 1024, signal },
      (error, out) => {
        if (error) return reject(error)
        try {
          resolve(JSON.parse(out))
        } catch (e) {
          reject(e)
        }
      },
    )
    p.stdin.on('error', () => {})
    p.stdin.end(JSON.stringify(texts))
  })
}
function vector(blob) {
  if (!blob?.byteLength || blob.byteLength % 4) return
  return new Float32Array(blob.buffer.slice(blob.byteOffset, blob.byteOffset + blob.byteLength))
}
function cosine(a, b) {
  if (!a || a.length !== b?.length) return 0
  let cross = 0,
    aa = 0,
    bb = 0
  for (let i = 0; i < a.length; i++) {
    cross += a[i] * b[i]
    aa += a[i] ** 2
    bb += b[i] ** 2
  }
  return cross / Math.sqrt(aa * bb) || 0
}
// The system language model sees only this workspace. Cache by memory ID;
// editing invalidates the vector and deleting the source cascades to this table.
export async function semanticRecall(db, s, text, c, signal) {
  if (!c.reader || !text) return new Map()
  const args = [s.id, Number(db.learning(s))]
  const scope = "m.space=? AND (m.kind!='learned' OR ?)"
  if (!db.get('SELECT m.id FROM memories m WHERE ' + scope + ' LIMIT 1', ...args)) return new Map()
  const missing = db.all(
    'SELECT m.id,m.body FROM memories m LEFT JOIN vectors v ON m.id=v.memory WHERE ' +
      scope +
      ' AND v.memory IS NULL ORDER BY m.at DESC LIMIT 32',
    ...args,
  )
  try {
    const output = await embed(
      c.reader,
      [text, ...missing.map((x) => [x.body, db.mediaText(x.id)].filter(Boolean).join(' '))].map((x) =>
        x.slice(0, 320),
      ),
      signal,
    )
    signal?.throwIfAborted()
    if (!output?.length) return new Map()
    const [query, ...rows] = output
    db.atomic(() => {
      rows.forEach((row, i) => {
        const entry = missing[i]
        if (
          !entry ||
          !row?.model ||
          !row.data ||
          !db.get('SELECT id FROM memories WHERE id=? AND body=?', entry.id, entry.body)
        )
          return
        db.run(
          'INSERT OR REPLACE INTO vectors VALUES(?,?,?)',
          entry.id,
          row.model,
          Buffer.from(row.data, 'base64'),
        )
      })
    })
    if (!query?.data) return new Map()
    const q = vector(Buffer.from(query.data, 'base64'))
    const matches = db
      .all(
        'SELECT v.memory,v.embedding FROM vectors v JOIN memories m ON m.id=v.memory WHERE ' +
          scope +
          ' AND v.model=?',
        ...args,
        query.model,
      )
      .map((v) => [v.memory, cosine(q, vector(v.embedding))])
    return new Map(matches.sort((a, b) => b[1] - a[1]))
  } catch {
    signal?.throwIfAborted()
    return new Map()
  }
}
