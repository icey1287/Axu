import { spokenNumber } from './language.js'
import { basename, extname } from 'node:path'
import { prettySize } from './mac.js'
import { phrase } from './followups.js'

const fold = (value) => value.normalize('NFC').toLowerCase()
const roots =
  /(?:当前|这个|本)?项目(?:目录|文件夹|里|下|中|根目录)|(?:桌面|下载|文稿|文档|图片|音乐|影片|视频|照片)(?:目录|文件夹|文件夹里|文件夹下|文件夹中|里|下|中|上|的文件|都有|有哪)|主目录|家目录|用户目录|(?:Downloads|Desktop|Documents|Pictures|Music|Movies)\b/i
const nouns =
  /电脑|我的\s*mac|这台\s*mac|mac\s*(?:上|里|的文件|有哪|装了)|本机|本地文件|聊天记录|对话记录|应用数据|硬盘|磁盘|剩余空间|电量|文件夹|文件名|本地的?(?:文件|资料|文档|项目)|安装的(?:应用|软件)|访达|finder|[~]\/|\/Users\/|\.(?:md|txt|pdf|csv|docx|rtf|json|xlsx|pptx|swift|js|ts|py|jpg|zip|png)\b/i
const wantsContent =
  /读|阅读|看看.{0,40}内容|内容是|内容有|什么内容|讲了|写了|是什么|说了|总结|概括|摘要|要点|分析|提取|解读|整理一下|归纳|念给|翻译|对比|比较|看完|梳理|主要|前.{0,4}行|几段/
const refers =
  /刚才|上面|上一|上次|这[份个篇几些]|那[份个篇几些]|它|里面|其中|第[\d一二三四五六七八九十两]+|最新的|最大的|最后一|最上面|继续看|下一页|还有呢|再列|继续读|接着读|下一段|接下来呢|再读一点/
const negated =
  /(?:不要|不需要|不想|不希望|不许|不用|别|禁止)(?:再|去|帮我|打开|读取|查看|访问|搜索|查找|浏览)*.{0,8}(?:文件|电脑|本地|本机|桌面|下载|目录|软件|应用|磁盘|[Mm]ac)/
const ordinals =
  /第\s*([0-9]{1,2}|[一二三四五六七八九两]?十[一二三四五六七八九]?|[一二三四五六七八九两])\s*[个篇项条份本]?/
export function referred(items, text) {
  if (!items?.length) return
  const ordinal = text.match(ordinals)
  if (ordinal) return items[spokenNumber(ordinal[1]) - 1]
  if (/最后一/.test(text)) return items.at(-1)
  if (/最新的|最上面/.test(text)) return items[0]
  const named = items.filter((item) => item.name && fold(text).includes(fold(item.name)))
  if (named.length === 1) return named[0]
  if (items.length === 1 && refers.test(text)) return items[0]
}

function mentionedFolder(value) {
  if (/(?:当前|这个|本)?项目(?:目录|文件夹|里|下|中|根目录)|工作区(?:文件夹|目录)/.test(value)) return '项目'
  if (/下载(?:目录|文件夹|里|下|中|有|都|的文件|$)|下载过|下载的最近|最近下载|downloads\b/i.test(value))
    return '下载'
  if (/桌面|desktop\b/i.test(value)) return '桌面'
  if (/文稿|文档(?:目录|文件夹|里|下|中)|documents\b/i.test(value)) return '文稿'
  if (/图片(?:目录|文件夹|里|下|中)|pictures\b/i.test(value)) return '图片'
  if (/音乐(?:目录|文件夹|里|下|中)|music\b/i.test(value)) return '音乐'
  if (/(?:视频|影片)(?:目录|文件夹|里|中)|movies\b/i.test(value)) return '影片'
  if (/主目录|家目录|用户目录/.test(value)) return '~'
}
export function macRequest(text, previous) {
  const ask = phrase(text)
    .replace(/^[请麻烦]*(?:你)?(?:可以|能不能|能否|能|可不可以)?(?:给我|帮我|替我|请你|让我)?/, '')
    .replace(/[？?！!。]+$/, '')
    .trim()
  const after =
    previous?.files?.length &&
    ((!mentionedFolder(ask) && refers.test(text) && !/最新的(?:新闻|资讯|天气|消息|动态|版本)/.test(text)) ||
      previous.files.some((f) => fold(text).includes(fold(f.name))))
  if (negated.test(text)) return { noMac: true }
  if (/^(?:假如|如果|假设|教我|怎么|如何|为什么|不要|别|不用)/.test(ask)) return {}
  const launch = ask
    .match(
      /^(?:在(?:我的)?(?:电脑|mac|本机)上?)?(?:打开|启动|运行一下|切到应用)(?:一下)?(?:我的|电脑上的|Mac 上的|应用程序|应用|软件)?\s*[「“"]?([^，。！？?：:「」“”"\/\n]{1,42}?)[」”"]?(?:吧|好吗|行吗|可以吗|好不好)?$/i,
    )?.[1]
    ?.trim()
  const wanted = mentionedFolder(ask)
  const directPath =
    ask.match(/[「“"']((?:~\/|\/Users\/|项目\/)[^」”"'\n]+)[」”"']/)?.[1] ||
    ask.match(/(?:~\/|\/Users\/|项目\/)[^」”"'\s，。！？?,；]+/)?.[0]
  const device =
    /(?:我|这台|这部|当前|本地)(?:的)?\s*(?:Mac|电脑)|本机|电脑(?:上|里)|\bMac\s*(?:上|里)/i.test(ask)
  const publicTopic =
    /(?:联网|上网|在网上|网上查|在线搜|哪款|什么牌子|发布了|官网|哪家|哪里买|报价|多少钱|最近.{0,4}更新|评测)/.test(
      ask,
    )
  if (publicTopic && !directPath && !wanted && !after && !device) return {}
  const apps =
    /(?:装了|安装了|安装的|装的|有|有哪些|有什么|列出|看看|看下|查看|列一下|找找).{0,14}(?:软件|应用|程序|app\b)|(?:软件|应用|app)(?:列表|清单|有哪些|都是什么|都有什么)/i.test(
      ask,
    )
  const installed = ask.match(
    /(?:装了(?:没有)?|有没有安装|有没有装|装没装|安装了|安装过|是否装了|能不能找到)(?:一个)?\s*[「“"]?([^，。！？?「」“”"\/\n]{1,40}?)[」”"]?(?:吗|了没|没有|了)?$/i,
  )?.[1]
  const allInstalled =
    installed && /^(?:哪些|啥|什么|些啥|些什么|点啥|几个|多少)(?:东西|程序|软件|应用)?$/.test(installed)
  const singular = allInstalled ? undefined : installed
  // Shortcuts must match the complete request. Mentioning the Mac in a
  // larger task shouldn't replace a question with an inventory of hardware.
  const overview =
    /^(?:看(?:看|一下|下)|检查|连接|访问|连上|连到|查看|查一下|看一眼)?(?:一下)?(?:我|我的|这台|一下我的)?(?:电脑|Mac|本机|机器|这台设备)(?:上|里)?(?:吗|吧)?(?:[，,？?]\s*)?(?:看看|看下|看一下)?(?:都)?(?:有(?:什么|啥|哪些|些|多少)(?:东西)?|的?(?:配置|概况|信息|情况|状态|剩余空间|内存|芯片|电量|磁盘空间)(?:和(?:剩余空间|内存|芯片|电量|磁盘空间))?)?(?:吗|呢|吧)?$/i.test(
      ask.replaceAll(' ', ''),
    ) ||
    /^(?:看看|看下|查看)?(?:我的|这台)?(?:电脑|Mac|本机|磁盘|硬盘)?(?:上)?(?:磁盘|硬盘|内存|电量)?(?:还有多少|还剩多少|剩余|有多少|是多少)(?:电|电量|内存|空间|磁盘空间)?$|^电量$/i.test(
      ask,
    )
  const fileIntent = !!(
    after ||
    directPath ||
    wanted ||
    roots.test(ask) ||
    /(?:最近|最新|最大|本机|刚才|本地).{0,12}(?:PDF|DOCX|文档|简历|表格)|(?:找|查|搜|翻).{0,12}(?:上周|上个月|我写的|那份|之前的).{0,12}(?:简历|报告|表格|文档)|(?:我|电脑|本地|项目|Mac|磁盘|目录).{0,18}(?:文件|目录|\.pdf|\.md|\.txt)|(?:找|查|列|搜|读|看|翻|打开|查看|下载).{0,30}(?:文件|目录|\.pdf|\.md|\.txt|\.docx|\.csv)/i.test(
      ask,
    )
  )
  // A specific follow-up names a file implicitly. Let the agent answer
  // arbitrary questions about it without requiring a verb like “read”.
  const target = after ? referred(previous.files, ask) : undefined
  const selected =
    target && !target.folder && !/对比|比较|两份|几份|全部|和第|与第/.test(ask) ? target : undefined
  const request = {
    target: selected,
    active: !!(nouns.test(ask) || fileIntent || apps || installed || overview),
    files: fileIntent,
    read:
      fileIntent &&
      (!!selected || wantsContent.test(ask)) &&
      !/(?:不要读|别读|不看内容|只看名字)|(?:文件|文件夹|列表|最近的|目录)(?:都)?是什么$/.test(ask),
    folder: wanted,
    after: !!after,
  }
  const inspection =
    /[，。；！？,;!?].+|(?:分析|比较|对比|筛选|推荐|总结|排查|清理|删除|整理|重命名|移动|更改|写入|解释|修复|卸载|怎么|如何|是否适合|适合|哪些能|可不可以|能不能跑|能跑|有没有问题|原因|评估|计算|统计|导出|发给|查询价格|适用于|能帮我|值得|适合|价钱|价格|作用|干什么|做什么|有没有必要)/.test(
      ask,
    )
  if (
    launch &&
    !after &&
    !directPath &&
    !wanted &&
    !/^(?:浏览器查|网页|链接|网址|文件|目录|插件|网络|设置页|工作区)|[.](?:txt|md|docx|pdf|csv)\b/i.test(
      launch,
    )
  )
    return { ...request, active: true, direct: 'openApp', app: launch }
  if (!request.active) return request
  if (singular && !apps && !inspection && !fileIntent)
    return { ...request, direct: 'apps', keyword: singular }
  if ((apps || allInstalled) && !inspection && !fileIntent) return { ...request, direct: 'apps' }
  if (overview && !fileIntent && !apps && !publicTopic) return { ...request, direct: 'overview' }
  if (!fileIntent) return request
  if (after && ordinals.test(ask) && !target) return { ...request, direct: 'missing' }
  const path = directPath || target?.path
  // Only a complete, unambiguous reference qualifies for the local preview.
  // A request to remove part of the text still goes to the editor.
  if (selected) {
    const remove = ask.match(/^(?:删掉|删除|移到废纸篓)(?:刚才的?|这|那)?(?:一?[个份])?(.*?)(?:吧|好吗)?$/)
    const stem = basename(selected.name, extname(selected.name))
    if (
      remove &&
      ['', '它', '文件', stem, selected.name, selected.path].map(fold).includes(fold(remove[1].trim()))
    )
      return { ...request, direct: 'delete', path: selected.path }
  }
  if (
    target &&
    !target.folder &&
    !inspection &&
    /^(?:继续读|接着读|下一段|接下来呢|再读一点)$/.test(ask) &&
    previous.chunk
  )
    return { ...request, direct: 'read', path, offset: previous.chunk }
  if (
    target &&
    !target.folder &&
    /^(?:看看|看下|看一下|读一下|念一下|念念)(?:第.{1,4}[份个项]|这份|它)$/.test(ask)
  )
    return { ...request, direct: 'read', path }
  if (/^(?:在)?(?:访达|Finder)?(?:里|中)?(?:打开|显示|定位|帮我打开|帮我定位)/i.test(ask) && (path || wanted))
    return { ...request, direct: 'reveal', path: path || wanted }
  if (target?.folder && !inspection && /看看|看下|有什么|列出|有哪些|里面|进去/.test(ask))
    return { ...request, direct: 'files', params: { folder: target.path } }
  if (
    path &&
    request.read &&
    !inspection &&
    /^(?:读一下|读出|看看|看下|显示|查看|读取|读读|念给我|读)/.test(ask) &&
    !/(?:对比|总结|主要|要点|翻译|讲了|写了|是什么|说了|分析|前.{0,4}行|几段)/.test(ask)
  )
    return { ...request, direct: 'read', path }
  if (after && /下一页|继续列|还有呢|再列/.test(ask) && previous.list)
    return {
      ...request,
      direct: 'files',
      params: { ...previous.list, offset: (previous.list.offset || 0) + previous.files.length },
    }
  if (inspection || request.read || after || /[「“"《]|(?:找|搜|名叫|包含|叫做|名称|关于).+/.test(ask))
    return request
  const list =
    /(?:有哪些|有啥|有些什么|有什么|看看|看下|看一眼|看一下|列出|列一下|查看|列举|显示|都有什么|最近|最新|最大|列表|清单)/.test(
      ask,
    )
  if (
    !list ||
    (!wanted && !directPath && !/(?:电脑|[Mm]ac)(?:里|上|中)(?:都)?有(?:哪些|什么|啥|些什么)文件/.test(ask))
  )
    return request
  if (
    /(?:文件夹|目录|桌面|下载|文稿)(?:下|里|中|上|的)(?:[a-z0-9_-]{2,}|[^，。\s]{1,18}?(?:文件夹|目录))(?:里|中|下|上)/i.test(
      ask,
    )
  )
    return request
  const ext = ask.match(/\b(pdf|md|txt|csv|docx|png|zip|xlsx|jpg)\b/i)?.[1]
  const n = ask.match(/([1-9]\d?|[一二三四五六七八九十两])\s*(?:份|个|项|条|本|篇)/)?.[1]
  const kind =
    !directPath && !wanted && !ext
      ? 'any'
      : ext || /文件(?!夹)|最近下载|最大的/.test(ask)
        ? 'file'
        : /只(?:看|要|列出)?(?:目录|文件夹)|哪些(?:文件夹|目录)/.test(ask)
          ? 'folder'
          : 'any'
  return {
    ...request,
    direct: 'files',
    params: {
      folder: directPath || wanted || '~',
      sort: /最大|大小/.test(ask) ? 'size' : 'recent',
      keyword: ext ? '.' + ext : '',
      kind,
      limit: n ? Math.min(40, spokenNumber(n)) : 12,
    },
  }
}
export function describeFiles(result) {
  const { entries, folder, total, partial, offset = 0 } = result
  if (result.missing) return '这个工作区还没有项目文件。可以在「设置 → 当前项目目录」里选一个已有的文件夹。'
  if (!entries.length)
    return offset
      ? '已经列到最后了。'
      : '在「' + folder + '」没找到匹配的文件或文件夹。' + (partial ? '有部分目录未能检查。' : '')
  const pad = (n) => String(n).padStart(2, '0')
  const items = entries.map((file, i) => {
    const date = new Date(file.modified)
    const when =
      date.getMonth() +
      1 +
      '月' +
      date.getDate() +
      '日 ' +
      pad(date.getHours()) +
      ':' +
      pad(date.getMinutes())
    const what = file.folder ? '文件夹' : file.size == null ? '应用' : prettySize(file.size)
    return i + 1 + '. ' + file.name + '  ·  ' + what + '  ·  ' + when
  })
  const more = offset + entries.length < total
  return [
    '「' +
      folder +
      '」' +
      (partial ? '已查到 ' : '共 ') +
      total +
      ' 项' +
      (more ? '，先看这 ' + entries.length + ' 项。' : '。'),
    ...items,
    more ? '说「下一页」可以接着看。' : '',
    partial ? '部分位置没有读到。' : '',
  ]
    .filter(Boolean)
    .join('\n')
}

export async function directMac(mac, request, reply) {
  switch (request.direct) {
    case 'missing':
      return reply('上次的列表里没有这一项，换个文件名或序号试试。', '查看文件')
    case 'overview': {
      const info = await mac.overview()
      const body = [
        '我就在这台 Mac 上。',
        info.system + ' · ' + info.chip + ' · ' + info.memory + ' 内存',
        '磁盘还剩 ' + info.free + (info.battery ? '，电量 ' + info.battery : '') + '。',
        '在应用目录里找到了 ' +
          info.applications +
          ' 个应用' +
          (info.examples.length ? '，包括 ' + info.examples.join('、') : '') +
          '。',
        info.folders.length
          ? '可以接着看' + info.folders.join('、') + '里的文件。比如「下载里最近有哪些文件？」'
          : '可以问我「安装了哪些应用？」',
      ]
      return reply(body.join('\n'), '查看本机概况')
    }
    case 'apps': {
      const { names, total } = await mac.applications(request.keyword)
      const body = !total
        ? '没找到「' + (request.keyword || '应用程序') + '」。'
        : (request.keyword ? '找到了 ' : '应用目录里有 ') +
          total +
          ' 个' +
          (names.length < total ? '，先列前 ' + names.length + ' 个' : '') +
          '。\n' +
          names.join('、')
      return reply(body, '查看应用')
    }
    case 'openApp': {
      const { opened } = await mac.openApp(request.app)
      return reply('已在 Mac 上打开 ' + opened + '。', '打开应用')
    }
    case 'reveal': {
      const { path, folder } = await mac.reveal(request.path)
      return reply(
        '已在访达中' + (folder ? '打开' : '选中') + '「' + basename(path) + '」。',
        '在访达中显示',
        { files: [{ name: basename(path), path, folder }] },
      )
    }
    case 'read': {
      const file = await mac.read({ path: request.path, offset: request.offset, length: 3200 })
      return reply(
        '《' +
          basename(file.path) +
          '》\n\n' +
          (file.text || '文件是空的。') +
          (file.truncated ? '\n\n后面还有内容，可以让我接着读。' : ''),
        '阅读文件',
        {
          chunk: file.truncated ? file.offset + file.text.length : undefined,
          files: [{ path: file.path, name: basename(file.path) }],
        },
      )
    }
    case 'files': {
      const result = await mac.files(request.params)
      return reply(describeFiles(result), '查看文件', { files: result.entries, list: request.params })
    }
  }
}
