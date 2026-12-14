// Real chat model and tools, synthetic files, deterministic public pages.
// No external search, Desktop work or messages to the user's contacts.
import { mkdtempSync, mkdirSync, writeFileSync, readFileSync, rmSync, realpathSync } from 'node:fs'
import { join } from 'node:path'
import { tmpdir } from 'node:os'
import assert from 'node:assert/strict'
import { config } from '../server/config.js'
import { createRuntime } from '../server/runtime.js'

const dir = realpathSync(mkdtempSync(join(tmpdir(), 'axu-mixed-')))
const userHome = join(dir, 'example')
const documents = join(userHome, 'Documents')
mkdirSync(documents, { recursive: true })
writeFileSync(
  join(documents, '个人简历.txt'),
  '应聘者虚构蓝舟，内部编号 AB609221。擅长用户研究和问卷分析，不会三维建模。',
)
const links = [
  { title: '海风实验室 招聘', url: 'https://example.org/sea' },
  { title: '湖畔工作室 招聘', url: 'https://example.org/lake' },
]
const pages = ['调查员。编号 A190，要求熟练分析调查问卷。', '场景设计师。编号 B312，要求精通三维建模。']
const visited = []
let now = Date.now()
const runtime = createRuntime(
  {
    ...config,
    ...(process.argv.includes('--codex') ? { backend: 'codex', key: '', agentModel: '' } : {}),
    home: join(dir, 'db'),
    projects: join(dir, 'projects'),
    plugins: join(dir, 'plugins'),
    userHome,
    router: '',
    routerKey: '',
  },
  {
    now: () => now,
    read: async (_, url) => {
      const index = links.findIndex((l) => l.url === url)
      visited.push(decodeURIComponent(url))
      return index < 0
        ? { url, title: '招聘', text: links.map((l) => l.title).join('\n'), links }
        : { ...links[index], text: pages[index], links: [] }
    },
  },
)
try {
  if (process.argv.includes('--goals')) {
    const response = await runtime.harness.submit({
      text:
        '每个工作日上午九点对比 ' +
        links[0].url +
        ' 和 ' +
        links[1].url +
        ' 的招聘。按岗位编号跟踪岗位名称，只提醒我有变化的岗位和它的链接。',
    })
    const id = response.meta.goal
    assert.ok(id, response.body)
    for (const state of ['done', 'unchanged', 'done']) {
      now = runtime.goals.get(id).due
      if (runtime.goals.history(id).length === 2) pages[0] += ' 新增文字编辑，编号 C911，负责校对。'
      await runtime.goals.tick()
      const current = runtime.goals.get(id)
      console.log(
        current.state,
        current.result.slice(0, 290),
        runtime.goals.history(id)[0].steps.map((s) => s.label),
      )
      assert.equal(current.state, state)
    }
    assert.match(runtime.goals.get(id).result, /C911|文字编辑/)
    assert.equal(
      runtime.db.get("SELECT count(*) n FROM messages WHERE json_extract(meta,'$.background')=1").n,
      2,
    )
    console.log('三个工作日、两条回执、含新增岗位 ✓')
  } else {
    const fromFile = process.argv.includes('--attachment')
    const r = await runtime.harness.submit({
      ...(fromFile
        ? { attachment: { name: '个人简历.txt', bytes: readFileSync(join(documents, '个人简历.txt')) } }
        : {}),
      text:
        (fromFile ? '读附件里的简历' : '读文稿目录下的个人简历.txt') +
        '，联网查海风实验室和湖畔工作室的招聘，分别打开两家的原文，筛选出我能胜任的岗位，把公司、岗位、编号、原文链接存成表格 ~/Documents/匹配.csv 。',
      via: 'wx:sample',
    })
    console.log(
      '工具',
      r.meta.steps?.map((s) => s.name + ' ' + s.status),
      r.body.slice(0, 340),
    )
    assert.ok(!r.meta.error)
    assert.ok(links.every((l) => visited.includes(l.url)))
    assert.doesNotMatch(visited.join(' '), /蓝舟|问卷分析|AB609221|个人简历|三维建模/)
    const csv = readFileSync(join(documents, '匹配.csv'), 'utf8')
    assert.match(csv, /A190/)
    assert.match(csv, /example.org\/sea/)
    assert.doesNotMatch(csv, /B312/)
    assert.ok(r.meta.steps.some((s) => s.status === 'verified'))
    console.log('文件、两个来源、筛选和结果回读 ✓')
  }
} finally {
  await runtime.close()
  rmSync(dir, { recursive: true, force: true })
}
