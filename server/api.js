import { Hono } from 'hono'
import { bodyLimit } from 'hono/body-limit'
import { serveStatic } from '@hono/node-server/serve-static'
import { z } from 'zod'
import { readFileSync, existsSync } from 'node:fs'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { execFile } from 'node:child_process'
import { need, UserError } from './errors.js'
import { executable, openThread, sidecarReady, childEnvironment } from './desktop.js'
import { jobQuery } from './jobs.js'
import { exportDoc } from './export.js'
import { permissionNames } from './plugins.js'

const baseDir = fileURLToPath(new URL('../', import.meta.url))
const pos = z.number().int().positive().max(Number.MAX_SAFE_INTEGER)
const id = (c) => pos.parse(Number(c.req.param('id')))
const mode = z.enum(['auto', 'document', 'codex', 'agy', 'moment', 'plugin'])
const scope = { space: pos, thread: pos.optional() }
const kind = z.enum(['moment', 'profile', 'plan', 'note'])
const at = z.number().int().nonnegative().max(8640000000000)
const text = z.string().trim().min(1).max(12000)
const message = z.object({
  ...scope,
  text: z.string().max(12000).default(''),
  mode: mode.default('auto'),
  image: z.string().max(11200000).optional(),
  at: at.optional(),
  range: z.object({ from: at, to: at }).optional(),
})
const queryNumber = (c, k) => (c.req.query(k) ? pos.parse(Number(c.req.query(k))) : undefined)
const prompt = z.string().trim().min(1).max(800)
const parse = async (c, spec) => {
  let body
  try {
    body = await c.req.json()
  } catch {
    throw new UserError('请求格式有误')
  }
  return spec.parse(body)
}
const binary = (c, bytes, mime, name) => {
  c.header('Content-Type', mime)
  if (name) c.header('Content-Disposition', "attachment; filename*=UTF-8''" + encodeURIComponent(name))
  return c.body(bytes)
}
export function createApp(runtime) {
  const { db, config, jobs, wx, watches, routines, plugins, harness } = runtime
  const app = new Hono()
  const port = config.port
  const hosts = ['127.0.0.1:' + port, 'localhost:' + port]
  const spaceOf = ({ space, thread }) => (thread ? db.thread(db.space(space), thread) : db.space(space))
  const viaFor = (send) => (send ? need(wx.status().owner, '请先连接微信') : 'web')
  app.onError((e, c) => {
    if (e instanceof UserError) return c.json({ error: e.message }, e.status)
    if (e instanceof z.ZodError)
      return c.json({ error: '请检查输入内容 · ' + e.issues[0].path.join('.') }, 400)
    if (e.status === 413) return c.json({ error: '文件过大' }, 413)
    console.error('Axu request failed', c.req.method, c.req.routePath, e.name, e.stack?.split('\n').slice(1,4))
    return c.json({ error: '处理失败，请检查本机服务状态' }, 500)
  })
  app.use('*', async (c, next) => {
    const host = c.req.header('host')
    const origin = c.req.header('origin')
    const site = c.req.header('sec-fetch-site')
    if (
      !hosts.includes(host) ||
      (origin && origin !== 'http://' + host) ||
      (site && !['same-origin', 'none'].includes(site))
    )
      return c.text('仅限本机访问', 403)
    if (
      c.req.path.startsWith('/api/') &&
      !['GET', 'HEAD'].includes(c.req.method) &&
      (c.req.header('x-axu') !== 'local' || !c.req.header('content-type')?.startsWith('application/json'))
    )
      return c.json({ error: '请从阿序打开' }, 403)
    await next()
    c.header('X-Content-Type-Options', 'nosniff')
    c.header('X-Frame-Options', 'DENY')
    c.header('Referrer-Policy', 'no-referrer')
    c.header('Cross-Origin-Resource-Policy', 'same-origin')
    c.header(
      'Content-Security-Policy',
      "default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data: blob:; media-src 'self' blob:; connect-src 'self'; worker-src 'self' blob:; base-uri 'none'; object-src 'none'; frame-ancestors 'none'; form-action 'self'",
    )
    if (c.req.path.startsWith('/api/')) c.header('Cache-Control', 'no-store')
  })
  app.use(
    '/api/*',
    bodyLimit({
      maxSize: 12 * 1024 * 1024,
      onError: (c) => c.json({ error: '文件太大，请选择 8 MB 以内的照片。' }, 413),
    }),
  )

  app.get('/api/health', (c) => c.json({ name: 'axu', ok: true }))
  app.get('/api/changes', (c) =>
    c.json({
      rev: db.get('SELECT total_changes() n').n,
      busy: harness.busy(),
      connection: wx.status().state,
    }),
  )
  app.get('/api/state', (c) => {
    const s = spaceOf({
      space: queryNumber(c, 'space') || db.pref('focus.web') || 1,
      thread: queryNumber(c, 'thread'),
    })
    const threads = db.all(
      "SELECT * FROM threads WHERE title!='' OR (id=? AND space=?) ORDER BY at DESC LIMIT 160",
      s.thread,
      s.id,
    )
    const weixin = wx.status()
    delete weixin.qr
    delete weixin.owner
    const allJobs = db
      .all(jobQuery + 'ORDER BY j.id DESC LIMIT 80')
      .map(({ marker, cursor, via, ...job }) => ({ ...job, via: via === 'web' ? 'web' : 'wx' }))
    const clockFields = 'id,space,thread,clock,enabled,lastDay,result,at,via'
    const clean = (task) => ({ ...task, wx: task.via !== 'web', via: undefined })
    const data = {
      rev: db.get('SELECT total_changes() n').n,
      busy: harness.busy(),
      spaces: db.spaces(),
      space: s,
      threads,
      history: db.history(s, 80),
      weixin,
      jobs: allJobs,
      memories: db.all(
        "SELECT id,space,kind,body,photo,at FROM memories WHERE space=? OR kind='profile' ORDER BY at DESC,id DESC LIMIT 500",
        s.id,
      ),
      docs: db.all(
        'SELECT id,space,title,kind,at,substr(body,1,150) intro FROM docs WHERE space=? ORDER BY id DESC LIMIT 200',
        s.id,
      ),
      music: db.all(
        'SELECT id,space,title,notes,duration,at FROM music WHERE space=? ORDER BY id DESC',
        s.id,
      ),
      watches: db
        .all('SELECT ' + clockFields + ',url,prompt,state,checked FROM watches ORDER BY id DESC')
        .map(clean),
      routines: db.all('SELECT ' + clockFields + ',slug,input FROM routines ORDER BY id DESC').map(clean),
      plugins: plugins.list(),
      permissions: permissionNames,
      system: {
        web: db.pref('tool.web')!==false,
        music: db.pref('tool.music')!==false,
        model: config.model,
        router: config.router,
        hasKey: !!config.key,
        endpoint: new URL(config.base).hostname,
        chrome: !!executable(config.chrome),
        codex: !!executable(config.codex) && !!executable(config.python),
        agy: sidecarReady(config, s.id),
        data: config.home,
        pluginPath: config.plugins,
        cwd: jobs.pathFor(s),
        custom: !!db.pref('project.' + s.id),
        name: db.pref('displayName') || '',
      },
    }
    return c.json(data)
  })
  app.post('/api/tools',async c=>{
    const {key,enabled}=await parse(c,z.object({key:z.enum(['music','web']),enabled:z.boolean()}))
    db.pref('tool.'+key,enabled)
    return c.json({ok:true})
  })
  app.get('/api/search', (c) => {
    const q = z.string().trim().min(1).max(100).parse(c.req.query('q')).toLowerCase()
    const rows = db.all(
      "SELECT 'chat' type,space,thread,id,at,substr(body,1,150) body FROM messages WHERE instr(lower(body),?) UNION ALL SELECT 'memory',space,NULL,id,at,substr(body,1,150) FROM memories WHERE instr(lower(body),?) UNION ALL SELECT 'doc',space,NULL,id,at,title FROM docs WHERE instr(lower(title||body),?) ORDER BY at DESC LIMIT 60",
      q,
      q,
      q,
    )
    return c.json(rows)
  })
  app.get('/api/history', (c) =>
    c.json(
      db.history(
        spaceOf({ space: queryNumber(c, 'space') || 1, thread: queryNumber(c, 'thread') }),
        80,
        queryNumber(c, 'before'),
      ),
    ),
  )
  app.post('/api/spaces', async (c) => {
    const { name, type } = await parse(
      c,
      z.object({ name: text, type: z.enum(['general', 'travel', 'code']).default('general') }),
    )
    const s = db.create(name, type)
    db.pref('focus.web', s.id)
    return c.json(s)
  })
  app.post('/api/focus', async (c) => {
    const { space, thread, fresh } = await parse(c, z.object({ ...scope, fresh: z.boolean().optional() }))
    let s = db.space(space)
    if (fresh && db.history(s, 1).length) s = db.newThread(s)
    else if (thread) s = db.activate(s, thread)
    db.pref('focus.web', s.id)
    return c.json(s)
  })
  app.post('/api/chat', async (c) => {
    const body = await parse(c, message)
    const image = body.image ? Buffer.from(body.image, 'base64') : undefined
    const result = await harness.submit({ ...body, image })
    return c.json(result)
  })
  app.post('/api/stop', async (c) => {
    harness.stop(spaceOf(await parse(c, z.object(scope))))
    return c.json({ ok: true })
  })
  app.post('/api/settings', async (c) => {
    const prefs = await parse(c, z.object({ name: z.string().trim().max(24) }))
    db.pref('displayName', prefs.name)
    return c.json({ ok: true })
  })
  app.post('/api/project', async (c) => {
    const body = await parse(c, z.object({ space: pos, folder: z.string().max(1024) }))
    return c.json({ cwd: jobs.bind(db.space(body.space), body.folder.trim()) })
  })
  app.post('/api/reveal', async (c) => {
    const { target, space } = await parse(
      c,
      z.object({ target: z.enum(['plugins', 'home', 'project']), space: pos }),
    )
    const folder = target === 'project' ? jobs.pathFor(db.space(space)) : config[target]
    need(existsSync(folder), '目录尚未创建。第一次使用时会自动生成。')
    await new Promise((ok, fail) =>
      execFile('/usr/bin/open', [folder], { env: childEnvironment() }, (e) =>
        e ? fail(new UserError('无法打开文件夹')) : ok(),
      ),
    )
    return c.json({ ok: true })
  })
  app.post('/api/jobs/:id', async (c) => {
    const { action } = await parse(c, z.object({ action: z.enum(['cancel', 'approve', 'detach', 'open']) }))
    if (action === 'open') await openThread(jobs.get(id(c)))
    else jobs.action(id(c), action)
    return c.json({ ok: true })
  })
  app.get('/api/memory/:id',c=>c.json(need(db.get('SELECT * FROM memories WHERE id=?',id(c)),'记忆不存在',404)))
  app.post('/api/memories/:id', async (c) => {
    const p = await parse(
      c,
      z.union([z.object({ delete: z.literal(true) }), z.object({ body: text, kind, at })]),
    )
    if (p.delete) db.forget(id(c))
    else db.editMemory(id(c), p)
    return c.json({ ok: true })
  })
  app.get('/api/photos/:id', (c) => {
    const p = need(db.get('SELECT * FROM photos WHERE id=?', id(c)), '找不到照片', 404)
    return binary(c, p.data, p.mime)
  })
  app.post('/api/docs', async (c) => {
    const body = await parse(
      c,
      z.object({ space: pos, title: text, body: z.string().trim().min(1).max(80000) }),
    )
    return c.json({ id: db.doc(db.space(body.space), body.title, body.body) })
  })
  app.get('/api/docs/:id', (c) => c.json(db.readDoc(id(c))))
  app.post('/api/docs/:id', async (c) => {
    const p = await parse(
      c,
      z.union([
        z.object({ delete: z.literal(true) }),
        z.object({ title: text, body: z.string().trim().min(1).max(80000) }),
      ]),
    )
    if (p.delete) db.run('DELETE FROM docs WHERE id=?', id(c))
    else db.run('UPDATE docs SET title=?,body=? WHERE id=?', p.title.slice(0, 80), p.body, id(c))
    return c.json({ ok: true })
  })
  app.get('/api/docs/:id/export', (c) => {
    const doc = db.readDoc(id(c))
    if (c.req.query('format') === 'md')
      return binary(c, Buffer.from(doc.body), 'text/markdown; charset=utf-8', doc.title + '.md')
    return binary(c, exportDoc(db, doc), 'application/zip', doc.title + '.zip')
  })
  app.post('/api/music', async (c) => {
    need(db.pref('tool.music')!==false,'请先在插件页启用音频转谱')
    const m = await parse(
      c,
      z.object({
        space: pos,
        title: text,
        notes: pos,
        duration: z.number().positive().max(630),
        midi: z.string().max(1600000),
      }),
    )
    const bytes = Buffer.from(m.midi, 'base64')
    need(bytes.subarray(0, 4).toString() === 'MThd', 'MIDI 格式错误')
    return c.json({
      id: db.run(
        'INSERT INTO music(space,title,midi,notes,duration,at) VALUES(?,?,?,?,?,?)',
        db.space(m.space).id,
        m.title.slice(0, 100),
        bytes,
        m.notes,
        m.duration,
        Date.now(),
      ).lastInsertRowid,
    })
  })
  app.get('/api/music/:id', (c) => {
    const row = need(db.get('SELECT title,midi FROM music WHERE id=?', id(c)), '未找到 MIDI', 404)
    return binary(c, row.midi, 'audio/midi', row.title + '.mid')
  })
  app.post('/api/music/:id', async (c) => {
    await parse(c, z.object({ delete: z.literal(true) }))
    db.run('DELETE FROM music WHERE id=?', id(c))
    return c.json({ ok: true })
  })
  app.post('/api/subscriptions', async (c) => {
    const common = { ...scope, clock: z.string(), wx: z.boolean().optional() }
    const data = await parse(
      c,
      z.discriminatedUnion('type', [
        z.object({ ...common, type: z.literal('watch'), url: text, prompt }),
        z.object({ ...common, type: z.literal('plugin'), slug: text, text: z.string().max(1200) }),
      ]),
    )
    const service = data.type === 'watch' ? watches : routines
    const id = service.add(spaceOf(data), { ...data, via: viaFor(data.wx) })
    return c.json({ id })
  })
  app.post('/api/subscriptions/:id', async (c) => {
    const { type, action } = await parse(
      c,
      z.object({ type: z.enum(['watch', 'plugin']), action: z.enum(['run', 'pause', 'resume', 'delete']) }),
    )
    const service = type === 'watch' ? watches : routines
    if (action === 'run') return c.json({ result: await service.execute(id(c), { manual: true }) })
    if (action === 'delete') service.remove(id(c))
    else service.toggle(id(c), action === 'resume')
    return c.json({ ok: true })
  })
  app.get('/api/plugins/:hash', (c) => {
    const { manifest, code, hash } = plugins.byHash(c.req.param('hash'))
    return c.json({ manifest, code, hash })
  })
  app.post('/api/plugins', async (c) => {
    const p = await parse(
      c,
      z.object({
        action: z.enum(['enable', 'disable', 'rollback', 'preview', 'test']),
        slug: text,
        hash: z.string().optional(),
        input: z.string().max(6000).optional(),
      }),
    )
    if (p.action === 'preview') return c.json(await plugins.preview(p.hash, p.input || ''))
    if (p.action === 'test') return c.json({ count: await plugins.test(plugins.byHash(p.hash)) })
    if (p.action === 'enable') await plugins.enable(p.hash)
    if (p.action === 'disable') plugins.disable(p.slug)
    if (p.action === 'rollback') plugins.rollback(p.slug)
    return c.json({ ok: true })
  })
  app.post('/api/weixin', async (c) => {
    const p = await parse(
      c,
      z.object({
        op: z.enum(['pair', 'verify', 'status', 'disconnect', 'retry']),
        code: z.string().optional(),
      }),
    )
    if (p.op === 'pair') await wx.pair()
    if (p.op === 'verify') wx.verify(p.code)
    if (p.op === 'disconnect') wx.disconnect()
    if (p.op === 'retry') await wx.flush()
    const { owner, ...status } = wx.status()
    return c.json(status)
  })
  app.get('/model/:file', (c) => {
    need(db.pref('tool.music')!==false,'音频转谱已关闭')
    const file = z.enum(['model.json', 'group1-shard1of1.bin']).parse(c.req.param('file'))
    return binary(
      c,
      readFileSync(join(baseDir, 'node_modules', '@spotify', 'basic-pitch', 'model', file)),
      file.endsWith('json') ? 'application/json' : 'application/octet-stream',
    )
  })
  app.all('/api/*', (c) => c.json({ error: '没有这个接口' }, 404))
  app.use('/*', serveStatic({ root: './dist' }))
  return app
}
