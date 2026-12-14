import { need } from './errors.js'

export function pluginRequest(text) {
  const build = text.match(
    /^(?:\/开发插件\s+|(?:请|麻烦)?(?:让(?:阿序|axu|codex)\s*)?(?:帮我|给我|帮忙|为我)?(?:做|写|加|开发|添加|增加|扩展|新增|创建)(?:一?个|一个新的|一个新|项)?(?:新)?(?:插件|功能)[，:：\s]*)([\s\S]+)$/i,
  )
  if (build) return { prompt: build[1].trim() }
  if (/^(?:请)?(?:给我|帮我|为我)?(?:写|开发|做|加|添加|创建|增加|新增).{2,}插件[！。]?$/.test(text))
    return { prompt: text }
  const update = text.match(/^\/更新插件\s+([a-z0-9-]+)\s+([\s\S]+)$/)
  if (update) return { slug: update[1], prompt: update[2] }
  return null
}
export async function pluginAction({ text, plugins, jobs, s, via, signal, mode }) {
  const local = (body, meta = {}) => ({ body, meta: { local: true, ...meta } })
  if (!plugins || !['auto', 'plugin'].includes(mode)) return
  const request = pluginRequest(text) || (mode === 'plugin' ? { prompt: text } : null)
  if (request) {
    const slug = request.slug || plugins.slug()
    if (request.slug)
      need(
        plugins.list().some((item) => item.slug === slug && !item.bundled),
        '请指定现有用户插件的目录名',
      )
    const id = jobs.create(s, 'codex', request.prompt, via, slug)
    return local(
      '准备交给 Codex Desktop ' +
        (request.slug ? '修改' : '开发') +
        '插件。\n\n' +
        request.prompt.slice(0, 380) +
        '\n\n目录 ' +
        jobs.get(id).cwd +
        '\n\n确认后只在独立目录开发。通过检查再决定是否启用。\n/确认 ' +
        id +
        ' 或 /取消 ' +
        id,
      { job: id, plugin: slug },
    )
  }
  if (text === '/插件') {
    const lines = plugins
      .list()
      .map(({ slug, manifest: m, hash, active, enabled }) =>
        !m
          ? slug + ' · 待完善'
          : (enabled ? '已启用' : '未启用') +
            ' · /' +
            m.command +
            ' ' +
            m.name +
            ' · ' +
            slug +
            '\n' +
            plugins.describe(m) +
            (hash && (!enabled || active !== hash)
              ? '\n/试用 ' + hash.slice(0, 12) + ' ' + m.example + ' 或 /启用 ' + hash.slice(0, 12)
              : ''),
      )
    return local(lines.join('\n\n') + '\n\n/开发插件 加需求，或 /更新插件 目录名 修改要求')
  }
  const cmd = text.match(/^\/(试用|启用|停用|回退)\s+(\S+)(?:\s+([\s\S]+))?$/)
  if (cmd) {
    const [, op, key, input] = cmd
    if (op === '启用') {
      const m = await plugins.enable(key)
      return local('已启用「' + m.name + '」，试试 /' + m.command + ' ' + m.example)
    }
    if (op === '试用') {
      const trial = await plugins.preview(key, input ?? plugins.byHash(key).manifest.example)
      return local('试跑 · 使用模拟数据，没有写入\n\n' + trial.body)
    }
    const p = need(
      plugins.list().find((p) => p.slug === key || p.installed?.command === key),
      '没有找到对应插件',
    )
    if (op === '停用') plugins.disable(p.slug)
    else plugins.rollback(p.slug)
    return local('已' + op + '「' + p.installed.name + '」。')
  }
  const match = plugins.match(text)
  if (match) return plugins.invoke(match.slug, s, match.text, signal)
}
