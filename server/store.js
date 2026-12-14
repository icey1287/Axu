import {DatabaseSync} from 'node:sqlite'
import {mkdirSync} from 'node:fs'
import {join} from 'node:path'

const segmenter = new Intl.Segmenter('zh', {granularity:'word'})
export function terms(text) {
  const words = new Set()
  for (const {segment,isWordLike} of segmenter.segment(text.toLowerCase())) {
    if (!isWordLike || /^(什么|我的|我们|之前|那个|这个|自己|可以|喜欢|哪里|记得)$/.test(segment)) continue
    if (segment.length>1 || /[a-z0-9]/i.test(segment)) words.add(segment)
    if (/^\p{Script=Han}+$/u.test(segment)) {
      for(let i=1;i<segment.length;i++) words.add(segment.slice(i-1,i+1))
    }
  }
  return [...words]
}

export function openStore(home) {
  mkdirSync(home,{recursive:true,mode:0o700})
  const db=new DatabaseSync(join(home,'axu.sqlite'))
  const all=(sql,...args)=>db.prepare(sql).all(...args)
  const get=(sql,...args)=>db.prepare(sql).get(...args)
  const run=(sql,...args)=>db.prepare(sql).run(...args)
  db.exec(`
    PRAGMA journal_mode=WAL;
    PRAGMA foreign_keys=ON;
    PRAGMA busy_timeout=3000;
    CREATE TABLE IF NOT EXISTS spaces(id INTEGER PRIMARY KEY,name TEXT UNIQUE NOT NULL, thread INTEGER DEFAULT 1);
    CREATE TABLE IF NOT EXISTS messages(id INTEGER PRIMARY KEY, space INTEGER REFERENCES spaces,thread INTEGER,role TEXT,body TEXT,photo INTEGER,at INTEGER);
    CREATE INDEX IF NOT EXISTS flow ON messages(space,thread,id);
    CREATE TABLE IF NOT EXISTS memories(id INTEGER PRIMARY KEY AUTOINCREMENT,space INTEGER REFERENCES spaces, kind TEXT,body TEXT,photo INTEGER,at INTEGER);
    CREATE VIRTUAL TABLE IF NOT EXISTS words USING fts5(tokens);
    CREATE TRIGGER IF NOT EXISTS forget AFTER DELETE ON memories BEGIN DELETE FROM words WHERE rowid=old.id; END;
    CREATE TABLE IF NOT EXISTS photos(id INTEGER PRIMARY KEY, mime TEXT, data BLOB);
    CREATE TABLE IF NOT EXISTS docs(id INTEGER PRIMARY KEY, space INTEGER REFERENCES spaces,title TEXT,body TEXT,at INTEGER);
    CREATE TABLE IF NOT EXISTS watches(id INTEGER PRIMARY KEY AUTOINCREMENT,space INTEGER REFERENCES spaces,clock TEXT,url TEXT,prompt TEXT,enabled INTEGER DEFAULT 1,lastDay TEXT, snapshot TEXT,result TEXT,at INTEGER);
    CREATE TABLE IF NOT EXISTS jobs(id INTEGER PRIMARY KEY AUTOINCREMENT,space INTEGER REFERENCES spaces,thread INTEGER,agent TEXT,prompt TEXT,status TEXT,result TEXT,via TEXT,at INTEGER);
    CREATE TABLE IF NOT EXISTS prefs(key TEXT PRIMARY KEY,value TEXT);
    CREATE TABLE IF NOT EXISTS seen(id TEXT PRIMARY KEY,at INTEGER);
  `)
  if(!get('SELECT id FROM spaces')) db.exec("INSERT INTO spaces(name) VALUES ('日常'),('旅行手记'),('代码工坊')")
  const space=id=>get('SELECT * FROM spaces WHERE id=?',id)
  function create(name) {
    name=name.trim()
    if(!name || name.length>32 || /[\s#\/]/.test(name)) throw Error('请用 1–32 个字符命名，不能有空格、# 或 /')
    if(get('SELECT id FROM spaces WHERE name=?',name)) throw Error('已有同名空间')
    return space(run('INSERT INTO spaces(name) VALUES(?)',name).lastInsertRowid)
  }
  function pref(key,value) {
    if (value===undefined) return JSON.parse(get('SELECT value FROM prefs WHERE key=?',key)?.value??'null')
    run('INSERT OR REPLACE INTO prefs VALUES(?,?)',key,JSON.stringify(value))
  }
  function say(s,role,body,photo=null) {
    run('INSERT INTO messages(space,thread,role,body,photo,at) VALUES(?,?,?,?,?,?)',s.id,s.thread,role,body,photo,Date.now())
    return body
  }
  function history(s,n=16) {
    return all('SELECT * FROM messages WHERE space=? AND thread=? ORDER BY id DESC LIMIT ?',s.id,s.thread,n).reverse()
  }
  function remember(s,body,kind='moment',photo=null) {
    if(!body.trim()) throw Error('请写下要记录的内容')
    db.exec('BEGIN')
    try {
      const id=run('INSERT INTO memories(space,kind,body,photo,at) VALUES(?,?,?,?,?)',s.id,kind,body,photo,Date.now()).lastInsertRowid
      run('INSERT INTO words(rowid,tokens) VALUES(?,?)',id,terms(body).join(' '))
      db.exec('COMMIT')
      return id
    } catch(e) {db.exec('ROLLBACK');throw e}
  }
  function recall(s,text) {
    const query=terms(text).slice(0,32).map(x=>'"'+x.replaceAll('"','""')+'"').join(' OR ')
    const hits=query?all(`SELECT m.* FROM words JOIN memories m ON m.id=words.rowid
      WHERE words MATCH ? AND (m.space=? OR m.kind='profile') ORDER BY rank,m.id DESC LIMIT 6`,query,s.id):[]
    const recent=all("SELECT * FROM memories WHERE space=? OR kind='profile' ORDER BY id DESC LIMIT 5",s.id)
    const profile=all("SELECT * FROM memories WHERE kind='profile' ORDER BY id DESC LIMIT 8")
    return [...new Map([...hits,...recent,...profile].map(x=>[x.id,x])).values()]
  }
  function photo(buf) {
    const mime=buf[0]===255 && buf[1]===216 ? 'image/jpeg' : buf.subarray(0,8).toString('hex')==='89504e470d0a1a0a' ? 'image/png' :
      buf.toString('ascii',0,4)==='RIFF' && buf.toString('ascii',8,12)==='WEBP' ? 'image/webp' : null
    if (!mime || buf.length>8*1024*1024) throw Error('请选择 8 MB 以内的 JPG、PNG 或 WebP 照片')
    return run('INSERT INTO photos(mime,data) VALUES(?,?)',mime,buf).lastInsertRowid
  }
  function doc(s,title,body) {
    return run('INSERT INTO docs(space,title,body,at) VALUES(?,?,?,?)',s.id,title.slice(0,80),body,Date.now()).lastInsertRowid
  }
  return {all,get,run,space,create,pref,say,history,remember,recall,photo,doc,close:()=>db.close()}
}
