import test from 'node:test'
import assert from 'node:assert/strict'
import { join } from 'node:path'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { createRuntime } from '../server/runtime.js'
import { createWeixin } from '../server/weixin.js'
import { createController } from '../server/controller.js'
import { codexLibrary, pianoThreads } from './fixtures/codex-history.mjs'

const question = '你可以查看一下近期 codex 的聊天记录，整理出一个大概的对我的印象'
function application(
  t,
  threads = pianoThreads,
  explain = (_sys, input) => (input.includes('降半音') ? '你喜欢把练琴问题拆开处理。' : '普通对话。'),
) {
  const root = mkdtempSync(join(tmpdir(), 'axu-review-'))
  if (threads) codexLibrary(root, threads)
  const requests = []
  const config = {
    home: join(root, 'Axu'),
    userHome: root,
    projects: join(root, 'projects'),
    plugins: join(root, 'plugins'),
    settingsFile: join(root, '.env'),
    backend: explain ? 'api' : 'offline',
    key: explain ? 'fake' : '',
  }
  const runtime = createRuntime(config, {
    runAgent: async () => assert.fail('查询不会启动 Desktop'),
    read: async (_config, url) => ({ url, title: '查询结果', text: '公开页面', links: [] }),
    model: async (c, sys, input, options) => {
      requests.push({ sys, input, tools: options.tools, history: options.history })
      return explain(sys, input, options)
    },
  })
  const call = createController(runtime)
  t.after(async () => {
    await runtime.close()
    rmSync(root, { recursive: true, force: true })
  })
  return {
    ...runtime,
    requests,
    call,
    mac: (text, space = 1) => call('chat', { text, space }),
    wx: (text, p = {}) => runtime.harness.submit({ via: 'wx:owner', text, ...p }),
  }
}

test('只看近期本人对话，列标题不调用模型，按显示顺序追问并附真实出处', async (t) => {
  const { requests, wx, call } = application(t, [
    { name: '自动提醒', kind: 'automation', turns: ['NEVER_INCLUDE'] },
    { name: '子任务', source: 'subagent', turns: ['NEVER_INCLUDE'] },
    { name: '已归档', archived: true, turns: ['NEVER_INCLUDE'] },
    { name: '代办', originator: 'axu_desktop', turns: ['NEVER_INCLUDE'] },
    ...pianoThreads,
    { name: '多年前', at: Date.now() - 100 * 86400000, turns: ['NEVER_INCLUDE'] },
  ])
  const list = await wx('帮我找找最近的 Codex 聊天记录')
  assert.match(list.body, /1\. .*标指法[\s\S]*2\. .*移调/)
  assert.doesNotMatch(list.body, /子任务|已归档|自动提醒|代办|多年前|019abffe/)
  assert.equal(requests.length, 0)
  const reply = await wx('第二段主要说了什么？')
  assert.deepEqual(
    reply.meta.codex.map((x) => x.title),
    ['移调'],
  )
  assert.match(requests[0].input, /降半音给我练习/)
  assert.doesNotMatch(requests[0].input, /左右手|NEVER_INCLUDE/)
  assert.equal(requests[0].tools, undefined)
  assert.match(reply.body, /1 段 Codex/)
  assert.equal((await call('state')).jobs.length, 0)
})

test('只按用户问题选择日期与主题，区分用户发言和 Codex 的最终回复', async (t) => {
  const yesterday = new Date()
  yesterday.setDate(yesterday.getDate() - 1)
  yesterday.setHours(12, 0, 0, 0)
  const { mac, wx, requests } = application(t, [
    {
      name: '慢练',
      at: +yesterday,
      turns: [
        '昨天排练钢琴二重奏，怎么分配声部？',
        { type: 'agentMessage', phase: 'commentary', text: 'NEVER_INCLUDE' },
        { type: 'agentMessage', phase: 'final_answer', text: '先分开练分解和弦，再交换。' },
      ],
    },
    { name: '海岛', at: +yesterday, turns: ['想出海。'] },
    { name: '钢琴课', at: +yesterday - day, turns: ['上课前先热身。'] },
  ])
  const res = await mac('帮我总结昨天和 Codex 关于「钢琴」的对话，看看它怎么回复的')
  assert.deepEqual(
    res.meta.codex.map((r) => r.title),
    ['慢练'],
  )
  assert.match(requests[0].input, /钢琴二重奏/)
  assert.match(requests[0].input, /先分开练分解和弦/)
  assert.doesNotMatch(requests[0].input, /NEVER_INCLUDE|想出海|先热身/)
  const list = await wx('找找最近三天 Codex 里关于钢琴的记录')
  assert.match(list.body, /慢练/)
  assert.match(list.body, /钢琴课/)
  assert.doesNotMatch(list.body, /海岛/)
})
const day = 86400000

test('Codex 对话开关独立生效，关闭后、单问、换入口或另开话题不带出之前的资料', async (t) => {
  const { call, wx, mac, requests } = application(t)
  assert.equal((await call('state')).system.codexHistory, true)
  await wx(question)
  assert.equal(requests.length, 1)
  for (const run of [
    () => mac('第二段主要说了什么？'),
    () => wx('详细说说', { via: 'wx:someone' }),
    () => wx('举两个例子', { space: 2 }),
    () => wx('单独问一下，' + question),
    () => wx('换个话题，你知道怎么慢练吗？'),
  ]) {
    await run()
    assert.doesNotMatch(
      JSON.stringify(requests.at(-1)),
      /你喜欢把练琴问题拆开处理|标指法|移调|左右手分开|降半音/,
    )
  }
  await call('tool', { key: 'codexHistory', enabled: false })
  assert.equal((await call('state')).system.codexHistory, false)
  const count = requests.length
  assert.match((await wx(question)).body, /已关闭.*设置.*系统工具/)
  assert.equal(requests.length, count)
  await call('tool', { key: 'codexHistory', enabled: true })
  const result = await mac(question)
  assert.equal(result.meta.codex.length, 2)
})

test('提到功能、明确拒绝、请求开发与查看本人历史是四种不同的事', async (t) => {
  const { mac, requests, call } = application(t)
  for (const text of [
    'Codex 的聊天记录保存在哪里？',
    '介绍一下 Codex 的对话历史功能',
    '帮我联网查一下 Codex 聊天记录怎么导出',
    '别访问我的 Codex 对话，先告诉我怎么找',
    '我不想让你读 Codex 里的记录',
  ]) {
    const result = await mac(text)
    assert.equal(result.meta.codex, undefined, text)
    assert.equal(result.meta.job, undefined, text)
  }
  assert.doesNotMatch(JSON.stringify(requests), /左右手|降半音|标指法/)
  const task = await mac('让 Codex 帮我开发一个聊天记录整理程序')
  assert.ok(task.meta.job)
  assert.equal((await call('state')).jobs[0].status, 'pending')
  const newApp = await mac('帮我写一个整理 Codex 聊天记录的程序')
  assert.ok(newApp.meta.job)
  const mine = await mac('Codex 上我这两天主要在折腾啥？')
  assert.match(mine.body, /你喜欢把练琴/)
  assert.deepEqual(mine.meta.actions, ['读取 Codex 对话'])
})

test('读取个人印象只交给当前模型小段本人的话，凭据、附件、代码块和其他工作区的信息不会被发出', async (t) => {
  const { requests, wx } = application(t, [
    {
      name: '练习反馈',
      turns: [
        '我喜欢先把伴奏单独拿出来练。',
        'API Key 是：PRIVATE_TOKEN_DO_NOT_EXPOSE\n邮箱 name@domain.invalid，账号 13800138000',
        '# Files mentioned by the user:\n/Users/example/Downloads/secret_name.pdf\n## My request:\n要能随时切换分谱。\n<image name="[Image #1]" path="secret_image"></image>',
        'Bearer ABCDEFGHzz1111\n' + '\x60\x60\x60js\nconst value = "PRIVATE_SOURCE"\n\x60\x60\x60',
        { type: 'agentMessage', phase: 'final_answer', text: 'OTHER_ANSWER' },
        { type: 'commandExecution', aggregatedOutput: 'OTHER_OUTPUT' },
      ],
    },
  ])
  await wx('记住我喜欢草莓')
  const answer = await wx(question)
  assert.match(requests[0].input, /伴奏单独/)
  assert.match(requests[0].input, /切换分谱/)
  assert.doesNotMatch(
    JSON.stringify(requests[0]),
    /PRIVATE_TOKEN|domain\.invalid|13800138000|secret_name|secret_image|ABCDEFG|PRIVATE_SOURCE|OTHER_ANSWER|OTHER_OUTPUT|草莓/,
  )
  assert.doesNotMatch(JSON.stringify(answer.meta), /伴奏单独|切换分谱/)
})

test('追问会延续这次分析的主题，说明只在本地看时能直接看到原话且不请求模型', async (t) => {
  const { wx, requests } = application(t)
  await wx(question)
  const continued = await wx('举几个例子，具体说说')
  assert.match(continued.body, /Codex/)
  assert.match(JSON.stringify(requests[1]), /对我的印象/)
  const local = await wx('只在本地看，给我最近两段 Codex 对话里的原话')
  assert.match(local.body, /左右手分开标出指法/)
  assert.match(local.body, /降半音给我练习/)
  assert.equal(requests.length, 2)
})

test('微信收发完整链路只回复绑定用户一次，带上参考范围，正文不含对话编号和中间步骤', async (t) => {
  const { db, config, harness, requests } = application(t)
  const sent = []
  db.pref('wx.account', { user: 'owner', bot: 'bot', token: 'test', base: 'https://ilinkai.weixin.qq.com' })
  const wx = createWeixin({
    db,
    config,
    submit: harness.submit,
    api: async ({ endpoint, signal, body }) => {
      if (endpoint === 'getupdates')
        return new Promise((_, reject) =>
          signal.addEventListener('abort', () => reject(Error()), { once: true }),
        )
      sent.push(body.msg)
    },
  })
  wx.start()
  try {
    const msg = {
      from_user_id: 'owner',
      to_user_id: 'bot',
      context_token: 'test',
      message_id: '111111',
      message_type: 1,
      item_list: [{ type: 1, text_item: { text: question } }],
    }
    await wx.receive({ msgs: [{ ...msg, from_user_id: 'other' }, msg, msg] })
    await wx.flush()
    assert.equal(requests.length, 1)
    assert.equal(sent.length, 1)
    assert.equal(sent[0].to_user_id, 'owner')
    const body = sent[0].item_list[0].text_item.text
    assert.match(body, /练琴问题拆开处理/)
    assert.match(body, /2 段 Codex 对话里你的 2 条发言/)
    assert.doesNotMatch(body, /019abffe|NEVER_INCLUDE|正在查找|axu_tool/)
  } finally {
    wx.close()
  }
})

test('按标题和上次范围追问，换个话题或只想了解产品时不会再读历史', async (t) => {
  const { wx, requests } = application(t)
  await wx('列出 Codex 最近的对话')
  assert.match((await wx('移调那次的原话呢？')).body, /降半音/)
  assert.equal(requests.length, 0)
  await wx('列出 Codex 最近的对话')
  const unrelated = await wx('这几天准备出门，我该带什么？')
  assert.equal(unrelated.meta.codex, undefined)
  assert.doesNotMatch(JSON.stringify(requests.at(-1)), /左右手|降半音|标指法/)
  await wx(question)
  assert.equal((await wx('刚才忘了说，明天会下雨吗？')).meta.codex, undefined)
  const info = await wx('Codex 的聊天记录怎么删除？')
  assert.equal(info.meta.codex, undefined)
})

test('缺少索引、没有记录和模型不可用时，分别说明实际情况', async (t) => {
  const empty = application(t, [])
  assert.match((await empty.wx(question)).body, /没有找到.*发言/)
  const missing = application(t, null)
  assert.match((await missing.wx(question)).body, /没有找到.*索引/)
  const offline = application(t, pianoThreads, null)
  const reply = await offline.mac(question)
  assert.match(reply.body, /离线/)
  assert.match(reply.body, /降半音/)
  assert.equal(offline.requests.length, 0)
})

test('模型限流时可以看原话，也可以让阿序重新分析同一组记录', async (t) => {
  let attempts = 0
  const { wx, requests } = application(t, pianoThreads, () => {
    if (++attempts === 1) throw Object.assign(Error('rate_limit'), { statusCode: 429 })
    return '你把一件大事拆成了小练习。'
  })
  const first = await wx(question)
  assert.match(first.body, /429/)
  assert.match(first.body, /标指法/)
  const quote = await wx('先给我看原话')
  assert.match(quote.body, /降半音/)
  assert.equal(requests.length, 1)
  const { mac, requests: retry } = application(t, pianoThreads, (_sys, _input) => {
    if (++attempts === 2) throw Object.assign(Error('rate_limit'), { statusCode: 429 })
    return '你把一件大事拆成了小练习。'
  })
  const failed = await mac(question)
  const next = await mac('再试一次')
  assert.deepEqual(next.meta.codex, failed.meta.codex)
  assert.match(next.body, /小练习/)
  assert.match(retry[1].input, /对我的印象/)
  assert.doesNotMatch(retry[1].sys, /降半音|分开标出指法/)
  assert.match(retry[1].input, /分开标出指法/)
})

test('只在本地查看也适用于同一批对话的追问，要求分析时可明确改用模型', async (t) => {
  const { wx, requests } = application(t)
  await wx('只在本地看，找出最近几次 Codex 聊天')
  const next = await wx('第二段呢')
  assert.match(next.body, /降半音/)
  assert.equal(requests.length, 0)
  const analyze = await wx('用模型分析一下这段对话')
  assert.match(analyze.body, /练琴问题拆开/)
  assert.equal(requests.length, 1)
})

test('没有固定问法时模型也能按需在 Codex 里找资料，工具不会把对话编号传给模型', async (t) => {
  const { wx, call, requests } = application(t, pianoThreads, async (_sys, text, { tools }) => {
    if (text.includes('移调的要求')) {
      const data = await tools.readCodexHistory.execute({ keyword: '移调' })
      assert.doesNotMatch(JSON.stringify(data), /019abffe|NEVER_INCLUDE|分开标出/)
      return JSON.stringify(data).includes('降半音') ? '你当时要降半音。' : '没查到。'
    }
    return '普通问答'
  })
  const result = await wx('还记得我在 Codex 里提的那个移调的要求吗？')
  assert.match(result.body, /当时要降半音/)
  assert.deepEqual(result.meta.actions, ['读取 Codex 对话'])
  assert.deepEqual(
    result.meta.codex.map((c) => c.title),
    ['移调'],
  )
  const quotes = await wx('让我看一下那段的原话')
  assert.match(quotes.body, /降半音给我练习/)
  for (const text of [
    'Codex 怎么安装？',
    '不许读我在 Codex 里的东西',
    '分析一下我的习惯',
    'Codex 最近做了什么更新？',
  ]) {
    const answer = await wx(text)
    assert.equal(answer.meta.codex, undefined, text)
    assert.equal(requests.at(-1).tools?.readCodexHistory, undefined, text)
  }
  await call('tool', { key: 'codexHistory', enabled: false })
  await wx('还记得我在 Codex 里提的那个要求吗？')
  assert.equal(requests.at(-1).tools?.readCodexHistory, undefined)
})

test('明确要求不调用模型时按本地读取，普通产品问题和新建对话不会自动调阅本机索引', async (t) => {
  const { wx, requests } = application(t)
  for (const prompt of [
    '不要用模型，给我看最近的 Codex 聊天记录',
    '只在本机查看 Codex 最近的对话',
    '请别把我的 Codex 聊天发给模型，能先看下原文吗？',
  ]) {
    const local = await wx(prompt)
    assert.match(local.body, /左右手分开|标指法/, prompt)
    assert.equal(requests.length, 0)
  }
  for (const prompt of [
    '新建一个 Codex 对话',
    'Codex 的对话历史是怎么工作的？',
    '你对 Codex 的印象怎么样？',
    '我不想再翻我的 Codex 记录了',
  ]) {
    assert.equal((await wx(prompt)).meta.codex, undefined, prompt)
  }
})
