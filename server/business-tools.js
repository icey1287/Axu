import { z } from 'zod'
import { need } from './errors.js'
import { scheduleFields, manageSchedule, scheduledItems } from './automation.js'
import { contextLevel, levels, kindName, recap, stamp } from './context.js'
import { route, topicsIn, spacesIn } from './channels.js'
import { taskProgress, local } from './followups.js'
import { details, resolvePlugin, proposePlugin, proposeUninstall, review, usage } from './plugin-actions.js'
import { redact } from './mac.js'

const name = z.string().trim().min(1).max(120)
const value = z.string().trim().min(1).max(4000)
const memoryKind = z.enum(['note', 'plan', 'moment', 'profile'])
const evidenceFor = (ctx) => {
  const { db, s, via, before, level, text } = ctx
  const lines = db.history(s, 6, before).reverse()
  const relevant = [text]
  for (const m of lines) {
    if (
      m.meta.level !== level ||
      m.meta.background ||
      m.meta.retired ||
      m.meta.local ||
      m.meta.error ||
      Date.now() - m.at > 30 * 60000
    )
      break
    if (m.role === 'user') {
      if (m.meta.channel !== via) break
      relevant.push(m.body)
    }
  }
  return relevant.join('\n')
}
const receipt = (text, meta = {}) => ({ text, meta, verified: true })

// Keep references in Axu. Re-resolve against the current workspace and the
// caller's scope instead of treating the last assistant text as authority.
export function lastReference(ctx, previous) {
  if (!previous) return ''
  const refs = []
  if (previous.schedule) {
    const item = scheduledItems(ctx).find(
      (x) => x.id === previous.schedule.id && x.service === previous.schedule.service,
    )
    if (item) refs.push('定时任务 ' + (item.label || item.clock) + ' ' + item.title.slice(0, 240))
  }
  if (ctx.level === 'space') {
    if (previous.plugin) {
      const item = ctx.plugins?.active(previous.plugin)
      if (item?.enabled) refs.push('插件 ' + item.manifest.name)
    }
    if (previous.doc) {
      const item = ctx.db.get('SELECT title FROM docs WHERE id=? AND space=?', previous.doc, ctx.s.id)
      if (item) refs.push('作品 ' + item.title)
    }
    if (previous.memory) {
      const item = ctx.db.get(
        'SELECT kind,body FROM memories WHERE id=? AND space=?',
        previous.memory,
        ctx.s.id,
      )
      if (item && (item.kind !== 'learned' || ctx.db.learning(ctx.s)))
        refs.push('记忆 ' + item.body.slice(0, 180))
    }
  }
  return refs.join('\n')
}

function memoryAction(ctx, args, { stage, previous, evidence }) {
  const { db, s } = ctx
  const { action, target, body, kind = 'note' } = args
  if (action === 'list') {
    const rows = db.all(
      "SELECT kind,body,at FROM memories WHERE space=? AND (? OR kind!='learned') ORDER BY at DESC LIMIT 25",
      s.id,
      Number(db.learning(s)),
    )
    return {
      text:
        rows.map((r) => kindName[r.kind] + ' · ' + stamp(r.at) + ' ' + r.body.slice(0, 360)).join('\n') ||
        '当前工作区暂无记忆。',
    }
  }
  if (action === 'pause' || action === 'resume') {
    const state = action === 'resume'
    db.learning(s, state)
    need(db.learning(s) === state, '主动记忆状态没有改变。')
    return receipt('已' + (state ? '恢复' : '暂停') + '「' + s.name + '」的主动记忆。')
  }
  if (action !== 'forget')
    need(body && evidence.includes(body) && redact(body) === body, '请直接告诉我要记下的原话。')
  if (action === 'add') {
    const save = () => {
      const record = db.get('SELECT id FROM memories WHERE space=? AND kind=? AND body=?', s.id, kind, body)
      const id = record?.id ?? db.remember(s, body, kind)
      if (!record && kind === 'moment') db.infer(s, id)
      need(
        db.get('SELECT id FROM memories WHERE id=? AND body=? AND space=?', id, body, s.id),
        '记忆没有保存。',
      )
      return receipt((record ? '已有' : '已记下') + kindName[kind] + '「' + body + '」。', {
        memory: id,
        kind,
      })
    }
    if (kind === 'profile')
      return stage({
        kind: 'profile',
        prompt: '要把「' + body + '」设为所有工作区都能参考的个人偏好吗？',
        apply() {
          const { text, meta } = save()
          return local(text, meta)
        },
      })
    return save()
  }
  const matches = target
    ? db.all(
        'SELECT * FROM memories WHERE space=? AND instr(body,?)>0 ORDER BY at DESC LIMIT 6',
        s.id,
        target,
      )
    : previous?.memory
      ? db.all('SELECT * FROM memories WHERE space=? AND id=?', s.id, previous.memory)
      : []
  need(
    matches.length === 1,
    matches.length ? '有多条相关记录，请再说几个区分它们的字。' : '请告诉我要修改或忘掉哪一条记忆。',
  )
  const current = matches[0]
  const erase = action === 'forget'
  const title = kindName[current.kind] + '「' + current.body + '」'
  return stage({
    kind: erase ? 'forget' : 'revise',
    prompt: erase
      ? '要删除' + title + (current.photo ? '和照片' : '') + '吗？'
      : '要把' + title + '改成「' + body + '」吗？',
    apply() {
      const row = db.get('SELECT * FROM memories WHERE id=? AND space=?', current.id, s.id)
      need(
        row && row.at === current.at && row.body === current.body && row.kind === current.kind,
        '这条记忆已变化，请重新确认。',
      )
      if (erase) {
        db.forget(row.id)
        return local('已删除这条记忆。')
      }
      db.editMemory(row.id, { body })
      need(db.get('SELECT id FROM memories WHERE id=? AND body=?', row.id, body), '没有修改成功。')
      return local('已改成「' + body + '」。', { memory: row.id, kind: row.kind })
    },
  })
}

async function pluginControl(ctx, args, { stage, previous }) {
  const { plugins, s, text, signal } = ctx
  const { action, input = '' } = args
  if (action === 'list') {
    const items = plugins
      .list({ includeFiles: true })
      .filter((p) => p.manifest)
      .map((p) => ({
        name: p.manifest.name,
        enabled: !!p.enabled,
        description: p.manifest.description,
        example: usage(p.manifest),
        update: !!p.active && !!p.hash && p.active !== p.hash,
      }))
    return {
      text: items.length
        ? items
            .map(
              (i) =>
                i.name + (i.enabled ? '（已启用）' : '（未启用）') + ' ' + i.description + ' · ' + i.example,
            )
            .join('\n')
        : '没有可用的插件。',
    }
  }
  if (action === 'create' || action === 'update') {
    const key = action === 'update' ? need(args.name || previous?.plugin, '要更新哪个插件？') : undefined
    return stage(proposePlugin(ctx, { key, prompt: text }))
  }
  const plugin = resolvePlugin(plugins, need(args.name || previous?.plugin, '想用哪个插件？可以先列出插件。'))
  const { slug, manifest: m, hash } = plugin
  need(m, '插件尚未准备好。')
  if (action === 'inspect') return { text: details(plugins, plugin).body }
  if (action === 'uninstall') return stage(proposeUninstall(plugin))
  if (action === 'disable') {
    plugins.disable(slug)
    need(!plugins.active(slug)?.enabled, '插件仍然处于启用状态。')
    return receipt('已停用「' + m.name + '」。', { plugin: slug })
  }
  if (action === 'rollback') {
    const current = plugins.active(slug)
    need(current?.previous, '没有可回退的版本。')
    return stage({
      kind: 'rollback',
      prompt: '要将「' + m.name + '」恢复到上一版吗？',
      apply() {
        const live = plugins.active(slug)
        need(live?.hash === current.hash && live.previous === current.previous, '版本已变化，请重新确认。')
        plugins.rollback(slug)
        return local('「' + m.name + '」已恢复到上一版。', { plugin: slug })
      },
    })
  }
  const active = plugin.enabled && plugin.active === hash
  if (action === 'enable') {
    if (active) return receipt('「' + m.name + '」已经启用。', { plugin: slug })
    need(hash, '请先在 Mac 上检查这个插件。')
    return stage(details(plugins, plugin))
  }
  if (action === 'trial') {
    need(hash, '请先在 Mac 上检查这个插件。')
    const output = m.converter
      ? '完成了 ' + (await plugins.test(plugins.byHash(hash))) + ' 项检查。'
      : (await plugins.preview(hash, input || m.example)).body
    signal.throwIfAborted()
    if (!active)
      return stage(
        local(
          '试跑结果，没有写入真实数据。\n' + output + '\n权限包括 ' + plugins.describe(m) + '。要启用吗？',
          { plugin: slug },
          review(plugin),
        ),
      )
    return receipt('试跑结果，没有写入真实数据。\n' + output, { plugin: slug })
  }
  const installed = plugins.active(slug)
  need(installed?.enabled, '这个插件还没有启用。请先查看权限并启用。')
  need(!installed.manifest.converter, '请在 Mac 的插件页选择要交给它的文件。')
  if (installed.manifest.permissions?.some((p) => ['web', 'model'].includes(p))) {
    return stage({
      kind: 'send',
      prompt:
        '要用「' +
        installed.manifest.name +
        '」处理这段内容吗？\n' +
        plugins.describe(installed.manifest) +
        '\n' +
        input,
      async apply({ signal }) {
        need(plugins.active(slug)?.hash === installed.hash, '插件已更新，请重新确认。')
        return plugins.invoke(slug, s, input, signal)
      },
    })
  }
  const result = await plugins.invoke(slug, s, input, signal)
  return receipt(result.body, result.meta)
}

async function documentAction(ctx, { action, title, from, to }, previous) {
  const { db, s } = ctx
  if (action === 'list') {
    const entries = db.all('SELECT title,at FROM docs WHERE space=? ORDER BY at DESC LIMIT 30', s.id)
    return { text: entries.map((d) => stamp(d.at) + ' ' + d.title).join('\n') || '这里还没有作品。' }
  }
  if (action === 'read') {
    const items = title
      ? db.all('SELECT id FROM docs WHERE space=? AND instr(title,?)>0 LIMIT 2', s.id, title)
      : previous?.doc
        ? db.all('SELECT id FROM docs WHERE space=? AND id=?', s.id, previous.doc)
        : []
    need(items.length === 1, items.length ? '有多个同名作品，想读哪一份？' : '想读哪一份作品？请提供标题。')
    const d = db.readDoc(items[0].id)
    return { text: d.title + '\n' + d.body.slice(0, 11000), meta: { doc: d.id } }
  }
  const range = {}
  if (from) range.from = +new Date(from + 'T00:00:00')
  if (to) range.to = +new Date(to + 'T23:59:59.999')
  need(Object.values(range).every(Number.isFinite) && !(range.from > range.to), '请检查回忆册的起止日期。')
  const result = await recap({ ...ctx, range })
  need(result.meta.doc, result.body)
  need(db.readDoc(result.meta.doc)?.space === s.id, '未找到回忆册。')
  return receipt(result.body, { doc: result.meta.doc })
}
const date = z
  .string()
  .regex(/^\d{4}-\d\d-\d\d$/)
  .optional()

// Define the product's typed operations once. No operation can call submit(),
// approve a Desktop job, choose a recipient channel or dispatch a raw IPC method.
export function registerBusinessTools(ctx, { add, stage, report, previous }) {
  const { db, s, level, via, text, plugins, jobs, goals } = ctx
  const state = { stage, previous, evidence: evidenceFor(ctx) }
  if (goals)
    add(
      'schedule',
      '管理定时任务',
      '创建、列出、修改、暂停、恢复或取消自动化。理解委托，不限语序。创建用 action=create、subject、prompt、when、clock 和 cadence；提示词要独立可执行。缺时间或目标先问用户，不猜时间。跟进/提醒由系统在原入口回执，无需 sendMessage。只在真实委托时调用，咨询、条件假设、作息不创建。',
      scheduleFields,
      (args) => {
        const result = manageSchedule(ctx, args, { ...state, previous: previous?.schedule })
        const item = result.ref || (result.refs?.length === 1 ? result.refs[0] : undefined)
        if (item) result.meta = { schedule: item, ...(item.service === 'goal' ? { goal: item.id } : {}) }
        return report(result)
      },
    )
  if (jobs)
    add(
      'desktopTasks',
      '查询桌面进度',
      '查看本话题的桌面开发和浏览器任务状态与结果。不能批准任务。',
      {},
      () => ({ text: taskProgress(db, s) }),
    )
  add(
    'context',
    '管理上下文',
    '查询或切换此话题下一轮起的范围。space 工作区，thread 仅本对话，single 仅本条。',
    { mode: z.enum(['status', 'space', 'thread', 'single']) },
    ({ mode }) => {
      if (mode === 'status') return { text: levels[contextLevel(db, s)] }
      const change = () => local('下一条起使用「' + levels[contextLevel(db, s, mode)] + '」。')
      if (mode === 'space' && level === 'thread')
        return stage({ kind: 'context', prompt: '要让后续对话重新参考工作区记忆吗？', apply: change })
      return stage(change(), true)
    },
  )
  if (level !== 'space') return
  add(
    'memory',
    '管理记忆',
    '显式记下原话、列出、修正、忘记或暂停/恢复主动记忆。目标用记录里的文字，不写编号。body 必须引用用户原话。profile 会跨区，默认 note。日常偏好用 suggestMemory。',
    {
      action: z.enum(['list', 'add', 'update', 'forget', 'pause', 'resume']),
      target: name.optional(),
      body: value.optional(),
      kind: memoryKind.optional(),
    },
    (args) => report(memoryAction(ctx, args, state)),
  )
  if (plugins)
    add(
      'plugin',
      '使用插件',
      '发现、查看、试跑、使用或管理插件。按名称操作。只读用 queryPlugin，写入用 run。开发新插件、适配开源工具或升级用 create/update，交给 Desktop，不能自行确认。',
      {
        action: z.enum([
          'list',
          'inspect',
          'run',
          'trial',
          'enable',
          'disable',
          'rollback',
          'uninstall',
          'create',
          'update',
        ]),
        name: name.optional(),
        input: value.optional(),
      },
      async (args) => report(await pluginControl(ctx, args, state)),
    )
  add(
    'documents',
    '查看作品或整理回忆册',
    '列出作品，按标题查看，或根据工作区亲历生成回忆册（可附起止日期 YYYY-MM-DD）。另存新文章用 saveDocument。',
    { action: z.enum(['list', 'read', 'recap']), title: name.optional(), from: date, to: date },
    async (args) => report(await documentAction(ctx, args, previous)),
  )
  const move = (selection) => {
    const next = route(db, s.id, s.thread, '', via, true, selection)
    return stage(
      {
        ...local(next.answer),
        ...(next.s.id !== s.id || next.s.thread !== s.thread
          ? { space: next.s.id, thread: next.s.thread, control: true }
          : {}),
      },
      true,
    )
  }
  add(
    'workspace',
    '管理工作区',
    '查看工作区名称，创建并切换或切换已有工作区。切换结束本轮，不跨区读取内容。',
    {
      action: z.enum(['list', 'create', 'switch']),
      name: name.optional(),
      type: z.enum(['general', 'travel', 'code']).optional(),
    },
    (args) => {
      if (args.action === 'list') return { text: spacesIn(db, s) }
      const target = need(args.name, '工作区叫什么？')
      return move(
        args.action === 'create'
          ? { create: target, kind: { code: '开发', travel: '旅行' }[args.type] }
          : { change: target },
      )
    },
  )
  add(
    'topic',
    '管理话题',
    '列出本工作区话题、新建空白话题或按原话关键词恢复。切换结束本轮。',
    { action: z.enum(['list', 'create', 'resume']), keyword: name.optional() },
    (args) => {
      if (args.action === 'list') return { text: topicsIn(db, s) }
      return move(
        args.action === 'create' ? { fresh: true } : { resume: need(args.keyword, '想回到哪段话题？') },
      )
    },
  )
}
