import { need } from './errors.js'

export function pluginRequest(text) {
  const update = text.match(/^\/(?:更新|修改)插件\s+(\S+)\s+([\s\S]+)$/)
  if (update) return { key: update[1], prompt: update[2].trim() }
  const direct = text.match(/^\/开发插件\s+([\s\S]+)$/)
  if (direct) return { prompt: direct[1].trim() }
  if (text.startsWith('/') || /^[^，。！？\n]{1,50}(?:插件|功能)(?:是什么|怎么用|如何使用)[？?]?$/.test(text))
    return null
  const wants = /^(?:(?:阿序|axu)[，,！!：:\s]*)?我(?:想|希望|需要)/i.test(text)
  const phrase = text
    .replace(/^(?:阿序|axu)[，,！!：:\s]*/i, '')
    .replace(
      /^(?:我想|我希望|我需要|请|麻烦|能不能|可以)?(?:让|请|叫|找|交给|用)?\s*(?:你|阿序|axu|codex(?:\s*desktop)?)?[，,：:\s]*/i,
      '',
    )
    .replace(/^(?:帮我|给我|给阿序|帮忙|为我|请你)\s*/, '')
  const revise = phrase.match(
    /^(?:改一下|修改|更新|调整|改进|完善|升级|给|为|把)\s*[「“『"【]?([^「」“”『』"【】，,：:\s]{1,48}?)[」”』"】]?\s*(?:这个|的)?插件[，,：:\s]*([\s\S]+)$/,
  )
  if (revise && !/^(?:一个|个|新|我|我写|我做)$/.test(revise[1]))
    return { key: revise[1], prompt: revise[2].trim() }
  if (!wants && /^(?:有|一个)/.test(phrase)) return null
  const build = phrase.match(
    /^(?:做|写|加|开发|添加|增加|扩展|新增|创建|要|有)(?:一?[个项])?(?:新的?)?(?:插件|功能)[，,：:\s]*([\s\S]+)$/,
  )
  if (build) return { prompt: build[1].trim() }
  if (
    /^(?:写|开发|做|加|添加|创建|增加|新增|要|有|一个).{2,90}?(?:插件|功能)(?:[，,：:][\s\S]+|[。！!]?)$/.test(
      phrase,
    )
  )
    return { prompt: text }
  return null
}

function resolvePlugin(plugins, key, installedOnly = false) {
  const all = plugins.list().filter((p) => !installedOnly || p.installed)
  const exact = all.find((p) => p.slug === key)
  if (exact) return exact
  const name = key.replace(/^\//, '')
  const options = all.filter((p) =>
    [p.installed, installedOnly ? null : p.manifest].some(
      (m) => m && (m.command === name || m.name === name),
    ),
  )
  need(options.length, '没找到对应插件。发送 /插件 查看名称和命令。')
  need(options.length === 1, '多个插件使用同一名称。发送 /插件 查看目录名，再指定要修改的那一个。')
  return options[0]
}

export async function pluginAction({ text, plugins, jobs, s, via, signal, mode }) {
  const local = (body, meta = {}) => ({ body, meta: { local: true, ...meta } })
  if (!plugins || !['auto', 'plugin'].includes(mode)) return
  const request = pluginRequest(text) || (mode === 'plugin' ? { prompt: text } : null)
  if (request) {
    const parent = request.key && resolvePlugin(plugins, request.key)
    if (parent) need(!parent.bundled, '这是内置插件。请用 /开发插件 描述一个独立的新版本，保留原来的工具。')
    const slug = parent?.slug ?? plugins.slug()
    const id = jobs.create(s, 'codex', request.prompt, via, slug)
    return local(
      '准备交给 Codex Desktop ' +
        (parent ? '修改「' + (parent.manifest?.name || slug) + '」' : '开发') +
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
  const details = text.match(/^\/插件\s+(\S+)$/)
  if (details) {
    const item = resolvePlugin(plugins, details[1])
    const m = need(item.manifest, '插件清单尚未就绪。')
    return local(
      [
        m.name + ' · v' + m.version,
        m.description,
        '用法 /' + m.command + ' ' + m.example,
        m.triggers.length ? '也可以说 ' + m.triggers.join('、') : '',
        '权限 ' + plugins.describe(m),
        item.bundled ? '' : '继续修改 /更新插件 ' + m.command + ' 新需求',
      ]
        .filter(Boolean)
        .join('\n'),
      { plugin: item.slug },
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
    return local(lines.join('\n\n') + '\n\n/插件 命令 看用法。/开发插件 需求，或 /更新插件 命令 修改要求')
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
    const p = resolvePlugin(plugins, key, true)
    if (op === '停用') plugins.disable(p.slug)
    else plugins.rollback(p.slug)
    return local('已' + op + '「' + p.installed.name + '」。')
  }
  const match = plugins.match(text)
  if (match) return plugins.invoke(match.slug, s, match.text, signal)
}
