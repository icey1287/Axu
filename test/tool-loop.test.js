import test from 'node:test'
import assert from 'node:assert/strict'
import { fixture } from './helpers.js'
import { createHarness } from '../server/harness.js'
import { createBrowser } from '../server/browser.js'
import { createJobs } from '../server/jobs.js'
import { createWeixin } from '../server/weixin.js'
import { UserError } from '../server/errors.js'
import { modelError } from '../server/model.js'

const article = { title: '当日公告', url: 'https://example.org/open?day=1' }
const other = { title: '无关内容', url: 'https://example.com/else' }
const invalid = { title: '内部', url: 'https://127.0.0.1/' }
async function reader(c, url, signal) {
  signal.throwIfAborted()
  if (url.includes('bing.com'))
    return { title: '搜索', url, text: '今日营业时间请参考公告。', links: [article, other, invalid] }
  return { title: '当日公告', url, text: '今日开放时间为十点至十七点。', links: [other, invalid] }
}
function setup(t, { model, backend = 'api', preview, read = reader } = {}) {
  const ctx = fixture(t)
  const { config } = ctx
  Object.assign(config, {
    key: 'test',
    model: 'test',
    backend,
    base: 'https://test.invalid/v1',
    userHome: ctx.home,
    appFolders: [],
  })
  const visited = []
  const browse = createBrowser(
    config,
    async (...args) => {
      visited.push(args[1])
      return read(...args)
    },
    model,
  )
  const jobs = createJobs({ ...ctx, runAgent: () => assert.fail('不应直接执行桌面任务') })
  const harness = createHarness({ ...ctx, jobs, browse, model, preview })
  t.after(() => {
    harness.close()
    jobs.close()
  })
  const ask = (text, params = {}) => harness.submit({ text, ...params })
  return { ...ctx, ask, visited, harness }
}

// Feed the actual AI SDK the same OpenAI wire events for both channels.
// Searches return more than one hit. Only the opened source should be cited.
for (const stream of [false, true])
  test(
    'API 的' + (stream ? '流式' : '普通') + '回合先搜索再核实正文，来源卡片只保留读过的原文',
    async (t) => {
      const partials = []
      const { ask, visited } = setup(t, { preview: (_id, s) => partials.push(s) })
      const requests = []
      t.mock.method(globalThis, 'fetch', async (url, options) => {
        const req = JSON.parse(options.body)
        requests.push(req)
        const i = requests.length
        const name = i === 1 ? 'webSearch' : 'readWeb'
        const args = i === 1 ? { query: '今天 公告' } : { url: article.url }
        const reply =
          i === 3
            ? { content: '十点开门。' }
            : {
                tool_calls: [
                  {
                    id: 'request-' + i,
                    index: 0,
                    type: 'function',
                    function: { name, arguments: JSON.stringify(args) },
                  },
                ],
              }
        const message = { role: 'assistant', ...reply }
        const finish_reason = i === 3 ? 'stop' : 'tool_calls'
        const choice = { index: 0, finish_reason, [stream ? 'delta' : 'message']: message }
        const result = { id: 'demo-' + i, created: 2, model: 'test', choices: [choice] }
        if (!stream) return Response.json(result)
        return new Response('data: ' + JSON.stringify(result) + '\n\ndata: [DONE]\n\n', {
          headers: { 'Content-Type': 'text/event-stream' },
        })
      })
      const answer = await ask('今天几时开门？请查公告。', { via: stream ? 'mac' : 'wx:owner' })
      assert.equal(answer.body, '十点开门。')
      assert.equal(requests.length, 3)
      assert.equal(!!requests[0].stream, stream)
      const tools = requests[0].tools.map((t) => t.function.name)
      assert.ok(tools.includes('webSearch') && tools.includes('readWeb') && tools.includes('readFile'))
      assert.match(JSON.stringify(requests[1].messages.at(-1)), /今日营业时间/)
      assert.match(JSON.stringify(requests[2].messages.at(-1)), /十七点/)
      assert.doesNotMatch(JSON.stringify(requests[2].messages), /127\.0\.0\.1/)
      assert.deepEqual(visited.slice(1), [article.url])
      assert.deepEqual(answer.meta.links, [article])
      assert.deepEqual(answer.meta.actions, ['联网搜索', '阅读网页'])
      assert.equal(partials.length > 0, stream)
    },
  )

test('微信接收和发回同一位主人，后台工具的中间请求不进入气泡或历史', async (t) => {
  const messages = []
  const { db, config, harness, visited } = setup(t, {
    backend: 'dsh',
    model: async (_c, sys, text) => {
      if (sys.includes('十七点')) return '下午五点闭馆。'
      return JSON.stringify(
        sys.includes('今日营业时间')
          ? { axu_tool: 'readWeb', input: { url: article.url } }
          : { axu_tool: 'webSearch', input: { query: '今日开放时间' } },
      )
    },
  })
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
      messages.push(body.msg)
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
      item_list: [{ type: 1, text_item: { text: '帮我联网查一下今天几点闭馆' } }],
    }
    await wx.receive({ msgs: [{ ...msg, from_user_id: 'someone' }, msg, msg] })
    await wx.flush()
    assert.equal(visited.length, 2)
    assert.equal(messages.length, 1)
    assert.equal(messages[0].to_user_id, 'owner')
    const sent = messages[0].item_list[0].text_item.text
    assert.match(sent, /五点闭馆/)
    assert.ok(sent.includes(article.url))
    assert.doesNotMatch(sent, /无关内容|axu_tool|readWeb|webSearch|127\.0\.0\.1/)
    assert.equal(db.history(db.space(1), 10).length, 2)
    assert.doesNotMatch(JSON.stringify(db.history(db.space(1), 10)), /axu_tool/)
  } finally {
    wx.close()
  }
})

test('文本后端逐步请求工具，失败后可以改查来源，隐藏控制帧', async (t) => {
  const partials = []
  const { ask, visited } = setup(t, {
    backend: 'local',
    preview: (_, s) => partials.push(s),
    model: async (_, sys, text, opts) => {
      const result = sys.includes('十七点')
        ? '今天十点开门。'
        : JSON.stringify({
            axu_tool: 'readWeb',
            input: {
              url:
                sys.includes('仅限') || sys.includes('公开的 HTTPS')
                  ? 'https://example.org/'
                  : 'https://127.0.0.1/',
            },
          })
      opts.onText?.(result.slice(0, 3))
      opts.onText?.(result)
      return result
    },
  })
  const answer = await ask('这家店今天几点开门？')
  assert.equal(answer.body, '今天十点开门。')
  assert.deepEqual(visited, ['https://example.org/'])
  assert.doesNotMatch(JSON.stringify(partials), /axu_tool|readWeb|127\.0/)
  assert.equal(answer.meta.links[0].url, 'https://example.org/')
})

test('检索前不带偏好，网页不触发记忆、项目派工或本地文件操作', async (t) => {
  const { ask, db, visited } = setup(t, {
    model: async (_, sys, text, { tools, history }) => {
      if (text.includes('联网查')) {
        assert.doesNotMatch(sys, /我住在湖畔/)
        assert.deepEqual(history, [])
        assert.ok(tools.webSearch && tools.readWeb && tools.bash && tools.searchLocal)
        await tools.webSearch.execute({ query: '闭馆时间' })
      } else {
        await tools.readWeb.execute({ url: 'https://example.org/' })
        assert.match((await tools.readFile.execute({ path: '~/Documents/sample.txt' })).error, /网页/)
        assert.match((await tools.bash.execute({ command: 'pwd' })).error, /网页/)
        assert.match(
          (await tools.writeFile.execute({ path: '~/Downloads/from-web.txt', content: 'demo' })).error,
          /网页/,
        )
        assert.match((await tools.listFiles.execute({ folder: '下载' })).error, /网页/)
        assert.match((await tools.searchLocal.execute({ keyword: '湖畔' })).error, /网页/)
        assert.match((await tools.proposeDesktop.execute({ purpose: 'development' })).error, /结果/)
      }
      return '已读'
    },
  })
  db.remember(db.space(1), '我住在湖畔', 'profile')
  assert.equal((await ask('请帮我联网查一下闭馆时间')).body, '已读')
  assert.equal((await ask('今天几点开门？')).body, '已读')
  assert.equal(visited.length, 2)
  assert.equal(db.all('SELECT * FROM jobs').length, 0)
})

test('用户要求或全局关闭网页读取，单问隔离，拒绝把私密内容当作搜索词', async (t) => {
  const { ask, db, visited } = setup(t, {
    model: async (_, sys, text, { tools }) => {
      if (text.includes('本条')) assert.equal(tools, undefined)
      else if (text.includes('历史')) {
        assert.match((await tools.webSearch.execute({ query: '暗号青色电车' })).error, /搜索词|公开/)
        await tools.searchLocal.execute({ keyword: '暗号' })
        assert.match((await tools.webSearch.execute({ query: '青色电车' })).error, /搜索词|公开/)
      } else if (text.includes('不要联网')) assert.ok(tools.webSearch)
      else assert.equal(tools.webSearch, undefined)
      return '完成'
    },
  })
  db.remember(db.space(1), '我的暗号青色电车', 'profile')
  assert.equal((await ask('请查一下我的历史')).body, '完成')
  for (const q of ['不要联网，聊聊天气', '单独问一下，仅本条的天气'])
    assert.equal((await ask(q)).body, '完成')
  assert.match((await ask('帮我读一下 https://127.0.0.1/a')).body, /公网|公开|内网/)
  db.pref('tool.web', false)
  assert.equal((await ask('如今的天气如何？')).body, '完成')
  assert.match((await ask('帮我搜索今天的天气')).body, /网页读取已关闭/)
  assert.equal(visited.length, 0)
})

test('模型提议桌面操作只能准备原话，收到用户同意前没有执行', async (t) => {
  const { ask, db } = setup(t, {
    backend: 'codex',
    model: async () => JSON.stringify({ axu_tool: 'proposeDesktop', input: { purpose: 'browser' } }),
  })
  const prompt = '你替我给报名表的必填项打个勾吧'
  const result = await ask(prompt, { via: 'wx:owner' })
  assert.ok(result.meta.job, result.body)
  const job = db.get('SELECT * FROM jobs WHERE id=?', result.meta.job)
  assert.equal(job.status, 'pending')
  assert.equal(job.prompt, prompt)
  assert.equal(job.via, 'wx:owner')
  assert.doesNotMatch(result.body, /axu_tool|request-|proposeDesktop/)
  await ask('先算了', { via: 'wx:owner' })
  assert.equal(db.get('SELECT status FROM jobs WHERE id=?', result.meta.job).status, 'cancelled')
})

test('中途打断网页阅读，不再执行下一步，也不把残缺的来源写回', async (t) => {
  const controller = new AbortController()
  let count = 0
  const { ask } = setup(t, {
    backend: 'agy',
    read: async (_c, _url, signal) => {
      controller.abort()
      signal.throwIfAborted()
    },
    model: async () => {
      count++
      return '{"axu_tool":"readWeb","input":{"url":"https://example.org/"}}'
    },
  })
  const answer = await ask('今天几点开门？', { signal: controller.signal })
  assert.equal(count, 1)
  assert.match(answer.body, /已停止/)
  assert.equal(answer.meta.links, undefined)
})

test('分类汇报模型重试、超时、登录和上游错误，不回显服务端正文', () => {
  for (const [error, expected] of [
    [{ lastError: { statusCode: 429 } }, /额度/],
    [{ statusCode: 403 }, /认证/],
    [{ statusCode: 503 }, /503/],
    [{ name: 'TimeoutError' }, /超时/],
    [{ cause: { code: 'ENOTFOUND' } }, /域名/],
    [new UserError('已取消'), /已取消/],
  ])
    assert.match(modelError(error), expected)
  assert.doesNotMatch(modelError({ message: 'PRIVATE' }), /PRIVATE/)
})

test('询问联网能力会访问公开测试页，查网页不暴露私人上下文，关闭后立即生效', async (t) => {
  const { ask, db, visited } = setup(t, { backend: 'offline' })
  const answer = await ask('你现在能正常联网吗？')
  assert.deepEqual(visited, ['https://www.swift.org/'])
  assert.deepEqual(answer.meta.actions, ['检查联网'])
  db.pref('tool.web', false)
  assert.match((await ask('你可以上网吗？')).body, /网页读取已关闭/)
  assert.equal(visited.length, 1)
})

test('同一回合合并重复请求，工具关闭后已有结果不能再取', async (t) => {
  const { ask, db, visited } = setup(t, {
    model: async (_, sys, text, { tools }) => {
      const read = () => tools.readWeb.execute({ url: 'https://example.org/' })
      const responses = await Promise.all([read(), read()])
      assert.deepEqual(responses[0], responses[1])
      db.pref('tool.web', false)
      assert.match((await read()).error, /已关闭/)
      return '完成'
    },
  })
  assert.equal((await ask('今天开放吗？')).body, '完成')
  assert.equal(visited.length, 1)
})

test('上游模型限流时保留已经打开的来源，只按明确的公开请求检索', async (t) => {
  let attempts = 0
  const { ask, visited } = setup(t, {
    model: async (_, sys, text, { tools }) => {
      attempts++
      if (text.includes('几点开门')) await tools.readWeb.execute({ url: 'https://example.org/' })
      throw Object.assign(Error('private'), { lastError: { statusCode: 429 } })
    },
  })
  const partial = await ask('今天几点开门？')
  assert.equal(partial.meta.error, true)
  assert.match(partial.body, /429/)
  assert.deepEqual(partial.meta.actions, ['阅读网页'])
  assert.equal(partial.meta.links[0].url, 'https://example.org/')
  const direct = await ask('请读一下 https://example.org/')
  assert.match(direct.body, /429.*\n\n原文摘录\n.*十七点/)
  assert.equal(direct.meta.links.length, 1)
  const search = await ask('帮我联网查一下开放时间')
  assert.equal(search.meta.links[0].url, article.url)
  assert.match(search.body, /429/)
  assert.equal(attempts, 3)
  assert.equal(visited.length, 3)
  const chat = await ask('最近好吗？')
  assert.equal(chat.meta.error, true)
  assert.equal(visited.length, 3)
})

test('网址中的 Swift 域名、文件扩展名和 Downloads 不会触发本机访问', async (t) => {
  const { ask, visited, db } = setup(t, { backend: 'offline' })
  db.pref('tool.mac', false)
  const urls = [
    'https://www.swift.org/',
    'https://example.org/Downloads/index.js',
    'https://example.org/files/行程.md',
  ]
  for (const url of urls) {
    const answer = await ask('帮我读一下 ' + url)
    assert.deepEqual(answer.meta.actions, ['阅读网页'], answer.body)
  }
  assert.deepEqual(
    visited,
    urls.map((u) => new URL(u).href),
  )
})

test('同为 429 时，只在服务端明确区分额度、频率或负载时给出相应提示', () => {
  assert.match(modelError({ statusCode: 429, data: { error: { code: 'insufficient_quota' } } }), /额度不足/)
  assert.match(
    modelError({ lastError: { statusCode: 429, responseHeaders: { 'retry-after': '15' } } }),
    /15 秒后/,
  )
  const reason = modelError({ statusCode: 429, message: 'overloaded private-data' })
  assert.match(reason, /繁忙/)
  assert.doesNotMatch(reason, /private-data/)
})

for (const via of ['mac', 'wx:owner']) {
  test('公开查询、换种途径、记忆检索后仍保留完整对话和公开来源 · ' + via, async (t) => {
    const inputs = []
    const { ask, visited, db } = setup(t, {
      model: async (_, sys, text, { tools, history }) => {
        inputs.push({ sys, history })
        if (inputs.length === 1) {
          await tools.webSearch.execute({ query: '蓝鲸展览' })
          return '找到了展览公告。要打开原文吗？'
        }
        if (inputs.length === 2) {
          const r = await tools.browsePage.execute({ url: article.url })
          return r.error || '十点开放。'
        }
        if (inputs.length === 3) {
          await tools.searchLocal.execute({ keyword: '开放时间' })
          return '没发现你之前去过。'
        }
        if (inputs.length === 4) {
          const r = await tools.webSearch.execute({ query: '蓝鲸展览 票价' })
          return r.error || '查过了。'
        }
        return '结束'
      },
    })
    const say = (text) => ask(text, { via })
    const first = await say('查询蓝鲸展览场次')
    const next = await say('可以，换个途径吧')
    assert.equal(next.body, '十点开放。')
    assert.equal(next.meta.historyCount, 2)
    assert.deepEqual(
      inputs[1].history.map((x) => x.content),
      ['查询蓝鲸展览场次', first.body],
    )
    assert.match(inputs[1].sys, /example.org\/open/)
    await say('我去过吗？')
    const last = await say('再帮我联网查一下票价')
    assert.equal(last.body, '查过了。')
    assert.equal(last.meta.historyCount, 6)
    assert.equal(visited.length, 3)
    assert.equal(inputs[3].history.at(-1).content, '没发现你之前去过。')
    assert.doesNotMatch(JSON.stringify(inputs[3].history), /工具请求|十七点|原始参数/)
    assert.deepEqual(
      last.meta.historyIds,
      db
        .history(db.space(1))
        .slice(0, 6)
        .map((m) => m.id),
    )
  })
}
