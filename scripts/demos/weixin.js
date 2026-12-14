// Synthetic iLink envelopes pass through Axu's real inbox, routing, sandbox,
// SQLite stores and outbox. Nothing connects to a personal account. In the
// second story, replay the checked-in example instead of calling Desktop.
import assert from 'node:assert/strict'
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { setTimeout as pause } from 'node:timers/promises'
import { openStore } from '../../server/store.js'
import { createPlugins, readCandidate } from '../../server/plugins.js'
import { packagePlugin } from '../../server/plugin-pack.js'
import { createHarness } from '../../server/harness.js'
import { createJobs } from '../../server/jobs.js'
import { createWeixin } from '../../server/weixin.js'

const example = fileURLToPath(new URL('../../examples/travel-expenses', import.meta.url))
export const sampleName = 'travel-expenses.zip'
const candidate = () => readCandidate(example, 'travel-expenses')
export function exampleBytes() {
  return packagePlugin(candidate())
}

async function simulate(fn) {
  const base = mkdtempSync(join(tmpdir(), 'axu-demo-'))
  const config = {
    home: join(base, 'data'),
    plugins: join(base, 'plugins'),
    key: '',
    router: '',
    model: 'offline',
  }
  const db = openStore(config.home)
  const plugins = createPlugins({ db, config })
  const stream = []
  let messageId = 0,
    calls = 0
  const account = { user: 'demo-person', bot: 'demo-bot' }
  db.pref('wx.account', account)
  const jobs = createJobs({
    db,
    config,
    plugins,
    notify: (owner, text) => wx.notify(owner, text),
    runAgent: async (_, job) => {
      calls++
      assert(job.instruction.includes('axu.json'))
      const { manifest, code } = candidate()
      return ['```json', JSON.stringify(manifest), '```', '```js', code, '```'].join('\n')
    },
  })
  const harness = createHarness({ db, config, plugins, jobs })
  const wx = createWeixin({
    db,
    config,
    submit: harness.submit,
    api: async ({ endpoint, body, signal }) => {
      if (endpoint === 'getupdates')
        return new Promise((_, reject) =>
          signal.addEventListener('abort', () => reject(Error('closed')), { once: true }),
        )
      assert.equal(endpoint, 'sendmessage')
      assert.equal(body.msg.to_user_id, account.user)
      const text = body.msg.item_list[0].text_item.text
      stream.push({ mine: false, text: text.replace(/目录 [^\n]+/, '目录 ~/Axu/Plugins/…') })
    },
  })
  try {
    plugins.init()
    const space = db.create('泉州周末', 'travel')
    db.pref('focus.wx', space.id)
    db.pref('focus.mac', 3)
    wx.start()
    const send = async (text) => {
      const envelope = {
        from_user_id: account.user,
        to_user_id: account.bot,
        context_token: 'demo',
        message_id: String(++messageId),
        message_type: 1,
        item_list: [{ type: 1, text_item: { text } }],
      }
      stream.push({ mine: true, text })
      const before = stream.length
      await wx.receive({ msgs: [envelope, envelope] })
      for (let k = 0; k < 300 && (jobs.busy() || wx.busy() || wx.status().pending); k++) await pause(20)
      assert.equal(wx.status().pending, 0)
      assert.equal(db.pref('focus.mac'), 3)
      assert.equal(wx.status().focus, space.id)
      assert(stream.length > before)
      return stream.at(-1).text
    }
    const read = (slug, id, key) =>
      JSON.parse(
        db.get('SELECT value FROM plugin_state WHERE slug=? AND space=? AND key=?', slug, id, key)?.value ??
          '[]',
      )
    return await fn({ base, plugins, send, read, space, stream, jobs, calls: () => calls })
  } finally {
    wx.close()
    jobs.close()
    harness.close()
    db.close()
    rmSync(base, { recursive: true, force: true })
  }
}
export function chatStory(bytes = exampleBytes()) {
  return simulate(async ({ base, plugins, send, read, space, stream, calls }) => {
    const zip = join(base, sampleName)
    writeFileSync(zip, bytes)
    const { hash, slug } = plugins.importPackage(zip)
    assert.equal(slug, 'travel-expenses')
    await plugins.enable(hash)
    const messages = ['/旅费 28.50 面线糊', '/旅费 18 打车', '#日常 今天练琴 35 分钟 夜曲', '/旅费 合计']
    const turns = []
    for (const text of messages) {
      const reply = await send(text)
      turns.push({
        text,
        reply,
        expenses: read(slug, space.id, 'page-0'),
        practice: read('practice', 1, 'sessions'),
      })
    }
    assert.equal(stream.length, 8)
    assert.match(turns[2].reply, /【日常 · 临时】.*35 分钟/)
    assert.match(turns[3].reply, /【泉州周末】.*2 笔[\s\S]*总额 46\.50 元/)
    assert.equal(turns[3].practice.length, 1)
    assert.equal(turns[3].expenses.length, 2)
    assert.equal(read('practice', space.id, 'sessions').length, 0)
    assert.equal(calls(), 0)
    return turns
  })
}

export function desktopStory() {
  return simulate(async ({ plugins, send, read, space, stream, jobs, calls, base }) => {
    // Stable plugin name makes the test fingerprint reproducible.
    plugins.slug = () => 'travel-expenses'
    await send('帮我做个旅行记账插件，能自动分类、查合计和撤销。')
    assert.equal(jobs.get(1).status, 'pending')
    assert.equal(calls(), 0)
    const result = await send('/确认 1')
    assert.equal(calls(), 1)
    assert.equal(jobs.get(1).status, 'done')
    assert.match(result, /通过 6 个试跑检查/)
    assert.equal(plugins.match('/旅费'), null)
    const key = result.match(/启用 ([0-9a-f]{12})/)[1]
    assert.match(await send('/试用 ' + key + ' 18 打车'), /18.00 元/)
    assert.equal(read('travel-expenses', space.id, 'page-0').length, 0)
    assert.match(await send('/启用 ' + key), /已启用/)
    assert.match(await send('/旅费 28.50 面线糊'), /总额 28.50 元/)
    assert.equal(stream.length, 11)
    assert(!JSON.stringify(stream).includes(base))
    return stream
  })
}
if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  mkdirSync('.build/Demos', { recursive: true })
  for (const [file, run] of [
    ['weixin', chatStory],
    ['handoff', desktopStory],
  ]) {
    writeFileSync('.build/Demos/' + file + '.json', JSON.stringify(await run(), null, 2))
  }
}
