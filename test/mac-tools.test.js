import test from 'node:test'
import assert from 'node:assert/strict'
import { join } from 'node:path'
import { tmpdir } from 'node:os'
import {
  mkdtempSync,
  realpathSync,
  mkdirSync,
  rmSync,
  symlinkSync,
  linkSync,
  utimesSync,
  writeFileSync,
} from 'node:fs'
import { createController } from '../server/controller.js'
import { createRuntime } from '../server/runtime.js'
import { createMac } from '../server/mac.js'

function setup(t, model) {
  const root = realpathSync(mkdtempSync(join(tmpdir(), 'axu-mac-')))
  const userHome = join(root, 'home'),
    apps = join(root, 'Applications')
  const downloads = join(userHome, 'Downloads')
  const launches = [],
    requests = []
  for (const dir of [
    downloads,
    join(userHome, 'Desktop'),
    join(userHome, 'Library'),
    join(apps, 'WeChat.app'),
    join(apps, 'Notes.app'),
  ])
    mkdirSync(dir, { recursive: true })
  const file = (name, body, at = 2) => {
    const path = join(downloads, name)
    writeFileSync(path, body)
    utimesSync(path, at, at)
    return path
  }
  file('课表.md', '上课记得带琴谱。', 10)
  file('一日行程.txt', '坐末班船回家。', 8)
  file('面试准备.txt', '练习一首夜曲。', 3)
  const config = {
    userHome,
    appFolders: [apps],
    home: join(userHome, 'Library', 'Axu'),
    projects: join(userHome, 'Projects'),
    plugins: join(userHome, 'Plugins'),
    backend: model ? 'api' : 'offline',
    key: model ? 'demo' : '',
  }
  const runtime = createRuntime(config, {
    read: async (_, url) => ({
      title: '公开页面',
      url,
      text: '产品动态',
      links: [{ title: '公开来源', url: 'https://example.org/' }],
    }),
    launch: async (file, args) => launches.push([file, args]),
    model: async (...args) => {
      requests.push(args)
      return model?.(...args) || '普通答复'
    },
  })
  const { db, harness } = runtime
  const wx = (text, options = {}) => harness.submit({ text, via: 'wx:owner', ...options })
  const call = createController(runtime)
  const mac = createMac({ ...runtime, s: db.space(1) })
  t.after(async () => {
    await runtime.close()
    rmSync(root, { recursive: true, force: true })
  })
  return { ...runtime, mac, wx, call, userHome, apps, downloads, launches, requests, file }
}

test('微信原话直接得到本机概况，列目录、翻页、点名、访达、应用启动不需要模型', async (t) => {
  const { wx, call, launches, requests, apps, downloads } = setup(t)
  const info = await wx('你能连到我的电脑上吗？看看都有什么')
  assert.match(info.body, /macOS.*内存/)
  assert.match(info.body, /磁盘.*剩/)
  assert.match(info.body, /2 个应用/)
  assert.doesNotMatch(info.body, /\/Users\/|\/private\/|searchLocal|无法访问/)
  const list = await wx('帮我列出下载文件夹里最近的两个文件')
  assert.deepEqual(
    list.meta.files.map((x) => x.name),
    ['课表.md', '一日行程.txt'],
  )
  assert.match((await wx('下一页')).body, /面试准备/)
  await wx('看看我的下载目录下有什么')
  assert.match((await wx('读一下第二个')).body, /末班船/)
  await wx('在访达里打开这个')
  assert.deepEqual(launches[0], ['/usr/bin/open', ['-R', join(downloads, '一日行程.txt')]])
  const open = await wx('请打开微信')
  assert.match(open.body, /WeChat/)
  assert.deepEqual(launches.at(-1), ['/usr/bin/open', [join(apps, 'WeChat.app')]])
  assert.match((await wx('电脑上安装了哪些软件？')).body, /Notes/)
  assert.equal(requests.length, 0)
  assert.equal((await call('state')).jobs.length, 0)
})

test('目录、打开和阅读都遵守本机开关，拒绝从聊天注入命令或路径', async (t) => {
  const { wx, call, mac, launches } = setup(t)
  await wx('打开微信; echo 1')
  await wx('如果我想打开微信，怎么办？')
  await wx('不要打开微信')
  assert.deepEqual(launches, [])
  await call('tool', { key: 'mac', enabled: false })
  assert.equal((await call('state')).system.mac, false)
  for (const q of [
    '你能连到我的电脑上吗？看看都有什么',
    '在访达中打开下载文件夹',
    '列出桌面上的文件',
    '打开微信',
  ])
    assert.match((await wx(q)).body, /本机访问已关闭/)
  await assert.rejects(mac.reveal('下载'), /关闭/)
  await assert.rejects(mac.read({ path: '~/Downloads/课表.md' }), /关闭/)
  await call('tool', { key: 'mac', enabled: true })
  assert.match((await wx('看看我电脑上都有什么')).body, /macOS/)
  assert.equal(launches.length, 0)
})

test('用真实文件验证查找、排序、截取、内容遮盖与项目边界', async (t) => {
  const { db, jobs, config, userHome, downloads, mac, file } = setup(t)
  const nested = join(downloads, '简历')
  mkdirSync(nested)
  file('简历/夏日 项目.md', '备注\npassword = NEVER_RETURN\n后记')
  const secret = file('.env', 'NEVER_RETURN')
  file('id_rsa', 'NEVER_RETURN')
  file('credentials.json', 'NEVER_RETURN')
  file('bin.txt', Buffer.from([0, 1, 3]))
  symlinkSync(secret, join(downloads, 'alias.md'))
  symlinkSync(join(userHome, 'Library'), join(downloads, 'link'))
  linkSync(secret, join(downloads, 'linked.txt'))
  const page = await mac.files({ folder: '下载', recursive: true, keyword: '项目' })
  assert.deepEqual(
    page.entries.map((f) => f.path),
    ['~/Downloads/简历/夏日 项目.md'],
  )
  const p = page.entries[0].path
  const text = await mac.read({ path: p })
  assert.match(text.text, /已隐藏/)
  assert.doesNotMatch(text.text, /NEVER_RETURN/)
  assert.deepEqual((await mac.read({ path: p, offset: 0, length: 2 })).text, '备注')
  const all = await mac.files({ folder: '~/Downloads', recursive: true })
  assert.doesNotMatch(JSON.stringify(all), /credentials|id_rsa|alias\.md|\.env|library\.sqlite/)
  for (const path of [
    '~/Downloads/../Library/Axu/library.sqlite',
    '/etc/hosts',
    '~/Downloads/.env',
    '~/Downloads/alias.md',
    '~/Downloads/linked.txt',
    '~/Downloads/bin.txt',
    '~/Downloads/link/Axu/library.sqlite',
    config.home,
    '~/Downloads/id_rsa',
    '~/Downloads/credentials.json',
  ]) {
    await assert.rejects(mac.read({ path }))
  }
  const other = join(userHome, 'Other')
  mkdirSync(other)
  writeFileSync(join(other, '行程.txt'), 'NOT_IN_SPACE')
  jobs.bind(db.space(2), other)
  const active = createMac({ s: db.space(1), db, jobs, config })
  await assert.rejects(active.read({ path: '~/Other/行程.txt' }))
  const project = createMac({ s: db.space(2), db, jobs, config })
  assert.match((await project.read({ path: '项目/行程.txt' })).text, /NOT_IN_SPACE/)
  jobs.bind(db.space(2), '')
  await assert.rejects(project.files({ folder: '项目' }), /改变/)
})

test('只把用户要求分析的文件片段交给对话模型，搜索结果按入口和话题隔离', async (t) => {
  const { wx, requests, db } = setup(t, async (_, sys, text, { tools }) => {
    if (text === '这份文件内容是什么？') {
      assert.match(sys, /一日行程/)
      const read = await tools.readFile.execute({ path: '~/Downloads/一日行程.txt' })
      assert.equal(read.text, '坐末班船回家。')
      return read.text
    }
    assert.doesNotMatch(sys, /课表\.md|一日行程|末班船/)
    return '普通回答'
  })
  await wx('看看下载里有哪些文件')
  assert.equal(requests.length, 0)
  await wx('读一下第二个')
  assert.equal(requests.length, 0)
  const reply = await wx('这份文件内容是什么？')
  assert.deepEqual(reply.meta.actions, ['阅读文件'])
  assert.equal(reply.meta.local, true)
  for (const options of [{ via: 'mac' }, { via: 'wx:another' }, { space: 2 }])
    await wx('第一个讲了什么？', options)
  await wx('单独问一下，查看我的下载文件夹')
  assert.equal(requests.at(-1)[3].tools, undefined)
  const current = db.space(1)
  const other = db.newThread(current)
  await wx('第一个讲了什么？', { thread: other.thread })
  assert.doesNotMatch(JSON.stringify(requests.at(-1)[3].history), /一日行程|课表\.md/)
})

test('文件查询和内容分析能一步接一步完成，关闭权限后同一轮不能再读', async (t) => {
  const { wx, call } = setup(t, async (_c, _sys, _input, { tools }) => {
    const { entries } = await tools.findFiles.execute({ folder: '下载', keyword: '课表' })
    assert.equal(entries.length, 1)
    const read = await tools.readFile.execute({ path: entries[0].path })
    assert.match(read.text, /琴谱/)
    assert.match((await tools.readFile.execute({ path: '~/Downloads/面试准备.txt' })).error, /指定/)
    assert.ok(tools.webSearch)
    assert.match((await tools.webSearch.execute({ query: read.text })).error, /搜索词|公开/)
    await call('tool', { key: 'mac', enabled: false })
    const blocked = await tools.readFile.execute({ path: entries[0].path, offset: 2 })
    assert.match(blocked.error, /关闭/)
    return read.text
  })
  const answer = await wx('从下载里找课表并读一下，告诉我上课要带什么')
  assert.match(answer.body, /琴谱/)
  assert.deepEqual(answer.meta.actions, ['查找文件', '阅读文件'])
})

test('文稿、目录与应用的明确查看不误送网页服务', async (t) => {
  const { wx, requests, launches } = setup(t, async () => '聊天')
  for (const text of [
    '在下载目录中都有什么文件？',
    '我的桌面上有些什么？',
    '帮我查一下电脑的配置',
    '你能看看我电脑上都安装了什么应用吗？',
  ]) {
    const result = await wx(text)
    assert.equal(result.meta.local, true, text + ' ' + result.body)
  }
  assert.equal(requests.length, 0)
  assert.deepEqual(launches, [])
})

test('带空格的文件、连续阅读、目录换绑和同名旧结果', async (t) => {
  const { wx, call, db, jobs, userHome, file, launches } = setup(t)
  file('旅行 计划.md', '手记。' + '等'.repeat(3500) + '海边的小花。')
  const first = await wx('读一下「~/Downloads/旅行 计划.md」')
  assert.match(first.body, /手记/)
  assert.doesNotMatch(first.body, /小花/)
  const next = await wx('接着读')
  assert.match(next.body, /小花/)
  assert.doesNotMatch(next.body, /手记/)
  const space = db.space(1)
  function bind(name) {
    const project = join(userHome, name)
    mkdirSync(project)
    writeFileSync(join(project, '说明.md'), name)
    jobs.bind(space, project)
  }
  bind('first')
  const result = await wx('看看项目目录下有哪些文件')
  assert.equal(result.meta.files[0].path, '项目/说明.md')
  bind('second')
  await assert.rejects(call('revealResult', { space: 1, id: result.message, index: 0 }), /变了/)
  await assert.rejects(call('revealResult', { space: 2, id: result.message, index: 0 }), /列表/)
  assert.match((await wx('读一下第一份')).body, /变了/)
  assert.equal(launches.length, 0)
  assert.match((await wx('看看项目目录下有哪些文件')).body, /说明.md/)
  assert.match((await wx('读一下第一份')).body, /second/)
})
test('不会把产品咨询当成本机应用或电脑配置问题', async (t) => {
  const { wx, launches } = setup(t, async (_c, _sys, text, { tools }) => {
    if (text.includes('联网')) await tools.readWeb.execute({ url: 'https://example.org/' })
    return '分析相关资料'
  })
  assert.equal((await wx('有哪些软件能帮我制作音乐？')).body, '分析相关资料')
  assert.equal((await wx('可以联网查一下 Mac 最近有什么更新？')).body, '分析相关资料')
  assert.match((await wx('我的电脑装了什么？')).body, /Notes/)
  assert.match((await wx('电脑里有啥文件')).body, /Downloads/)
  assert.deepEqual(launches, [])
})

test('追问第二份里要求带什么，不用再说读取，也不附上同目录其他文件名', async (t) => {
  const { wx, requests, launches, downloads, file } = setup(t, async (_c, sys, text, { tools }) => {
    assert.match(sys, /课表\.md/)
    assert.doesNotMatch(sys, /一日行程\.txt|面试准备\.txt|班会\.txt/)
    const content = await tools.readFile.execute({ path: '~/Downloads/课表.md' })
    return content.text
  })
  file('班会.txt', '班会已经结束。', 11)
  const list = await wx('下载里最近的三个文件是什么？')
  assert.equal(list.meta.files.length, 3)
  const answer = await wx('第二份里说下节课要带什么？')
  assert.match(answer.body, /带琴谱/)
  assert.deepEqual(answer.meta.actions, ['阅读文件'])
  await wx('在访达里显示这份文件。')
  assert.deepEqual(launches, [['/usr/bin/open', ['-R', join(downloads, '课表.md')]]])
  assert.equal(requests.length, 1)
})

test('普通表达也能用本机工具，不再要求用户说出“文件”“读取”等关键词', async (t) => {
  const { wx, call } = setup(t, async (_c, _sys, text, { tools }) => {
    if (!tools?.findFiles || !tools.readFile) return '没有查询能力'
    const result = await tools.findFiles.execute({ folder: '下载', keyword: '课表' })
    const source = await tools.readFile.execute({ path: result.entries[0].path })
    return source.text
  })
  const result = await wx('老师发的那张课表里，下次得带啥来着？')
  assert.match(result.body, /琴谱/)
  assert.deepEqual(result.meta.actions, ['查找文件', '阅读文件'])
  assert.equal((await call('state')).jobs.length, 0)
  await call('tool', { key: 'mac', enabled: false })
  assert.equal((await wx('老师发的那张课表里，下次得带啥来着？')).body, '没有查询能力')
})
