// IPC surface. Only the native parent can write to this child's stdin.
// Model responses, plugins, and Weixin messages never enter this dispatcher.
import { checkReferences, createMac } from './mac.js'
import { z } from 'zod'
import { existsSync, mkdirSync } from 'node:fs'
import { agentIDs, agentList, inspectAgent, agentChat } from './chat-agents.js'
import { listModels, testModel } from './model.js'
import { mediaSettings } from './media.js'
import { clearModels, publicModels, saveModels, validModel } from './model-settings.js'
import { need, UserError } from './errors.js'
import { executable, openThread, sidecarReady } from './desktop.js'
import { sidecarProjects, configureSidecar } from './desktop-settings.js'
import { jobQuery } from './jobs.js'
import { exportDoc, documentMarkdown } from './export.js'
import { permissionNames } from './plugins.js'
import { contextLevel } from './context.js'

const executor = z.enum(['codex', 'agy'])
const connection = z.object({
  localOnly: z.boolean().optional(),
  base: z.string().max(2048),
  model: z.string().max(256),
  key: z.string().max(4096).optional(),
})
const pos = z.number().int().positive().max(Number.MAX_SAFE_INTEGER)
const text = z.string().trim().min(1).max(12000)
const scope = { space: pos, thread: pos.optional() }
const at = z.number().int().nonnegative().max(8640000000000)
const kind = z.enum(['moment', 'profile', 'plan', 'note'])
const memoryFields = (extra = '') =>
  "SELECT m.*,l.category,l.category AS learnedKind,CASE WHEN l.memory IS NOT NULL THEN json_extract(msg.meta,'$.via') END AS origin " +
  extra +
  ' FROM memories m LEFT JOIN learned l ON l.memory=m.id LEFT JOIN messages msg ON msg.id=m.source '
const bool = z.boolean()
const title = text.max(80)
const image = z.string().max(11200000).optional()
const document = { title, body: z.string().trim().min(1).max(80000) }
const yes = { ok: true }
const watch = { ...scope, clock: z.string(), wx: bool.optional() }
const change = { id: pos, delete: z.literal(true) }
const file = (data, name) => ({ name, base64: Buffer.from(data).toString('base64') })
const safeWX = (wx, withQR = false) => {
  const { owner, qr, ...status } = wx.status()
  return { ...status, ...(withQR && qr ? { qr: qr.split(',').at(-1) } : {}) }
}
export function createController({ db, config, jobs, wx, watches, routines, goals, plugins, harness }) {
  const spaceOf = ({ space, thread }) => (thread ? db.thread(db.space(space), thread) : db.space(space))
  const project = (s) => jobs.pathFor(s)
  const viaFor = (send) => (send ? need(wx.status().owner, '请先连接微信') : 'mac')
  const clockFields = 'id,space,thread,clock,enabled,lastDay,result,at,via'
  const clean = ({ via, ...task }) => ({ ...task, wx: via?.startsWith('wx:') || false })
  const preferences = () => ({
    name: db.pref('displayName') || '',
    media: mediaSettings(db, config),
    web: db.pref('tool.web') !== false,
    mac: db.pref('tool.mac') !== false,
    terminal: db.pref('tool.terminal') !== false,
    ...publicModels(config),
    needsSetup: config.backend === 'offline' && !db.pref('setupSeen'),
    data: config.home,
    pluginPath: config.plugins,
    chrome: !!executable(config.chrome),
    codex: !!executable(config.codex) && !!executable(config.python),
  })
  function state({ space, thread, limit = 60 }) {
    const s = spaceOf({ space: space || db.pref('focus.mac') || 1, thread })
    const jobsList = db
      .all(jobQuery + 'ORDER BY j.id DESC LIMIT 100')
      .map(({ marker, cursor, via, ...job }) => ({ ...job, wx: via?.startsWith('wx:') || false }))
    const history = db.history(s, limit + 1)
    const manifest = plugins.list({ includeFiles: true }).map((p) => ({
      ...p,
      permissionLabels: p.manifest?.converter
        ? ['读取所选文件', '创建作品']
        : p.manifest?.permissions.map((key) => permissionNames[key]) || [],
    }))
    return {
      space: s,
      level: contextLevel(db, s),
      learning: db.learning(s),
      spaces: db.spaces(),
      busy: harness.busy(),
      history: history.slice(-limit),
      more: history.length > limit,
      threads: db.all(
        "SELECT * FROM threads WHERE title!='' OR (id=? AND space=?) ORDER BY at DESC LIMIT 200",
        s.thread,
        s.id,
      ),
      weixin: safeWX(wx),
      jobs: jobsList,
      plugins: manifest,
      memories: db.all(
        memoryFields() + "WHERE m.space=? OR m.kind='profile' ORDER BY m.at DESC,m.id DESC LIMIT 500",
        s.id,
      ),
      docs: db.all(
        'SELECT id,space,title,kind,at,substr(body,1,150) intro FROM docs WHERE space=? ORDER BY id DESC LIMIT 200',
        s.id,
      ),
      artifacts: db.all(
        'SELECT id,space,title,suffix,label,summary,at FROM artifacts WHERE space=? ORDER BY id DESC',
        s.id,
      ),
      watches: db
        .all('SELECT ' + clockFields + ',url,prompt,state,checked FROM watches ORDER BY id DESC')
        .map(clean),
      goals: db
        .all(
          'SELECT id,space,thread,clock,cadence,due,retry,prompt,enabled,result,state,progress,checked,via FROM goals WHERE space=? ORDER BY id DESC',
          s.id,
        )
        .map(clean),
      routines: db.all('SELECT ' + clockFields + ',slug,input FROM routines ORDER BY id DESC').map(clean),
      system: {
        ...preferences(),
        codeAgent: db.pref('codeAgent.' + s.id) || 'codex',
        browserAgent: db.pref('browserAgent.' + s.id) || 'codex',
        agy: !db.pref('sidecarDisconnected.' + s.id) && sidecarReady(config, s.id),
        cwd: project(s),
        custom: !!db.pref('project.' + s.id),
      },
    }
  }
  const methods = {
    state: [
      z.object({ space: pos.optional(), thread: pos.optional(), limit: pos.max(2000).optional() }),
      state,
    ],
    context: [
      z.object({ ...scope, level: z.enum(['space', 'thread', 'single']) }),
      (p) => {
        contextLevel(db, spaceOf(p), p.level)
        return yes
      },
    ],
    learning: [
      z.object({ space: pos, enabled: bool }),
      (p) => {
        db.learning(spaceOf(p), p.enabled)
        return yes
      },
    ],
    rememberMessage: [
      z.object({ ...scope, id: pos, kind: z.enum(['note', 'profile']) }),
      (p) => ({ id: db.pin(spaceOf(p), p.id, p.kind) }),
    ],
    search: [
      z.object({ q: text.max(100) }),
      ({ q }) => {
        const k = q.toLowerCase()
        return {
          rows: db.all(
            "SELECT 'chat' type,space,thread,id,at,substr(body,1,150) body FROM messages WHERE instr(lower(body),?) UNION ALL SELECT 'memory',space,NULL,id,at,substr(body,1,150) FROM memories WHERE instr(lower(body),?) UNION ALL SELECT 'doc',space,NULL,id,at,title FROM docs WHERE instr(lower(title||body),?) ORDER BY at DESC LIMIT 80",
            k,
            k,
            k,
          ),
        }
      },
    ],
    history: [z.object({ ...scope, before: pos }), (p) => ({ rows: db.history(spaceOf(p), 80, p.before) })],
    createSpace: [
      z.object({ name: text.max(32), type: z.enum(['general', 'travel', 'code']) }),
      (p) => {
        const s = db.create(p.name, p.type)
        db.pref('focus.mac', s.id)
        return s
      },
    ],
    focus: [
      z.object({ ...scope, fresh: bool.optional() }),
      ({ space, thread, fresh }) => {
        let s = db.space(space)
        if (fresh && db.history(s, 1).length) s = db.newThread(s)
        else if (thread) s = db.activate(s, thread)
        db.pref('focus.mac', s.id)
        return s
      },
    ],
    chat: [
      z.object({
        ...scope,
        text: z.string().max(12000).default(''),
        image,
        attachment: z.object({ name: text.max(255), base64: z.string().min(1).max(11200000) }).optional(),
        at: at.optional(),
        mode: z
          .enum(['auto', 'moment', 'document', 'codex', 'agy', 'plugin', 'browser', 'recap'])
          .default('auto'),
        recordKind: kind.optional(),
        updatePlugin: z.string().max(48).optional(),
        polish: bool.optional(),
        range: z.object({ from: at, to: at }).optional(),
      }),
      (p) =>
        harness.submit({
          ...p,
          image: p.image ? Buffer.from(p.image, 'base64') : undefined,
          attachment: p.attachment
            ? { name: p.attachment.name, bytes: Buffer.from(p.attachment.base64, 'base64') }
            : undefined,
        }),
    ],
    stop: [
      z.object(scope),
      (p) => {
        harness.stop(spaceOf(p))
        return yes
      },
    ],
    settings: [
      z.object({ name: z.string().trim().max(24) }),
      (p) => {
        db.pref('displayName', p.name)
        return yes
      },
    ],
    sidecarProjects: [z.object({ space: pos }), ({ space }) => sidecarProjects(config, db.space(space))],
    configureSidecar: [
      z.object({
        space: pos,
        projectId: z.string().trim().max(200).optional(),
        source: z.string().max(255).optional(),
        disconnect: z.boolean().optional(),
      }),
      ({ space, ...draft }) => {
        const reply = configureSidecar(config, db.space(space), draft)
        db.pref('sidecarDisconnected.' + space, draft.disconnect || null)
        return reply
      },
    ],
    executors: [
      z.object({ space: pos, development: executor, browser: executor }),
      ({ space, development, browser }) => {
        db.space(space)
        db.atomic(() => {
          db.pref('codeAgent.' + space, development)
          db.pref('browserAgent.' + space, browser)
        })
        return yes
      },
    ],
    agentList: [z.object({}), () => ({ agents: agentList(config) })],
    testAgent: [
      z.object({ agent: z.enum(agentIDs), model: z.string().max(256).default('') }),
      async ({ agent, model }) => {
        await agentChat({ ...config, backend: agent, agentModel: model }, '仅作连接测试。', '请只回复 OK', {
          signal: AbortSignal.timeout(45000),
        })
        return yes
      },
    ],
    inspectAgent: [z.object({ agent: z.enum(agentIDs) }), ({ agent }) => inspectAgent(config, agent)],
    skipSetup: [
      z.object({}),
      () => {
        db.pref('setupSeen', true)
        return yes
      },
    ],
    listModels: [connection, (draft) => listModels(config, draft)],
    testModel: [
      z.object({ target: z.enum(['chat', 'intent']), connection }),
      (draft) => testModel(config, draft),
    ],
    clearModels: [
      z.object({}),
      () => {
        clearModels(config)
        db.pref('setupSeen', true)
        return yes
      },
    ],
    saveModels: [
      z.object({
        backend: z.enum([...agentIDs, 'api', 'local', 'offline']).default('api'),
        agentModel: z.string().max(256).optional(),
        chat: connection.optional(),
        intent: connection.nullable(),
      }),
      (draft) => {
        saveModels(config, draft)
        db.pref('setupSeen', true)
        return yes
      },
    ],
    revealResult: [
      z.object({ ...scope, id: pos, index: z.number().int().min(0).max(39) }),
      async (p) => {
        const s = spaceOf(p)
        const row = db.get(
          "SELECT meta FROM messages WHERE id=? AND role='assistant' AND space=? AND thread=?",
          p.id,
          s.id,
          s.thread,
        )
        const meta = JSON.parse(need(row, '这个文件已经不在列表里。').meta)
        checkReferences(meta, jobs, s)
        const path = need(meta.files?.[p.index]?.path, '这个文件已经不在列表里。')
        await createMac({ db, config, jobs, s }).reveal(path)
        return yes
      },
    ],
    mediaSettings: [
      z.object({ mode: z.enum(['ask', 'always', 'device']), visionModel: z.string().max(256).default('') }),
      (p) => {
        need(!p.visionModel || validModel(p.visionModel), '请填写有效的视觉模型名称。')
        return mediaSettings(db, config, p)
      },
    ],
    tool: [
      z.object({ key: z.enum(['web', 'mac', 'terminal']), enabled: bool }),
      (p) => {
        db.pref('tool.' + p.key, p.enabled)
        return yes
      },
    ],
    project: [
      z.object({ space: pos, folder: z.string().max(1024) }),
      (p) => ({ cwd: jobs.bind(db.space(p.space), p.folder.trim()) }),
    ],
    projectPath: [
      z.object({ space: pos }),
      (p) => {
        const path = project(db.space(p.space))
        if (!db.pref('project.' + p.space)) mkdirSync(path, { recursive: true, mode: 0o700 })
        need(existsSync(path), '项目目录不存在')
        return { path }
      },
    ],
    job: [
      z.object({ id: pos, action: z.enum(['approve', 'cancel', 'detach', 'open']) }),
      async (p) => {
        if (p.action === 'open') await openThread(jobs.get(p.id))
        else jobs.action(p.id, p.action)
        return yes
      },
    ],
    readMemory: [
      z.object({ id: pos }),
      ({ id }) => {
        const item = need(
          db.get(
            memoryFields(', CASE WHEN l.memory IS NOT NULL THEN msg.body END AS sourceText') +
              ' WHERE m.id=?',
            id,
          ),
          '记忆不存在',
        )
        if (item.photo) item.mediaText = db.mediaText(id)
        if (item.category === 'inference')
          item.evidence = db.all(
            'SELECT m.id,m.at,m.body FROM observations o JOIN memories m ON o.moment=m.id WHERE o.inference=? ORDER BY m.at DESC LIMIT 8',
            id,
          )
        return item
      },
    ],
    memory: [
      z.union([
        z.object(change),
        z.object({
          id: pos,
          body: text,
          kind: kind.or(z.literal('learned')),
          at,
          clearMedia: bool.optional(),
        }),
      ]),
      (p) => {
        if (p.delete) db.forget(p.id)
        else db.editMemory(p.id, p)
        return yes
      },
    ],
    photo: [
      z.object({ id: pos }),
      (p) => {
        const row = need(db.get('SELECT data,mime FROM photos WHERE id=?', p.id), '找不到照片')
        return file(row.data, '照片.' + row.mime.split('/')[1])
      },
    ],
    doc: [
      z.union([z.object(change), z.object({ id: pos, ...document }), z.object({ space: pos, ...document })]),
      (p) => {
        if (p.delete) db.run('DELETE FROM docs WHERE id=?', p.id)
        else if (p.id) db.run('UPDATE docs SET title=?,body=? WHERE id=?', p.title, p.body, p.id)
        else return { id: db.doc(db.space(p.space), p.title, p.body) }
        return yes
      },
    ],
    readDoc: [z.object({ id: pos }), (p) => db.readDoc(p.id)],
    exportDoc: [
      z.object({ id: pos, zip: bool }),
      (p) => {
        const doc = db.readDoc(p.id)
        if (!p.zip) return file(documentMarkdown(doc), doc.title + '.md')
        const bytes = db.get(
          'SELECT sum(length(p.data)) n FROM memories m JOIN photos p ON m.photo=p.id WHERE m.id IN (SELECT value FROM json_each(?))',
          JSON.stringify(doc.refs),
        ).n
        need(bytes < 96 * 1024 * 1024, '照片合计超过 96 MB，请分段生成回忆册或导出 Markdown')
        return file(exportDoc(db, doc), doc.title + '.zip')
      },
    ],
    convertFile: [
      z.object({ slug: text, hash: text, space: pos, path: text.max(4096) }),
      (p) => plugins.convert({ ...p, space: spaceOf(p).id }),
    ],
    cancelConversion: [
      z.object({ slug: text }),
      ({ slug }) => {
        plugins.cancelConversion(slug)
        return yes
      },
    ],
    removeArtifact: [
      z.object({ id: pos }),
      ({ id }) => {
        db.run('DELETE FROM artifacts WHERE id=?', id)
        return yes
      },
    ],
    exportArtifact: [
      z.object({ id: pos }),
      ({ id }) => {
        const row = need(
          db.get('SELECT title,bytes,suffix FROM artifacts WHERE id=?', id),
          '没有找到这件作品。',
        )
        return file(row.bytes, row.title + '.' + row.suffix)
      },
    ],
    subscribe: [
      z.discriminatedUnion('type', [
        z.object({
          ...watch,
          type: z.literal('goal'),
          prompt: text.max(4000),
          cadence: text.max(16),
          due: pos.optional(),
        }),
        z.object({ ...watch, type: z.literal('watch'), url: text, prompt: text.max(800) }),
        z.object({ ...watch, type: z.literal('plugin'), slug: text, text: z.string().max(1200) }),
      ]),
      (p) => {
        const handle = p.type === 'goal' ? goals : p.type === 'watch' ? watches : routines
        return { id: handle.add(spaceOf(p), { ...p, via: viaFor(p.wx) }) }
      },
    ],
    goalHistory: [z.object({ id: pos }), ({ id }) => goals.history(id)],
    updateGoal: [
      z.object({ id: pos, clock: text, cadence: text.max(16), prompt: text.max(4000), due: pos.optional() }),
      (p) => {
        goals.change(p.id, p)
        return yes
      },
    ],
    subscription: [
      z.object({
        id: pos,
        type: z.enum(['watch', 'plugin', 'goal']),
        action: z.enum(['run', 'pause', 'resume', 'delete']),
      }),
      async (p) => {
        const handle = p.type === 'goal' ? goals : p.type === 'watch' ? watches : routines
        if (p.action === 'run') return { result: await handle.execute(p.id, { manual: true }) }
        if (p.action === 'delete') handle.remove(p.id)
        else handle.toggle(p.id, p.action === 'resume')
        return yes
      },
    ],
    importPlugin: [z.object({ path: text.max(4096) }), ({ path }) => plugins.importPackage(path)],
    exportPlugin: [
      z.object({ hash: text }),
      ({ hash }) => {
        const result = plugins.exportPackage(hash)
        return file(result.bytes, result.name)
      },
    ],
    pluginSource: [
      z.object({ hash: text }),
      (p) => {
        const { manifest, code, hash } = plugins.byHash(p.hash)
        return { manifest, code, hash }
      },
    ],
    plugin: [
      z.object({
        action: z.enum(['enable', 'disable', 'uninstall', 'rollback', 'preview', 'test']),
        slug: text,
        hash: text.optional(),
        input: z.string().max(6000).optional(),
      }),
      async (p) => {
        if (['enable', 'preview', 'test'].includes(p.action))
          need(plugins.byHash(p.hash).slug === p.slug, '请重新选择插件')
        if (p.action === 'preview') return plugins.preview(p.hash, p.input || '')
        if (p.action === 'test') return { count: await plugins.test(plugins.byHash(p.hash)) }
        if (p.action === 'enable') await plugins.enable(p.hash)
        if (p.action === 'disable') plugins.disable(p.slug)
        if (p.action === 'uninstall') plugins.uninstall(p.slug, p.hash)
        if (p.action === 'rollback') plugins.rollback(p.slug)
        return yes
      },
    ],
    weixin: [
      z.object({
        op: z.enum(['pair', 'verify', 'status', 'disconnect', 'retry', 'test']),
        code: z.string().optional(),
      }),
      async (p) => {
        if (p.op === 'pair') await wx.pair()
        if (p.op === 'verify') wx.verify(p.code)
        if (p.op === 'disconnect') wx.disconnect()
        if (p.op === 'retry') await wx.flush()
        if (p.op === 'test') await wx.testConnection()
        return safeWX(wx, true)
      },
    ],
  }
  return async (method, params = {}) => {
    need(Object.hasOwn(methods, method), '未知操作')
    const [schema, handler] = methods[method]
    const input = schema.safeParse(params)
    if (!input.success) throw new UserError('请检查输入内容 · ' + input.error.issues[0].path.join('.'))
    return handler(input.data)
  }
}
