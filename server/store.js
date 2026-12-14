import { DatabaseSync } from 'node:sqlite'
import { mkdirSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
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
  const db = new DatabaseSync(join(home, 'axu.sqlite'))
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
  if (get('PRAGMA user_version').user_version < 1)
    atomic(() => {
      if (!get('SELECT id FROM spaces'))
        db.exec("INSERT INTO spaces(name) VALUES ('日常'),('旅行手记'),('代码工坊')")
      db.exec(
        "ALTER TABLE spaces ADD COLUMN type TEXT DEFAULT 'general';" +
          "UPDATE spaces SET type='travel' WHERE name='旅行手记';" +
          "UPDATE spaces SET type='code' WHERE name='代码工坊';" +
          "ALTER TABLE messages ADD COLUMN meta TEXT DEFAULT '{}';" +
          'ALTER TABLE memories ADD COLUMN source INTEGER;' +
          "ALTER TABLE docs ADD COLUMN refs TEXT DEFAULT '[]';" +
          "ALTER TABLE docs ADD COLUMN kind TEXT DEFAULT 'markdown';" +
          'ALTER TABLE jobs ADD COLUMN cwd TEXT;' +
          'ALTER TABLE jobs ADD COLUMN finished INTEGER;' +
          'ALTER TABLE watches ADD COLUMN thread INTEGER DEFAULT 1;' +
          "ALTER TABLE watches ADD COLUMN via TEXT DEFAULT 'mac';" +
          "ALTER TABLE watches ADD COLUMN state TEXT DEFAULT 'idle';" +
          'ALTER TABLE watches ADD COLUMN checked INTEGER;' +
          'INSERT INTO threads SELECT space,thread,substr(body,1,36),min(at) FROM messages GROUP BY space,thread;' +
          "INSERT OR IGNORE INTO threads SELECT id,thread,'',0 FROM spaces;" +
          'PRAGMA user_version=1',
      )
      for (const row of all('SELECT id,body FROM memories')) index(row.id, row.body)
    })

  function index(id, text) {
    run('DELETE FROM words WHERE rowid=?', id)
    run('INSERT INTO words(rowid,tokens) VALUES(?,?)', id, terms(text).join(' '))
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
  function editMemory(id, patch) {
    const old = need(get('SELECT * FROM memories WHERE id=?', id), '记忆不存在', 404)
    const { body, at, kind } = { ...old, ...patch }
    need(body.trim(), '请填写内容')
    atomic(() => {
      run('UPDATE memories SET body=?,kind=?,at=? WHERE id=?', body.trim(), kind, at, id)
      index(id, body)
      if (old.source) run('UPDATE messages SET body=? WHERE id=?', body.trim(), old.source)
    })
  }
  function forget(id) {
    const old = need(get('SELECT * FROM memories WHERE id=?', id), '记忆不存在', 404)
    atomic(() => {
      run('DELETE FROM memories WHERE id=?', id)
      if (old.source) {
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
  function find(s, text, limit = 8) {
    const query = terms(text)
      .slice(0, 32)
      .map((x) => '"' + x.replaceAll('"', '""') + '"')
      .join(' OR ')
    if (!query)
      return text.trim()
        ? all(
            "SELECT * FROM memories WHERE (space=? OR kind='profile') AND instr(body,?)>0 ORDER BY at DESC LIMIT ?",
            s.id,
            text.trim(),
            limit,
          )
        : []
    return all(
      "SELECT m.* FROM words JOIN memories m ON m.id=words.rowid WHERE words MATCH ? AND (m.space=? OR m.kind='profile') ORDER BY rank,m.id DESC LIMIT ?",
      query,
      s.id,
      limit,
    )
  }
  function recall(s, text) {
    const hits = find(s, text)
    const recent = all(
      "SELECT * FROM memories WHERE space=? AND kind!='profile' ORDER BY at DESC LIMIT 5",
      s.id,
    )
    const profile = all("SELECT * FROM memories WHERE kind='profile' ORDER BY at DESC LIMIT 8")
    return [...new Map([...hits, ...profile, ...recent].map((x) => [x.id, x])).values()]
  }
  function photo(buf) {
    const mime =
      buf[0] === 255 && buf[1] === 216
        ? 'image/jpeg'
        : buf.subarray(0, 8).toString('hex') === '89504e470d0a1a0a'
          ? 'image/png'
          : buf.toString('ascii', 0, 4) === 'RIFF' && buf.toString('ascii', 8, 12) === 'WEBP'
            ? 'image/webp'
            : null
    need(mime && buf.length <= 8 * 1024 * 1024, '请选择 8 MB 以内的 JPG、PNG 或 WebP 照片')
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
