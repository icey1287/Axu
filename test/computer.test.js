import { test } from 'node:test'
import { createServer } from 'node:net'
import assert from 'node:assert/strict'
import { DatabaseSync } from 'node:sqlite'
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  realpathSync,
  readFileSync,
  rmSync,
  writeFileSync,
  renameSync,
  symlinkSync,
} from 'node:fs'
import { join } from 'node:path'
import { tmpdir } from 'node:os'
import { createRuntime } from '../server/runtime.js'
import { createWeixin } from '../server/weixin.js'
import { createController } from '../server/controller.js'

// The name, schema and data belong only to this disposable fixture.
function setup(t, model, dependencies = {}) {
  const root = realpathSync(mkdtempSync(join(tmpdir(), 'axu-computer-')))
  const home = join(root, 'home')
  const file = (path, data) => {
    const name = join(home, path)
    mkdirSync(join(name, '..'), { recursive: true })
    writeFileSync(name, data)
    return name
  }
  const source = file('Downloads/路演.txt', '星期五 14:00')
  const config = {
    userHome: home,
    home: join(home, 'Library/Application Support/Axu'),
    projects: join(home, 'Projects'),
    plugins: join(home, 'Plugins'),
    settingsFile: join(root, 'test.env'),
    backend: 'api',
    key: 'fake',
    router: '',
  }
  const sent = [],
    trashed = []
  const rt = createRuntime(config, {
    model: async (_c, sys, text, options) => model(text, options.tools, sys, options.history),
    runAgent: async () => assert.fail('日常操作不派工'),
    sendExternal: async (target) => sent.push(target),
    trash: async (path) => {
      trashed.push(path)
      renameSync(path, join(root, 'trashed'))
    },
    ...dependencies,
  })
  const call = createController(rt)
  t.after(async () => {
    await rt.close()
    rmSync(root, { recursive: true, force: true })
  })
  return {
    root,
    home,
    source,
    config,
    file,
    sent,
    trashed,
    ...rt,
    call,
    wx: (text, p = {}) => rt.harness.submit({ text, via: 'wx:owner', ...p }),
    mac: (text, space = 1) => call('chat', { text, space }),
  }
}

test('用户提到从未适配的应用，后台 Bash 自己定位数据、查看结构、聚合 SQLite 行并作答', async (t) => {
  const results = []
  const { home, wx, call } = setup(t, async (_text, tools) => {
    const run = async (command) => {
      const result = await tools.bash.execute({ command })
      results.push(result)
      return result.stdout
    }
    const file = (
      await run('find "$HOME/Library/Application Support/梧桐计时" -type f -name "*.db" | head -1')
    ).trim()
    const schema = await run('sqlite3 -readonly "' + file + '" ".schema"')
    if (!schema.includes('duration_minutes')) return '没找到表结构'
    return (
      '练习了 ' +
      (await run('sqlite3 -readonly "' + file + '" "select sum(duration_minutes) from sessions"')).trim() +
      ' 分钟。'
    )
  })
  const app = join(home, 'Library/Application Support/梧桐计时')
  mkdirSync(app, { recursive: true })
  const db = new DatabaseSync(join(app, 'samples.db'))
  db.exec('CREATE TABLE sessions(duration_minutes INTEGER); INSERT INTO sessions VALUES(17),(24),(10)')
  db.close()
  const result = await wx('能帮我看看 Mac 上梧桐计时保存的数据吗？把练琴的总时长算成分钟，休息时间别算。')
  assert.equal(results.length, 3, JSON.stringify(results) + result.body)
  assert.match(result.body, /51 分钟/)
  assert.deepEqual(result.meta.actions, ['运行终端'])
  assert.equal((await call('state')).jobs.length, 0)
  assert.doesNotMatch(JSON.stringify(result.meta), /select sum|CREATE TABLE|duration_minutes/)
})

const path = '~/Downloads/路演.txt'
function filesModel(text, tools) {
  if (text.includes('排期'))
    return tools.writeFile
      .execute({ path: '~/Documents/本周/排期.md', content: '# 下周排练' })
      .then((r) => r.error || '写好了 ' + r.path)
  if (text.includes('路演改到'))
    return tools.editFile
      .execute({ path, oldText: '14:00', newText: '16:00' })
      .then((r) => r.error || '已修改。')
  if (text.includes('替换'))
    return tools.writeFile.execute({ path, content: '下周改线上' }).then((r) => r.error || '已替换。')
  if (text.includes('删除')) return tools.deleteFile.execute({ path }).then((r) => r.error || '已删除。')
  return '没有别的事。'
}
test('直接新建文件和目录，改动已有内容先展示改动，再按刚才那一次执行', async (t) => {
  const { wx, home, source, call } = setup(t, filesModel)
  const response = await wx('在文稿里保存一份排期')
  assert.match(response.body, /排期\.md/)
  assert.equal(readFileSync(join(home, 'Documents/本周/排期.md'), 'utf8'), '# 下周排练')
  assert.deepEqual(response.meta.actions, ['新建文件'])
  assert.equal(response.meta.files[0].path, '~/Documents/本周/排期.md')
  const prompt = await wx('把路演改到四点')
  assert.match(prompt.body, /路演\.txt[\s\S]*14:00[\s\S]*16:00/)
  assert.doesNotMatch(prompt.body, /已修改|确认 \d+|\/确认/)
  assert.equal(readFileSync(source, 'utf8'), '星期五 14:00')
  const done = await wx('好')
  assert.match(done.body, /已更新/)
  assert.equal(readFileSync(source, 'utf8'), '星期五 16:00')
  assert.equal((await call('state')).jobs.length, 0)
  await wx('替换掉路演通知，改在线上')
  assert.match((await wx('别改了')).body, /没改|未更改|取消/)
  assert.equal(readFileSync(source, 'utf8'), '星期五 16:00')
})

test('删除走废纸篓，其他入口、话题、过时版本和重复确认都不能执行上一次请求', async (t) => {
  const { wx, mac, source, trashed } = setup(t, filesModel)
  const prompt = await wx('帮我删除那份路演通知')
  assert.match(prompt.body, /路演\.txt[\s\S]*废纸篓/)
  assert.ok(existsSync(source))
  await mac('好')
  await wx('是的', { space: 2 })
  await wx('好')
  assert.equal(trashed.length, 0)
  await wx('帮我删除那份路演通知')
  writeFileSync(source, '本人刚换过')
  const stale = await wx('好')
  assert.match(stale.body, /已变化|变了/)
  assert.equal(trashed.length, 0)
  assert.ok(existsSync(source))
  await wx('帮我删除那份路演通知')
  const done = await wx('确认删除')
  assert.match(done.body, /已.*废纸篓/)
  assert.ok(!existsSync(source))
  await wx('再试一次')
  assert.deepEqual(trashed, [source])
})

test('编辑时目标变化、目录被换成链接、开关关闭，都不会触碰原件', async (t) => {
  const { wx, file, source, root, home, call } = setup(t, filesModel)
  await wx('请替换那份路演通知')
  writeFileSync(source, '内容变了')
  assert.match((await wx('好')).body, /已变化|变了/)
  assert.equal(readFileSync(source, 'utf8'), '内容变了')
  await wx('请替换那份路演通知')
  await call('tool', { key: 'terminal', enabled: false })
  assert.match((await wx('好')).body, /关闭/)
  await call('tool', { key: 'terminal', enabled: true })
  assert.equal(readFileSync(source, 'utf8'), '内容变了')
  file('other/路演.txt', '另一份')
  await wx('请替换那份路演通知')
  renameSync(join(home, 'Downloads'), join(root, 'real'))
  symlinkSync(join(home, 'other'), join(home, 'Downloads'))
  await wx('确认覆盖')
  assert.equal(readFileSync(source, 'utf8'), '另一份')
  assert.equal(readFileSync(join(root, 'real/路演.txt'), 'utf8'), '内容变了')
})

test('邮件和 HTTPS 对外发送先展示目标和完整正文，取消、假收件人和重复回复均不发送', async (t) => {
  const { wx, mac, sent } = setup(t, async (text, tools) => {
    if (!text.includes('发给') && !text.includes('发到')) return '普通消息'
    const target = text.includes('换地址')
      ? 'wrong@example.org'
      : text.includes('https')
        ? 'https://example.org/inbox'
        : 'test@example.org'
    const r = await tools.sendMessage.execute({
      target,
      subject: '周末见',
      content: '排练改到了周六下午三点。',
    })
    return r.error || '已发送！'
  })
  const offer = await wx('发给 test@example.org 排练安排')
  assert.match(offer.body, /test@example.org[\s\S]*周末见[\s\S]*排练改到了周六下午三点/)
  assert.doesNotMatch(offer.body, /已发送/)
  assert.equal(sent.length, 0)
  await wx('先别发')
  assert.equal(sent.length, 0)
  await wx('发给 test@example.org 排练安排')
  await wx('发吧')
  assert.deepEqual(sent, [
    { target: 'test@example.org', subject: '周末见', content: '排练改到了周六下午三点。' },
  ])
  await wx('好')
  assert.equal(sent.length, 1)
  assert.match((await wx('发给 test@example.org 排练安排，但不要换地址')).body, /收件人|地址/)
  const msg = await mac('把这段话发到 https://example.org/inbox')
  assert.match(msg.body, /example\.org\/inbox[\s\S]*三点/)
  assert.equal(sent.length, 1)
  const result = await mac('确认发送')
  assert.match(result.body, /已发送/)
  assert.equal(sent.length, 2)
  assert.equal(sent.at(-1).target, 'https://example.org/inbox')
})

test('终端可以用临时文件和管道，不能直接改真文件、取凭据或改动别的项目', async (t) => {
  const checks = []
  const { home, file, source, wx, jobs, db, call } = setup(t, async (_text, tools) => {
    for (const command of [
      'cat "$HOME/.ssh/id_ed25519" "$HOME/.env" "$HOME/Library/Application Support/Axu/demo.txt" "$HOME/.codex/auth.json" "$HOME/.config/gh/hosts.yml" "$HOME/Projects/space-2/demo.txt"',
      'printf changed > "$HOME/Downloads/路演.txt"; rm "$HOME/Downloads/路演.txt"; echo "$AXU_API_KEY"',
      'printf "末班车\\n下一班\\n" | head -1 > "$TMPDIR/output.txt" && cat "$TMPDIR/output.txt"',
      '"$AXU_NODE" -e "console.log(6*7)"',
    ])
      checks.push(await tools.bash.execute({ command }))
    checks.push(await tools.copyFile.execute({ source: '$TMPDIR/output.txt', path: '~/Downloads/回家.txt' }))
    return '已处理'
  })
  for (const path of [
    '.ssh/id_ed25519',
    '.env',
    'Library/Application Support/Axu/demo.txt',
    '.codex/auth.json',
    '.config/gh/hosts.yml',
    'Projects/space-2/demo.txt',
  ])
    file(path, 'PRIVATE_NEVER_SHARE ' + path + '\n')
  const result = await wx('把最后一班车的信息放到回家这份文本里')
  assert.equal(checks.length, 5, result.body)
  assert.doesNotMatch(checks[0].stdout, /PRIVATE_NEVER_SHARE/)
  assert.equal(readFileSync(source, 'utf8'), '星期五 14:00')
  assert.ok(checks[1].exitCode !== 0 || checks[1].stderr.length > 0)
  assert.equal(checks[2].stdout, '末班车\n', JSON.stringify(checks[2]))
  assert.equal(checks[3].stdout, '42\n', JSON.stringify(checks[3]))
  assert.equal(readFileSync(join(home, 'Downloads/回家.txt'), 'utf8'), '末班车\n')
  assert.equal((await call('state')).system.terminal, true)
})

test('单问、禁用、网页内容都不能调用终端或要求写入；工具在同一轮关闭立即生效', async (t) => {
  let tools
  const { call, wx } = setup(t, async (_text, current) => {
    tools = current
    return '收到'
  })
  await wx('单独问一下，跑一段命令')
  assert.ok(!tools)
  await wx('日常的请求')
  assert.ok(tools.bash && tools.editFile)
  await call('tool', { key: 'terminal', enabled: false })
  assert.match((await tools.bash.execute({ command: 'echo x' })).error, /关闭/)
  await wx('帮我看点东西')
  assert.equal(tools.bash, undefined)
  assert.equal(tools.writeFile, undefined)
  assert.ok(tools.readFile)
  await call('tool', { key: 'terminal', enabled: true })
  await call('tool', { key: 'mac', enabled: false })
  await wx('再来一次')
  assert.equal(tools.bash, undefined)
})

test('新文件已经落盘时，后续模型限流仍回报准确路径，同一个工具请求不会重复执行', async (t) => {
  const { wx, home } = setup(t, async (_text, tools) => {
    const input = { path: '~/Documents/读书单.md', content: '# 午夜文库' }
    const a = await tools.writeFile.execute(input)
    const b = await tools.writeFile.execute(input)
    assert.deepEqual(a, b)
    throw Object.assign(Error('rate_limit'), { statusCode: 429 })
  })
  const result = await wx('帮我把书单存下来')
  assert.match(result.body, /已新建.*读书单\.md/)
  assert.match(result.body, /429/)
  assert.equal(readFileSync(join(home, 'Documents/读书单.md'), 'utf8'), '# 午夜文库')
})

test('模型只带回同一入口的终端结果摘要，追问可以保存该结果，但不能让网页接着读取', async (t) => {
  const prompts = []
  const { wx, mac, home } = setup(t, async (text, tools, sys, history) => {
    prompts.push(JSON.stringify([sys, history]))
    if (text === '上一批练习的时长是多少？') {
      const data = await tools.bash.execute({ command: 'echo RAW_LOCAL_QUERY' })
      return data.stdout.includes('RAW_LOCAL_QUERY') ? '三首曲子合起来练了 51 分钟。' : '没找到'
    }
    if (!history.some((m) => m.content.includes('51 分钟'))) return '没拿到恰当的上下文'
    assert.doesNotMatch(JSON.stringify(history), /RAW_LOCAL_QUERY/)
    assert.doesNotMatch(sys, /51 分钟/)
    await tools.writeFile.execute({ path: '~/Documents/练习.txt', content: '练琴 51 分钟' })
    return '已写好'
  })
  await wx('上一批练习的时长是多少？')
  const done = await wx('把刚才的结果存进文稿')
  assert.match(done.body, /已写好/)
  assert.equal(readFileSync(join(home, 'Documents/练习.txt'), 'utf8'), '练琴 51 分钟')
  await wx('上一批练习的时长是多少？')
  renameSync(join(home, 'Documents/练习.txt'), join(home, 'Documents/原文.txt'))
  prompts.length = 0
  const reply = await mac('把刚才的结果存进文稿')
  assert.ok(prompts.length)
  assert.doesNotMatch(prompts.join('\n'), /51 分钟|RAW_LOCAL_QUERY/)
  assert.equal(reply.meta.error, true)
  assert.ok(!existsSync(join(home, 'Documents/练习.txt')))
})

test('模型请求被临时限流后允许恢复，不重放已执行的工具', async (t) => {
  const { complete } = await import('../server/model.js')
  let calls = 0
  t.mock.method(globalThis, 'fetch', async () => {
    calls++
    if (calls <= 2)
      return Response.json(
        { error: { code: 'rate_limit', message: 'too many requests' } },
        { status: 429, headers: { 'retry-after': '1' } },
      )
    return Response.json({
      id: 'ok',
      created: 1,
      model: 'test',
      choices: [{ index: 0, finish_reason: 'stop', message: { role: 'assistant', content: '收到' } }],
    })
  })
  const answer = await complete(
    { backend: 'api', model: 'test', base: 'https://example.invalid/v1', key: 'test' },
    '测试',
    '收到',
  )
  assert.equal(answer, '收到')
  assert.equal(calls, 3)
})

test('微信问起应用里的对话时，模型自己用终端发现数据且不接触登录信息', async (t) => {
  let keys, system
  const observations = []
  const { wx, home, file, call } = setup(t, async (input, tools, sys) => {
    keys = Object.keys(tools)
    system = sys
    const run = async (command) => {
      const result = await tools.bash.execute({ command })
      observations.push(result)
      return result.stdout
    }
    await run('ls -A ~; ls -A ~/.codex')
    await run('sqlite3 -readonly ~/.codex/example.db ".schema"')
    await run('sqlite3 -readonly ~/.codex/example.db "select note from sample"')
    await run(
      'cat ~/.codex/auth.json ~/.codex/auth.json.bak ~/.codex/config.toml ~/.codex/.credentials.json ~/.codex/credentials ~/.codex/tokens.json ~/.codex/installation_id',
    )
    await run('head -1 ~/.codex/sessions/2026/events.jsonl')
    return '你会专门为练习调整指法和调性。'
  })
  const records = new DatabaseSync(file('.codex/example.db', ''))
  records.exec("create table sample(note text);insert into sample values ('练习降半音')")
  records.close()
  for (const name of [
    'auth.json',
    'auth.json.bak',
    'config.toml',
    '.credentials.json',
    'credentials',
    'tokens.json',
    'installation_id',
  ])
    file('.codex/' + name, 'PRIVATE_NEVER_SHARE\n')
  file('.codex/sessions/2026/events.jsonl', '{"type":"lesson"}\n')
  const answer = await wx('你可以查看一下近期 codex 的聊天记录，整理出一个大概的对我的印象')
  assert.ok(keys?.includes('bash'), answer.body)
  assert.ok(keys.every((key) => !/codex/i.test(key)))
  assert.doesNotMatch(system, /example[.]db|降半音|指法|移调|[.]codex/)
  assert.match(observations[0].stdout, /example\.db/)
  assert.match(observations[1].stdout, /sample/)
  assert.match(observations[2].stdout, /降半音/)
  assert.equal(observations[3].stdout, '', JSON.stringify(observations[3]))
  assert.match(observations[4].stdout, /lesson/, JSON.stringify(observations[4]))
  assert.deepEqual(answer.meta.actions, ['运行终端'])
  assert.equal((await call('state')).jobs.length, 0)
  assert.doesNotMatch(JSON.stringify(answer), /PRIVATE_NEVER_SHARE|example[.]db/)
})

test('刚保存的文件直接请求删除会生成真实预览，改段落不能误判为删文件', async (t) => {
  const { wx, home, trashed } = setup(t, filesModel)
  await wx('在文稿里保存一份排期')
  const path = join(home, 'Documents/本周/排期.md')
  const ask = await wx('删掉这份排期')
  assert.equal(ask.meta.confirmation, 'delete', ask.body)
  assert.ok(existsSync(path))
  assert.match((await wx('先别删了')).body, /取消/)
  await wx('在文稿里保存一份排期')
  await wx('好')
  const edit = await wx('删掉这份排期里的第一段')
  assert.notEqual(edit.meta.confirmation, 'delete')
  assert.deepEqual(trashed, [])
})

test('终端不能通过网络发送数据，取消会停止整组子进程并清理临时目录', async (t) => {
  let connections = 0
  const server = createServer((socket) => {
    connections++
    socket.destroy()
  })
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve))
  t.after(() => server.close())
  const parent = new AbortController()
  const checks = []
  const { wx } = setup(t, async (text, tools) => {
    checks.push(
      await tools.bash.execute({
        command:
          'curl --noproxy "*" --silent --max-time 2 --data "demo" http://127.0.0.1:' +
          server.address().port +
          '/',
      }),
    )
    checks.push(await tools.bash.execute({ command: 'echo "$TMPDIR"' }))
    setTimeout(() => parent.abort(), 120)
    await tools.bash.execute({ command: 'sleep 10 | cat' })
    return '没有停止'
  })
  const start = Date.now()
  const result = await wx('运行终端自检', { signal: parent.signal }).catch((e) => e)
  assert.equal(connections, 0)
  assert.notEqual(checks[0]?.exitCode, 0)
  assert.ok(checks[1]?.stdout.includes('axu-shell-'))
  assert.ok(!existsSync(checks[1].stdout.trim()))
  assert.ok(Date.now() - start < 3500, JSON.stringify(result))
})

test('微信收发队列只让本人确认刚才的修改，去重后可接着取消删除', async (t) => {
  const { db, config, harness, source, trashed } = setup(t, filesModel)
  const replies = []
  db.pref('wx.account', { user: 'owner', bot: 'bot', token: 'test', base: 'https://ilinkai.weixin.qq.com' })
  const wx = createWeixin({
    db,
    config,
    submit: harness.submit,
    api: async ({ endpoint, body, signal }) => {
      if (endpoint === 'getupdates')
        return new Promise((_, reject) =>
          signal.addEventListener('abort', () => reject(Error()), { once: true }),
        )
      assert.equal(endpoint, 'sendmessage')
      assert.equal(body.msg.to_user_id, 'owner')
      replies.push(body.msg.item_list[0].text_item.text)
    },
  })
  wx.start()
  t.after(() => wx.close())
  const send = async (text, id, who = 'owner') => {
    const msg = {
      from_user_id: who,
      to_user_id: 'bot',
      context_token: 'test',
      message_id: String(id),
      message_type: 1,
      item_list: [{ type: 1, text_item: { text } }],
    }
    await wx.receive({ msgs: [msg, msg] })
    await wx.flush()
  }
  await send('把路演改到下午四点', 101)
  await send('好', 102, 'stranger')
  assert.equal(replies.length, 1)
  assert.match(replies[0], /14:00[\s\S]*16:00/)
  assert.equal(readFileSync(source, 'utf8'), '星期五 14:00')
  await send('好', 103)
  await send('删掉这份路演', 104)
  await send('先别删了', 105)
  assert.equal(replies.length, 4)
  assert.match(replies[1], /已更新/)
  assert.match(replies[2], /路演\.txt.*废纸篓/)
  assert.match(replies[3], /取消/)
  assert.doesNotMatch(replies.join(''), /\/确认|[0-9a-f]{12}|axu_tool|deleteFile/)
  assert.deepEqual(trashed, [])
  assert.equal(readFileSync(source, 'utf8'), '星期五 16:00')
})
