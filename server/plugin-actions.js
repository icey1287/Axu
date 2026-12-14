import { agree, decline, local, offerJob, phrase } from './followups.js'
import { need } from './errors.js'

export function pluginRequest(text) {
  const update = text.match(/^\/(?:更新|修改)插件\s+(\S+)\s+([\s\S]+)$/)
  if (update) return { key: update[1], prompt: update[2].trim() }
  const direct = text.match(/^\/开发插件\s+([\s\S]+)$/)
  if (direct) return { prompt: direct[1].trim() }
  if (text.startsWith('/') || /^[^，。！？\n]{1,50}(?:插件|功能)(?:是什么|怎么用|如何使用)[？?]?$/.test(text))
    return null
  if (
    /^(?:(?:阿序|axu)[，,\s]*)?(?:请你?|帮我|给我|麻烦你|我想|让\s*codex\s*)*(?:把|用|将|基于|接入|封装|适配).{1,260}(?:适配|接入|做成|封装|改成|作为).{0,12}(?:插件|阿序工具)/i.test(
      text,
    )
  )
    return { prompt: text }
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
  if (
    revise &&
    (!/^(把|给|为)/.test(phrase) ||
      /^(?:的.{0,18})?(?:再|也|新|请|加上)?(?:加|做|开发|增|添|支持|改|换|更|修|补|扩|优化|去掉|适配|调整|升级)/.test(
        revise[2],
      )) &&
    !/^(?:一个|个|新|我|我写|我做)$/.test(revise[1])
  )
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

export function resolvePlugin(plugins, key, installedOnly = false) {
  const all = plugins.list({ includeFiles: true }).filter((p) => !installedOnly || p.installed)
  const exact = all.find((p) => p.slug === key)
  if (exact) return exact
  const name = key.replace(/^\//, '')
  const options = all.filter((p) =>
    [p.installed, installedOnly ? null : p.manifest].some(
      (m) => m && (m.command === name || m.name === name),
    ),
  )
  need(options.length, '没找到这个插件。可以问我「有哪些插件？」')
  need(options.length === 1, '有几个同名插件。请在 Mac 的插件页核对内容后选择。')
  return options[0]
}

// A review binds the full, immutable source digest. Names are for display and
// discovery only. They can never authorize a different revision.
export const review = (item) => ({
  kind: 'review',
  name: item.manifest.name,
  slug: item.slug,
  hash: item.hash,
})
export function usage(m) {
  if (m.converter) return '在 Mac 的插件页选择文件'
  const lead = m.triggers[0] || m.command
  return (lead + ' ' + m.example).trim()
}
const cleanName = (name) =>
  name
    .replace(/^[「“]|[」”]$/g, '')
    .replace(/(?:这个)?插件$/, '')
    .trim()

export function details(plugins, item) {
  const m = need(item.manifest, '这个插件还没准备好，请在 Mac 上查看。')
  const current = item.enabled && item.hash === item.active
  const body = [
    '「' + m.name + '」' + (current ? '已启用。' : '尚未启用这一版。'),
    m.description,
    m.converter ? '在 Mac 的插件页选择文件。' : '可以说「' + usage(m) + '」。',
    '权限包括 ' + plugins.describe(m) + '。',
  ]
  if (!current && item.hash) body.push('要启用吗？也可以先试试。')
  return local(body.join('\n'), { plugin: item.slug }, !current && item.hash ? review(item) : undefined)
}

function reviewed(plugins, q) {
  const item = plugins.list({ includeFiles: true }).find((p) => p.slug === q.slug)
  need(
    item?.hash && item.hash === q.hash,
    '这个插件的内容已经变化。请重新查看「' + q.name + '」的权限和试跑结果。',
  )
  return item
}

async function reviewReply({ plugins, text, question }) {
  const value = phrase(text)
  if (
    question?.kind === 'uninstall' &&
    (agree(value) || decline(value) || /^(?:确认)?卸载(?:吧)?$/.test(value))
  ) {
    if (decline(value)) return local('好，保留这个插件。')
    const item = reviewed(plugins, question)
    plugins.uninstall(item.slug, item.hash)
    return local('已卸载「' + question.name + '」，作品集里的文件都还在。')
  }
  const current = question?.kind === 'review' ? question : undefined
  if (current && decline(value)) return local('好，这版先不启用。你可以随时再试。')
  if (current && /^(?:看看|查看|它的)?(?:需要什么权限|权限|权限有哪些|怎么用)[？?]?$/.test(value))
    return details(plugins, reviewed(plugins, current))
  const trial = value.match(
    /^(?:请|帮我|可以)?(?:先)?(?:试一笔|试记一笔|试算一笔|试记一下|试用一下|试试看|试一试|试一下|试用|试跑|试试)(?:看|吧)?(?:这个(?:版本|插件)?|这一版)?[，,：:\s]*(.*)$/,
  )
  if (trial) {
    let input = trial[1].trim()
    const key = input.split(/[，,：:\s]/)[0]
    const name = cleanName(key)
    const named =
      name &&
      plugins
        .list({ includeFiles: true })
        .some((p) => p.manifest && [p.manifest.name, p.manifest.command].includes(name))
    if (!named && !current) return
    const item = named ? resolvePlugin(plugins, name) : reviewed(plugins, current)
    if (named) input = input.slice(key.length).replace(/^[，,：:\s]+/, '')
    need(item.hash && item.manifest, '这个版本还不能试用，请先在 Mac 上检查插件。')
    const m = item.manifest
    if (m.converter) {
      await plugins.test(plugins.byHash(item.hash))
      return local(
        '「' + m.name + '」用示例文件试跑成功。' + plugins.describe(m) + '。要启用吗？',
        { plugin: item.slug },
        review(item),
      )
    }
    const result = await plugins.preview(item.hash, input || m.example)
    const ready = item.enabled && item.active === item.hash
    return local(
      '试算结果，没有写入真实数据。\n' +
        result.body +
        (ready
          ? ''
          : '\n\n要启用「' + m.name + '」吗？' + (current ? '' : '所需权限为 ' + plugins.describe(m) + '。')),
      { plugin: item.slug },
      ready ? undefined : review(item),
    )
  }
  const accept =
    /^(?:(?:好[啊的]?|可以|没问题|行)[，,\s]*)?(?:就用|用|确认启用|正式启用|启用|打开|装上)(?:它|这个版本|这个插件|这个|这一个|这版|这一版)?(?:吧|了)?$/.test(
      value,
    )
  const named = value.match(
    /^(?:(?:请|帮我|给我)\s*)?(?:启用|打开插件|装上)\s*[「“]?([\p{L}\d_\-]{2,32}?)[」”]?(?:这个插件|插件)?(?:吧)?$/u,
  )
  const namedRequest = named && !accept
  if ((current && (accept || agree(value))) || namedRequest) {
    const item =
      namedRequest && named[1] !== current?.name
        ? resolvePlugin(plugins, named[1])
        : reviewed(plugins, current)
    need(item.hash, '这个版本还没准备好，请先在 Mac 上检查插件。')
    if (item.enabled && item.active === item.hash)
      return local('「' + item.manifest.name + '」已经可以用了。')
    const m = await plugins.enable(item.hash)
    if (m.converter)
      return local('已启用「' + m.name + '」。在 Mac 的插件页选一份文件就能使用。', { plugin: item.slug })
    return local('已启用「' + m.name + '」。试试说「' + usage(m) + '」。', { plugin: item.slug })
  }
  if (accept && /启用|就用这个版本|就用这一版/.test(value)) return local('你想启用哪个插件？告诉我名字就好。')
}

export function proposePlugin({ db, s, via, jobs, plugins }, request) {
  const parent = request.key && resolvePlugin(plugins, request.key)
  if (parent) need(!parent.bundled, '这是内置插件。可以让我另做一版，保留原来的工具。')
  const slug = parent?.slug ?? plugins.slug()
  const id = jobs.create(s, 'codex', request.prompt, via, slug)
  return offerJob({ db, s, via, jobs, id, parent: parent?.manifest?.name })
}
export function proposeUninstall(item) {
  need(!item.bundled && item.hash, '内置插件可以停用。')
  return local(
    '要卸载「' +
      item.manifest.name +
      '」吗？会移除源码、依赖、插件存储和相关定时设置，已经生成的作品会保留。',
    {},
    { ...review(item), kind: 'uninstall' },
  )
}
export async function pluginAction({
  db,
  text,
  plugins,
  jobs,
  s,
  via,
  signal,
  mode,
  question,
  updatePlugin,
  conversational = false,
}) {
  if (!plugins || !['auto', 'plugin'].includes(mode)) return
  if (mode === 'auto') {
    const answer = (!conversational || question) && (await reviewReply({ plugins, text, question }))
    if (answer) return answer
  }
  if (conversational && mode === 'auto' && !text.startsWith('/')) return
  const request = mode === 'plugin' ? { prompt: text, key: updatePlugin } : pluginRequest(text)
  if (request) return proposePlugin({ db, s, via, jobs, plugins }, request)
  const value = phrase(text).replace(/[？?]$/, '')
  if (
    text === '/插件' ||
    /^(?:帮我|让我)?(?:查看|列出|看看|我有|你有|我装了|都?有|现在有)?(?:我的|现有的|可用的|已经?安装的|已经?启用的)?(?:哪些|什么|所有)?(?:插件|插件列表|小工具|功能)$/.test(
      value,
    )
  ) {
    const lines = plugins
      .list()
      .filter((p) => p.manifest)
      .map((p) => {
        const m = p.manifest
        const state = p.enabled ? (p.hash && p.active !== p.hash ? '有新版' : '已启用') : '未启用'
        return (
          '「' +
          m.name +
          '」' +
          state +
          (m.converter ? '\n在 Mac 的插件页选择文件。' : '\n可以说「' + usage(m) + '」')
        )
      })
    return local(lines.join('\n\n') + '\n\n想了解某一个，问我「练琴日历怎么用？」')
  }
  const what =
    value.match(/^\/插件\s+(\S+)$/) ||
    value.match(
      /^(?:帮我)?(?:看看|查看|介绍一下|介绍)?[「“]?([^，。！？?「」“”]{1,32}?)[」”]?(?:这个插件|插件)?(?:怎么用|如何使用|有什么权限|需要什么权限|能做什么)$/,
    )
  if (what) {
    const name = cleanName(what[1])
    if (
      text.startsWith('/') ||
      plugins
        .list({ includeFiles: true })
        .some((p) => p.manifest && [p.manifest.name, p.manifest.command].includes(name))
    )
      return details(plugins, resolvePlugin(plugins, name))
  }
  const remove = value.match(/^(?:请|帮我)?卸载\s*[「“]?([\p{L}\d_\-]{1,32}?)[」”]?(?:这个插件|插件)$/u)
  if (remove) return proposeUninstall(resolvePlugin(plugins, remove[1]))
  const change = phrase(text).match(
    /^(?:请|帮我)?\/?(停用|禁用|回退|退回上一版)\s*[「“]?([\p{L}\d_\-]{1,32}?)[」”]?(?:这个插件|插件)?$/u,
  )
  if (change) {
    const item = resolvePlugin(plugins, change[2], true)
    const rollback = /^回退|退回/.test(change[1])
    if (rollback) plugins.rollback(item.slug)
    else plugins.disable(item.slug)
    return local('「' + item.installed.name + '」已' + (rollback ? '恢复到上一版' : '停用') + '。')
  }
  const match = plugins.match(text)
  if (match) return plugins.invoke(match.slug, s, match.text, signal)
}
