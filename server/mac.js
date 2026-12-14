import { createTerminal } from './terminal.js'
import { createHash } from 'node:crypto'
import { cpus, homedir, totalmem } from 'node:os'
import { execFile } from 'node:child_process'
import { constants, existsSync, realpathSync } from 'node:fs'
import { lstat, open, opendir, statfs } from 'node:fs/promises'
import { basename, extname, isAbsolute, join, relative, resolve, sep } from 'node:path'
import { childEnvironment } from './desktop.js'
import { need, UserError } from './errors.js'

export const folders = {
  桌面: 'Desktop',
  下载: 'Downloads',
  文稿: 'Documents',
  图片: 'Pictures',
  音乐: 'Music',
  影片: 'Movies',
  公共: 'Public',
  应用程序: 'Applications',
}
const aliases = new Map(
  Object.entries(folders).flatMap(([zh, en]) => [
    [zh, en],
    [en.toLowerCase(), en],
  ]),
)
for (const [zh, en] of Object.entries({
  文档: 'Documents',
  下载目录: 'Downloads',
  视频: 'Movies',
  照片: 'Pictures',
}))
  aliases.set(zh, en)
const hidden =
  /^(?:\.|Library$|node_modules$|__pycache__$|id_(?:ed25519|rsa|dsa|ecdsa)|credentials?(?:\.|$)|secrets?(?:\.|$)|auth\.json$|keychain|密码|密钥)|\.(?:pem|key|p12|pfx|kdbx|keychain-db|sqlite3?|db|mobileprovision)$|[\p{Cc}\p{Cf}]/iu
const bundle = /\.(?:app|bundle|framework|photoslibrary|plugin|pkg|pages|numbers|keynote|rtfd|xcodeproj)$/i
const fold = (s) => s.normalize('NFC').toLowerCase()
const inside = (file, root) => file === root || file.startsWith(root + sep)
const canonical = (p) => (existsSync(p) ? realpathSync(p) : resolve(p))
const recent = (a, b) => b.modified - a.modified || a.name.localeCompare(b.name, 'zh')
const applicationNames = {
  微信: 'WeChat',
  访达: 'Finder',
  浏览器: 'Safari',
  苹果浏览器: 'Safari',
  谷歌浏览器: 'Google Chrome',
  日历: 'Calendar',
  备忘录: 'Notes',
  提醒事项: 'Reminders',
  计算器: 'Calculator',
  信息: 'Messages',
  邮件: 'Mail',
  音乐: 'Music',
  照片: 'Photos',
  系统设置: 'System Settings',
  文本编辑: 'TextEdit',
  预览: 'Preview',
  地图: 'Maps',
  时钟: 'Clock',
  终端: 'Terminal',
  阿序: 'Axu',
  vscode: 'Visual Studio Code',
}
export function prettySize(n) {
  const units = ['B', 'KB', 'MB', 'GB', 'TB']
  const index = Math.min(4, Math.floor(Math.log(Math.max(1, n)) / Math.log(1024)))
  return Number((n / 1024 ** index).toFixed(1)) + ' ' + units[index]
}
function fileError(error) {
  if (error instanceof UserError) return error
  if (['EACCES', 'EPERM'].includes(error.code))
    return new UserError(
      'macOS 暂时不允许读取这里。请在 Mac 的「系统设置 → 隐私与安全性 → 文件与文件夹」里允许阿序访问这个目录。',
    )
  if (error.code === 'ENOENT') return new UserError('没在这里找到它。可以先让我列出上一级文件夹。')
  if (error.code === 'ENOTDIR') return new UserError('这是一个文件。要我读一下它的内容吗？')
  return new UserError('暂时打不开这个位置。请检查它是否在本机，以及阿序是否有权访问。')
}

function systemCall(program, args, signal, input) {
  return new Promise((done, fail) => {
    const child = execFile(
      program,
      args,
      { signal, env: childEnvironment(), timeout: 12000, maxBuffer: 1024 * 1024 },
      (err, body) => (err ? fail(err) : done(body.trim())),
    )
    child.stdin?.on('error', () => {})
    child.stdin?.end(input)
  })
}

// The file descriptor is opened by Axu. Decoders get only a bounded byte
// stream on stdin, never a path, a shell expression or a user profile.
export async function extract(file, bytes, config, signal) {
  const ext = extname(file).toLowerCase()
  if (ext === '.pdf') {
    need(config.reader, '请在 Mac 的阿序应用里读取 PDF。')
    need(bytes.subarray(0, 5).toString() === '%PDF-', '这个文件不是可读取的 PDF。')
    const text = await systemCall(config.reader, ['--axu-pdf-text'], signal, bytes)
    return need(text, '没有提取到文字。它可能是扫描件或加密的 PDF。')
  }
  if (ext === '.docx' || ext === '.rtf') {
    const text = await systemCall(
      '/usr/bin/textutil',
      ['-convert', 'txt', '-format', ext.slice(1), '-stdin', '-stdout', '-noload'],
      signal,
      bytes,
    )
    return need(text, '这份文档里没有可读取的文字。')
  }
  need(!bytes.includes(0), '这个文件不是文本。可以让我读取 TXT、Markdown、代码、PDF 或 Word 文档。')
  try {
    return new TextDecoder('utf8', { fatal: true }).decode(bytes)
  } catch {
    throw new UserError('无法识别文件编码。请使用 UTF-8 文本、PDF 或 Word 文档。')
  }
}

export function redact(text) {
  return text
    .replace(
      /-----BEGIN [^-\n]*PRIVATE KEY-----[\s\S]*?(?:-----END [^-\n]*PRIVATE KEY-----|$)/g,
      '[已隐藏私钥]',
    )
    .replace(/(?:sk-|gh[pousr]_|github_pat_|xox[baprs]-)[a-z0-9_-]{12,}/gi, '[已隐藏密钥]')
    .replace(/\bBearer\s+[\w.\/+=-]{8,}/gi, '[已隐藏凭据]')
    .replace(
      /^(?=.*(?:api[_ -]?key|access[_ -]?key|client[_ -]?secret|token|password|authorization|bearer |密码|密钥|验证码|令牌|口令|私钥)[\w"' \t-]{0,48}(?:[：:=]|[是为][ \t]*\S)).+$/gim,
      '[已隐藏凭据]',
    )
}

// "项目" is a friendly alias. Never resolve a previous result inside a new
// folder after the user changes a workspace's project binding.
export function projectTag(jobs, s) {
  return jobs ? createHash('sha256').update(jobs.pathFor(s)).digest('hex') : undefined
}
export function checkReferences(meta, jobs, s) {
  if (meta.projectTag)
    need(meta.projectTag === projectTag(jobs, s), '这个工作区的项目目录已经变了，请让我重新查找。')
}

export function createMac({ db, config, jobs, s, signal, launch = systemCall }) {
  const home = canonical(config.userHome || homedir())
  const project = jobs?.pathFor(s)
  const appRoots = config.appFolders || [
    '/Applications',
    '/System/Applications',
    '/System/Applications/Utilities',
    '/System/Library/CoreServices',
    join(home, 'Applications'),
  ]
  const blocked = [
    config.home,
    config.plugins,
    config.settingsFile,
    ...db
      .all("SELECT value FROM prefs WHERE key GLOB 'project.[0-9]*' AND key<>?", 'project.' + s.id)
      .map(({ value }) => JSON.parse(value))
      .filter((path) => path !== project),
  ]
    .filter(Boolean)
    .map(canonical)
  const projects = config.projects && canonical(config.projects)
  function enabled() {
    signal?.throwIfAborted()
    need(
      db.pref('tool.mac') !== false,
      '本机访问已关闭。可以在 Mac 的「设置 → 系统工具」里打开「本机文件与应用」。',
    )
    need(!jobs || jobs.pathFor(s) === project, '项目目录已经改变，请重新说一次要查看的内容。')
  }
  const display = (file) =>
    project && inside(file, project)
      ? '项目' + (file === project ? '' : '/' + relative(project, file))
      : file === home
        ? '~'
        : '~/' + relative(home, file)
  function publicPath(file) {
    if (blocked.some((root) => inside(file, root))) return false
    const bound = project && inside(file, project)
    if (!bound && (!inside(file, home) || (projects && inside(file, projects)))) return false
    // A binding never grants access to hidden/system folders inside the user home.
    const parts = relative(inside(file, home) ? home : project, file).split(sep)
    return !parts.some((p, i) => hidden.test(p) || (i < parts.length - 1 && bundle.test(p)))
  }
  function pathOf(input) {
    const value = String(input || '~')
      .trim()
      .normalize('NFC')
    need(!/[\p{Cc}\\]/u.test(value) && !value.split('/').includes('..'), '请指定一个普通文件或文件夹。')
    const [root, ...parts] = value.split('/')
    let path
    if (/^(?:项目|当前项目|project)$/i.test(root))
      path = join(need(project, '当前工作区没有项目目录。'), ...parts)
    else if (isAbsolute(value)) path = resolve(value)
    else if (/^(?:~|主目录|家目录|用户目录|home)$/i.test(root)) path = join(home, ...parts)
    else path = join(home, aliases.get(fold(root)) || root, ...parts)
    need(
      publicPath(path),
      '请指定你的个人文件夹或这个工作区的项目。隐藏文件、凭据和其他工作区的资料不会被打开。',
    )
    return path
  }
  async function checked(file) {
    enabled()
    need(publicPath(file), '这个位置不在当前工作区的访问范围内。')
    // Check all components, including aliases in the middle of a path. Work
    // with the exact on-disk spelling when macOS decomposes Unicode names.
    const base = inside(file, home) ? home : project
    let p = base
    let st = await lstat(p)
    for (const part of relative(base, file).split(sep).filter(Boolean)) {
      need(st.isDirectory() && !st.isSymbolicLink(), '请直接指定原始文件夹。')
      p = join(p, part)
      st = await lstat(p)
    }
    need(
      !st.isSymbolicLink() && (st.isDirectory() || st.isFile()),
      '请指定原始文件或文件夹，不通过替身或链接读取。',
    )
    need(realpathSync(file).normalize('NFC') === file.normalize('NFC'), '文件路径已变化，请重新选择。')
    return st
  }
  async function inventory() {
    enabled()
    const apps = new Map()
    for (const dir of appRoots) {
      let entries
      try {
        entries = await opendir(dir)
      } catch {
        continue
      }
      for await (const entry of entries) {
        if (!entry.isDirectory() || !/\.app$/i.test(entry.name) || hidden.test(entry.name)) continue
        if (dir === '/System/Library/CoreServices' && entry.name !== 'Finder.app') continue
        const name = entry.name.slice(0, -4).normalize('NFC')
        if (!apps.has(name)) apps.set(name, join(dir, entry.name))
      }
    }
    enabled()
    return apps
  }
  const appAlias = (name) => (Object.hasOwn(applicationNames, name) ? applicationNames[name] : name)
  const matchApp = (name, filter) => fold(name).includes(fold(appAlias(filter)))
  async function applications(keyword = '') {
    const apps = await inventory()
    const names = [...apps.keys()]
      .filter((name) => matchApp(name, keyword))
      .sort((a, b) => a.localeCompare(b, 'zh'))
    return { names: names.slice(0, 160), total: names.length }
  }
  async function openApp(input) {
    const apps = await inventory()
    const name = input.trim().replace(/\.app$/i, '')
    const exact = appAlias(name)
    const matches = [...apps.keys()].filter((key) => fold(key) === fold(exact))
    if (!matches.length && name.length >= 2)
      matches.push(...[...apps.keys()].filter((key) => matchApp(key, name)))
    need(matches.length, '没有找到「' + name + '」。可以问我「装了哪些应用？」')
    need(
      matches.length === 1,
      '有几个匹配的应用。你想打开 ' + matches.slice(0, 6).join('、') + ' 中的哪一个？',
    )
    await launch('/usr/bin/open', [apps.get(matches[0])], signal)
    return { opened: matches[0] }
  }
  async function overview() {
    enabled()
    const [os, volume, apps, power] = await Promise.all([
      systemCall('/usr/bin/sw_vers', ['-productVersion'], signal).catch(() => ''),
      statfs(home),
      applications(),
      systemCall('/usr/bin/pmset', ['-g', 'batt'], signal).catch(() => ''),
    ])
    const roots = []
    for (const entry of Object.keys(folders)) {
      const path = join(home, folders[entry])
      if (publicPath(path) && existsSync(path)) roots.push(entry)
    }
    enabled()
    return {
      system: ('macOS ' + os).trim(),
      chip: cpus()[0]?.model || process.arch,
      memory: prettySize(totalmem()),
      free: prettySize(volume.bavail * volume.bsize),
      battery: power.match(/\d+%/)?.[0],
      folders: roots,
      applications: apps.total,
      examples: apps.names
        .filter((n) =>
          /^(?:ChatGPT|Codex|Antigravity|Google Chrome|WeChat|Axu|Safari|Visual Studio Code|Xcode|Logic Pro|GarageBand)$/i.test(
            n,
          ),
        )
        .slice(0, 6),
    }
  }

  async function files({
    folder = '~',
    keyword = '',
    recursive = false,
    kind = 'any',
    limit = 12,
    offset = 0,
    sort = 'recent',
  } = {}) {
    enabled()
    const path = pathOf(folder)
    if (path === project && !db.pref('project.' + s.id) && !existsSync(path))
      return { folder: '项目', entries: [], total: 0, missing: true }
    const first = await checked(path)
    need(first.isDirectory() && !bundle.test(path), '这不是可浏览的文件夹。')
    const query = fold(keyword.trim().replace(/^\*\.?/, keyword.startsWith('*.') ? '.' : ''))
    const found = []
    const frontier = [{ path, depth: 0 }]
    let count = 0,
      skipped = 0,
      partial = false
    const started = Date.now()
    while (frontier.length) {
      const { path: dir, depth } = frontier.shift()
      if (count >= 12000 || Date.now() - started > 5000) {
        partial = true
        break
      }
      enabled()
      try {
        if (depth) await checked(dir)
        for await (const entry of await opendir(dir)) {
          if (++count > 12000 || Date.now() - started > 5000) {
            partial = true
            break
          }
          signal?.throwIfAborted()
          if (entry.isSymbolicLink() || (!entry.isFile() && !entry.isDirectory())) continue
          const file = join(dir, entry.name)
          if (!publicPath(file) || file.length > 1024) continue
          const folder = entry.isDirectory() && !bundle.test(file)
          if (recursive && folder && depth < 8) frontier.push({ path: file, depth: depth + 1 })
          if (recursive && folder && depth >= 8) partial = true
          if (
            (kind === 'file' && folder) ||
            (kind === 'folder' && !folder) ||
            (query && !fold(entry.name).includes(query))
          )
            continue
          const st = await lstat(file).catch(() => null)
          if (!st || st.isSymbolicLink() || (st.isFile() && st.nlink > 1)) continue
          found.push({
            name: entry.name.normalize('NFC'),
            path: display(file).normalize('NFC'),
            folder,
            modified: Math.floor(st.mtimeMs),
            ...(st.isFile() ? { size: st.size } : {}),
          })
        }
      } catch (e) {
        signal?.throwIfAborted()
        if (!depth) throw e
        skipped++
      }
    }
    enabled()
    if (sort === 'size') found.sort((a, b) => (b.size || 0) - (a.size || 0) || recent(a, b))
    else if (sort === 'name') found.sort((a, b) => a.name.localeCompare(b.name, 'zh', { numeric: true }))
    else found.sort(recent)
    return {
      folder: display(path),
      entries: found.slice(offset, offset + limit),
      total: found.length,
      partial: partial || skipped > 0,
      offset,
    }
  }
  async function read({ path, offset = 0, length = 9000 }) {
    const file = pathOf(path)
    const stat = await checked(file)
    need(stat.isFile() && stat.nlink === 1, '请选择一个普通文件。')
    const max = /\.(pdf|docx|rtf)$/i.test(file) ? 16 * 1024 * 1024 : 3 * 1024 * 1024
    need(stat.size <= max, '文件比较大，请选择小于 ' + prettySize(max) + ' 的文档。')
    const handle = await open(file, constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK)
    try {
      const same = await handle.stat()
      need(
        same.dev === stat.dev &&
          same.ino === stat.ino &&
          same.isFile() &&
          same.nlink === 1 &&
          same.size === stat.size,
        '文件已变化，请再试一次。',
      )
      const bytes = Buffer.alloc(same.size)
      let end = 0
      while (end < bytes.length) {
        const { bytesRead } = await handle.read(bytes, end, bytes.length - end, end)
        if (!bytesRead) break
        end += bytesRead
      }
      enabled()
      const data = redact(await extract(file, bytes.subarray(0, end), config, signal))
      enabled()
      return {
        path: display(file),
        offset,
        total: data.length,
        text: data.slice(offset, offset + length),
        truncated: data.length > offset + length,
      }
    } finally {
      await handle.close()
    }
  }
  async function reveal(path) {
    const file = pathOf(path)
    const st = await checked(file)
    const folder = st.isDirectory() && !bundle.test(file)
    await launch('/usr/bin/open', folder ? [file] : ['-R', file], signal)
    return { path: display(file), folder }
  }
  const safe =
    (fn) =>
    async (...args) => {
      try {
        return await fn(...args)
      } catch (error) {
        signal?.throwIfAborted()
        throw fileError(error)
      }
    }
  const terminal = createTerminal({ home, project, projects, blocked, enabled, clean: redact })
  return {
    terminal,
    paths: { home, project, pathOf, display },
    overview: safe(overview),
    applications: safe(applications),
    openApp: safe(openApp),
    files: safe(files),
    read: safe(read),
    reveal: safe(reveal),
  }
}
