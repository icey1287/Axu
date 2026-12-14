import { DatabaseSync } from 'node:sqlite'
import { mkdirSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { signalsForEdit, signals, topics, activityOf } from './memory-signals.js'
import { rankLearned } from './recall.js'
import { need } from './errors.js'

const segmenter = new Intl.Segmenter('zh', { granularity: 'word' })
const stopWords =
  /^(什么|我的|我们|之前|那个|这个|自己|可以|喜欢|哪里|记得|告诉|怎样|怎么|没有|一下|时候|昨天|今天|回忆|那里|有什么)$/
export function terms(text) {
  const words = new Set()
  for (const { segment, isWordLike } of segmenter.segment(text.normalize('NFKC').toLowerCase())) {
    if (!isWordLike || stopWords.test(segment)) continue
    if (segment.length > 1 || /[a-z0-9]/i.test(segment)) words.add(segment.slice(0, 64))
  }
  // Adjacent Han pairs also bridge different segmentation of places and dish names.
  for (const [part] of text.matchAll(/\p{Script=Han}{2,}/gu)) {
    for (let i = 1; i < part.length; i++) {
      const word = part.slice(i - 1, i + 1)
      if (!stopWords.test(word)) words.add(word)
    }
  }
  return [...words]
}

export function openStore(home, changed = () => {}) {
  mkdirSync(home, { recursive: true, mode: 0o700 })
  const db = new DatabaseSync(join(home, 'library.sqlite'))
  const all = (sql, ...args) => db.prepare(sql).all(...args)
  const get = (sql, ...args) => db.prepare(sql).get(...args)
  const run = (sql, ...args) => {
    const result = db.prepare(sql).run(...args)
    if (result.changes) changed()
    return result
  }
  function atomic(fn) {
    if (db.isTransaction) return fn()
    db.exec('BEGIN IMMEDIATE')
    try {
      const result = fn()
      db.exec('COMMIT')
      return result
    } catch (e) {
      db.exec('ROLLBACK')
      throw e
    }
  }
  db.exec(readFileSync(new URL('./schema.sql', import.meta.url), 'utf8'))

  function mediaText(id, forModel = false) {
    const entry = get('SELECT kind,content,labels,interpretation,backend FROM media WHERE memory=?', id)
    if (!entry || (forModel && (entry.backend === 'device' || pref('media.mode') === 'device'))) return ''
    return [
      entry.content &&
        (entry.kind === 'image' ? '本机识别文字' : entry.kind === 'audio' ? '语音转写' : '文档摘录') +
          ' · ' +
          entry.content.slice(0, 800),
      entry.labels && '本机分类，待核实 · ' + entry.labels,
      entry.interpretation && '模型解读，可能出错 · ' + entry.interpretation.slice(0, 480),
    ]
      .filter(Boolean)
      .join('\n')
  }
  function reindexMedia(id) {
    const row = get('SELECT body FROM memories WHERE id=?', id)
    if (!row) return
    run('DELETE FROM vectors WHERE memory=?', id)
    index(id, row.body)
  }
  function index(id, text) {
    run('DELETE FROM words WHERE rowid=?', id)
    run('INSERT INTO words(rowid,tokens) VALUES(?,?)', id, terms(text + ' ' + mediaText(id)).join(' '))
  }
  const space = (id) => need(get('SELECT * FROM spaces WHERE id=?', id), '工作区不存在', 404)
  const spaces = () => all('SELECT * FROM spaces ORDER BY id')
  function create(name, type = 'general') {
    name = name.trim()
    need(
      name && name.length <= 32 && !/[\s#\/\\\p{Cc}]/u.test(name),
      '请用 1–32 个字符命名，不能有空格、# 或斜杠',
    )
    need(!get('SELECT id FROM spaces WHERE name=?', name), '已有同名空间')
    need(['general', 'travel', 'code'].includes(type), '未知的工作区类型')
    return atomic(() => {
      const s = space(run('INSERT INTO spaces(name,type) VALUES(?,?)', name, type).lastInsertRowid)
      run('INSERT INTO threads VALUES(?,?,?,?)', s.id, 1, '', Date.now())
      return s
    })
  }

  atomic(() => {
    if (get('SELECT id FROM spaces LIMIT 1')) return
    create('日常')
    create('旅行手记', 'travel')
    create('代码工坊', 'code')
  })

  function pref(key, value) {
    if (value === undefined)
      return JSON.parse(get('SELECT value FROM prefs WHERE key=?', key)?.value ?? 'null')
    if (value === null) run('DELETE FROM prefs WHERE key=?', key)
    else run('INSERT OR REPLACE INTO prefs VALUES(?,?)', key, JSON.stringify(value))
    return value
  }
  function thread(s, id) {
    need(get('SELECT id FROM threads WHERE space=? AND id=?', s.id, id), '找不到这段对话', 404)
    return { ...s, thread: id }
  }
  function activate(s, id) {
    const next = thread(s, id)
    run('UPDATE spaces SET thread=? WHERE id=?', id, s.id)
    return next
  }
  function newThread(s, { focus = true } = {}) {
    return atomic(() => {
      const id = get('SELECT max(id)+1 AS id FROM threads WHERE space=?', s.id).id
      run('INSERT INTO threads VALUES(?,?,?,?)', s.id, id, '', Date.now())
      return focus ? activate(s, id) : { ...s, thread: id }
    })
  }
  function say(s, role, body, photo = null, meta = {}) {
    return atomic(() => {
      const at = Date.now()
      const id = run(
        'INSERT INTO messages(space,thread,role,body,photo,at,meta) VALUES(?,?,?,?,?,?,?)',
        s.id,
        s.thread,
        role,
        body,
        photo,
        at,
        JSON.stringify(meta),
      ).lastInsertRowid
      run(
        "UPDATE threads SET at=?,title=CASE WHEN title='' THEN ? ELSE title END WHERE space=? AND id=?",
        at,
        body.replace(/\s+/g, ' ').slice(0, 36),
        s.id,
        s.thread,
      )
      return id
    })
  }
  function history(s, n = 16, before = Number.MAX_SAFE_INTEGER) {
    return all(
      'SELECT * FROM messages WHERE space=? AND thread=? AND id<? ORDER BY id DESC LIMIT ?',
      s.id,
      s.thread,
      before,
      n,
    )
      .reverse()
      .map((row) => ({ ...row, meta: JSON.parse(row.meta) }))
  }
  function remember(s, body, kind = 'moment', photo = null, { at = Date.now(), source = null } = {}) {
    need(body.trim(), '请写下要记录的内容')
    return atomic(() => {
      const id = run(
        'INSERT INTO memories(space,kind,body,photo,at,source) VALUES(?,?,?,?,?,?)',
        s.id,
        kind,
        body,
        photo,
        at,
        source,
      ).lastInsertRowid
      index(id, body)
      return id
    })
  }
  function pin(s, id, kind) {
    const line = need(
      get("SELECT * FROM messages WHERE id=? AND role='user' AND space=? AND thread=?", id, s.id, s.thread),
      '请选择这段对话中的一条消息',
    )
    need(
      ['profile', 'note'].includes(kind) &&
        !line.photo &&
        !JSON.parse(line.meta).local &&
        line.body !== '[已删除的记录]',
      '只能保存未归档的文字消息',
    )
    return atomic(() => {
      need(!get('SELECT id FROM memories WHERE source=?', id), '这条消息已存入记忆')
      const memory = remember(s, line.body, kind, null, { at: line.at, source: id })
      run(
        "UPDATE messages SET meta=json_set(meta,'$.local',json('true'),'$.memory',?) WHERE id=?",
        memory,
        id,
      )
      return memory
    })
  }
  const learning = (s, enabled) => pref('learn.' + s.id, enabled) !== false
  // A correction must also retire turns in which the old fact was quoted.
  // Preserve the transcript for the human. Do not replay it to the next model.
  function retire(space, id) {
    run(
      "UPDATE messages SET meta=json_set(meta,'$.retired',1) WHERE space=? AND (EXISTS (SELECT 1 FROM json_each(meta,'$.learned') WHERE value=?) OR EXISTS (SELECT 1 FROM json_each(meta,'$.context') WHERE value=?))",
      space,
      id,
      id,
    )
  }
  function learn(s, source, facts) {
    if (!facts.length || !learning(s)) return []
    const line = get(
      "SELECT at,body,meta FROM messages WHERE id=? AND role='user' AND space=? AND thread=?",
      source,
      s.id,
      s.thread,
    )
    if (!line || JSON.parse(line.meta).level !== 'space') return []
    return atomic(() => {
      const ids = []
      for (const fact of new Map(facts.map((x) => [x.slot, x])).values()) {
        if (!line.body.includes(fact.body)) continue
        const old = get(
          'SELECT m.* FROM learned l JOIN memories m ON m.id=l.memory WHERE l.space=? AND l.slot=?',
          s.id,
          fact.slot,
        )
        if (old && old.source > source) continue
        if (get("SELECT id FROM memories WHERE kind='profile' AND body=?", fact.body)) continue
        const id = old?.id ?? remember(s, fact.body, 'learned', null, { at: line.at, source })
        if (old) {
          if (old.body !== fact.body) retire(s.id, id)
          run('DELETE FROM observations WHERE inference=?', id)
          run('UPDATE memories SET body=?,at=?,source=? WHERE id=?', fact.body, line.at, source, id)
          index(id, fact.body)
        }
        run(
          'INSERT OR REPLACE INTO learned(memory,space,slot,category,topics) VALUES(?,?,?,?,?)',
          id,
          s.id,
          fact.slot,
          fact.category,
          JSON.stringify(fact.topics),
        )
        ids.push(id)
      }
      if (ids.length)
        run(
          "UPDATE messages SET meta=json_set(meta,'$.learned',json(?)) WHERE id=?",
          JSON.stringify(ids),
          source,
        )
      return ids
    })
  }
  function infer(s, id) {
    const moment = get("SELECT * FROM memories WHERE id=? AND kind='moment' AND space=?", id, s.id)
    if (!moment || !learning(s)) return
    const activity = activityOf(moment.body)
    if (!activity) return
    atomic(() => {
      run('INSERT INTO observations(moment,space,activity) VALUES(?,?,?)', id, s.id, activity)
      const days = get(
        "SELECT count(DISTINCT date(m.at/1000,'unixepoch','localtime')) AS n FROM observations o JOIN memories m ON m.id=o.moment WHERE o.space=? AND o.activity=? AND m.at BETWEEN ? AND ?",
        s.id,
        activity,
        moment.at - 35 * 86400000,
        moment.at,
      ).n
      if (days < 3) return
      const slot = 'routine:' + activity
      const existing = get('SELECT memory,category FROM learned WHERE space=? AND slot=?', s.id, slot)
      if (existing && existing.category !== 'inference') return
      const memory =
        existing?.memory ??
        remember(s, '有几天都提到了「' + activity + '」，可能是个习惯。', 'learned', null, {
          at: moment.at,
          source: moment.source,
        })
      if (!existing)
        run(
          'INSERT INTO learned VALUES(?,?,?,?,?)',
          memory,
          s.id,
          slot,
          'inference',
          JSON.stringify(topics(activity)),
        )
      else run('UPDATE memories SET at=?,source=? WHERE id=?', moment.at, moment.source, memory)
      run('UPDATE observations SET inference=? WHERE space=? AND activity=?', memory, s.id, activity)
    })
  }
  function detach(id) {
    const related = get('SELECT inference FROM observations WHERE moment=?', id)?.inference
    if (related) forget(related)
    run('DELETE FROM observations WHERE moment=? OR inference=?', id, id)
  }
  function editMemory(id, patch) {
    const old = need(get('SELECT * FROM memories WHERE id=?', id), '记忆不存在', 404)
    const { body, at, kind } = { ...old, ...patch }
    need(body.trim(), '请填写内容')
    need(kind !== 'learned' || old.kind === 'learned', '自动记忆只能从对话中生成')
    atomic(() => {
      detach(id)
      if (old.kind === 'learned') {
        retire(old.space, id)
        const current = get('SELECT * FROM learned WHERE memory=?', id)
        if (kind === 'learned') {
          const entry = signalsForEdit(body.trim(), current)
          need(
            !get(
              'SELECT memory FROM learned WHERE space=? AND slot=? AND memory<>?',
              old.space,
              entry.slot,
              id,
            ),
            '已有同一主题的记忆，请直接编辑那一条。',
          )
          run(
            'UPDATE learned SET slot=?,category=?,topics=? WHERE memory=?',
            entry.slot,
            entry.category,
            JSON.stringify(entry.topics),
            id,
          )
        } else {
          run('DELETE FROM learned WHERE memory=?', id)
          run('UPDATE memories SET source=NULL WHERE id=?', id)
        }
      }
      run('UPDATE memories SET body=?,kind=?,at=? WHERE id=?', body.trim(), kind, at, id)
      if (patch.clearMedia && old.photo) {
        run('DELETE FROM media WHERE memory=?', id)
        run('DELETE FROM vectors WHERE memory=?', id)
      }
      index(id, body)
      if (old.source && old.kind !== 'learned' && !old.photo)
        run('UPDATE messages SET body=? WHERE id=?', body.trim(), old.source)
    })
  }
  function forget(id) {
    const old = need(get('SELECT * FROM memories WHERE id=?', id), '记忆不存在', 404)
    atomic(() => {
      detach(id)
      run('DELETE FROM memories WHERE id=?', id)
      if (old.kind === 'learned') retire(old.space, id)
      else if (old.source) {
        run("UPDATE messages SET body='[已删除的记录]',photo=NULL WHERE id=?", old.source)
        run(
          "UPDATE threads SET title='已删除的记录' WHERE space=? AND (SELECT min(id) FROM messages WHERE space=threads.space AND thread=threads.id)=?",
          old.space,
          old.source,
        )
      }
      if (old.photo)
        run(
          'DELETE FROM photos WHERE id=? AND NOT EXISTS(SELECT 1 FROM messages WHERE photo=?) AND NOT EXISTS(SELECT 1 FROM memories WHERE photo=?)',
          old.photo,
          old.photo,
          old.photo,
        )
    })
  }
  function find(s, text, limit = 8, includeLearned = learning(s)) {
    const query = terms(text)
      .slice(0, 32)
      .map((x) => '"' + x.replaceAll('"', '""') + '"')
      .join(' OR ')
    if (!query)
      return text.trim()
        ? all(
            "SELECT * FROM memories WHERE (space=? OR kind='profile') AND (? OR kind!='learned') AND instr(body,?)>0 ORDER BY at DESC LIMIT ?",
            s.id,
            Number(includeLearned),
            text.trim(),
            limit,
          )
        : []
    return all(
      "SELECT m.* FROM words JOIN memories m ON m.id=words.rowid WHERE words MATCH ? AND (m.space=? OR m.kind='profile') AND (? OR m.kind!='learned') ORDER BY rank,m.id DESC LIMIT ?",
      query,
      s.id,
      Number(includeLearned),
      limit,
    )
  }
  function recall(s, text, similarity = new Map()) {
    const hits = find(s, text, 8, false)
    const selected = learning(s)
      ? rankLearned(
          all(
            'SELECT m.*,l.category,l.slot,l.topics FROM learned l JOIN memories m ON m.id=l.memory WHERE l.space=? ORDER BY at DESC,id DESC',
            s.id,
          ),
          text,
          similarity,
          terms,
        )
      : []
    const related = [...similarity]
      .filter(([, v]) => v >= 0.81)
      .slice(0, 3)
      .map(([id]) => get("SELECT * FROM memories WHERE id=? AND space=? AND kind<>'learned'", id, s.id))
      .filter(Boolean)
    const recent = all(
      "SELECT * FROM memories WHERE space=? AND kind NOT IN ('learned','profile') ORDER BY at DESC LIMIT 5",
      s.id,
    )
    const profile = all("SELECT * FROM memories WHERE kind='profile' ORDER BY at DESC LIMIT 8")
    const slots = new Set(selected.map((m) => m.slot))
    const now = [...selected, ...hits, ...related, ...profile, ...recent].filter(
      (m) => m.kind !== 'profile' || !slots.has(signals(m.body).facts[0]?.slot),
    )
    return [...new Map(now.map((x) => [x.id, x])).values()]
  }
  function imageType(buf) {
    const mime =
      buf[0] === 255 && buf[1] === 216
        ? 'image/jpeg'
        : buf.subarray(0, 8).toString('hex') === '89504e470d0a1a0a'
          ? 'image/png'
          : buf.toString('ascii', 0, 4) === 'RIFF' && buf.toString('ascii', 8, 12) === 'WEBP'
            ? 'image/webp'
            : null
    need(mime && buf.length <= 8 * 1024 * 1024, '请选择 8 MB 以内的 JPG、PNG 或 WebP 照片')
    return mime
  }
  function photo(buf) {
    const mime = imageType(buf)
    return run('INSERT INTO photos(mime,data) VALUES(?,?)', mime, buf).lastInsertRowid
  }
  function doc(s, title, body, kind = 'markdown', refs = []) {
    return run(
      'INSERT INTO docs(space,title,body,at,kind,refs) VALUES(?,?,?,?,?,?)',
      s.id,
      title.slice(0, 80),
      body,
      Date.now(),
      kind,
      JSON.stringify(refs),
    ).lastInsertRowid
  }
  function readDoc(id) {
    const row = need(get('SELECT * FROM docs WHERE id=?', id), '作品不存在', 404)
    const refs = JSON.parse(row.refs)
    const sources = all(
      "SELECT id,at,body,photo,kind FROM memories WHERE space=? AND id IN (SELECT value FROM json_each(?)) AND kind='moment' ORDER BY at,id",
      row.space,
      row.refs,
    )
    return { ...row, refs, sources }
  }
  return {
    all,
    get,
    run,
    atomic,
    space,
    spaces,
    create,
    thread,
    newThread,
    activate,
    pref,
    say,
    history,
    remember,
    mediaText,
    reindexMedia,
    imageType,
    learn,
    infer,
    learning,
    find,
    pin,
    editMemory,
    forget,
    recall,
    photo,
    doc,
    readDoc,
    close: () => db.close(),
  }
}
