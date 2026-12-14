// Manual, uses a visible Desktop conversation and a private throwaway store.
import { mkdtempSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { setTimeout as delay } from 'node:timers/promises'
import { createJobs } from '../server/jobs.js'
import { createPlugins } from '../server/plugins.js'
import { createHarness } from '../server/harness.js'
import { config } from '../server/config.js'
import { openStore } from '../server/store.js'

const base = mkdtempSync(join(tmpdir(), 'axu-development-'))
const c = {
  ...config,
  home: join(base, 'data'),
  plugins: join(base, 'plugins'),
  projects: join(base, 'projects'),
  backend: 'offline',
  router: '',
  key: '',
}
const db = openStore(c.home)
const plugins = createPlugins({ db, config: c })
const jobs = createJobs({ db, config: c, plugins })
const h = createHarness({ db, config: c, jobs, plugins })
const send = (text) => h.submit({ space: 2, text })
try {
  const request = await send(
    '帮我做个旅费插件。我说「记一笔，船票 28.50 元」就能记录人民币开支，问「这趟花了多少？」可查看分类小计和总额到分，还能撤销上一笔。只需 state 权限。',
  )
  const id = request.meta.job
  if (!id) throw Error(request.body)
  console.log('候选插件目录', jobs.get(id).cwd)
  await send('好，开始吧')
  const deadline = Date.now() + 600000
  while (['queued', 'running'].includes(jobs.get(id).status) && Date.now() < deadline) await delay(1000)
  const job = jobs.get(id)
  console.log('桌面端状态', job.status, job.external, job.result?.slice(0, 240))
  if (job.status !== 'done') throw Error('请核对 Desktop 中的进度')
  const candidate = plugins.list().find((p) => p.slug === job.plugin)
  if (!candidate.hash || candidate.manifest.permissions.some((p) => p !== 'state'))
    throw Error('候选目录或权限不符')
  await send('好，启用吧')
  await send('记一笔，船票 28.50 元')
  await send('记一笔，咖啡 8.35 元')
  const result = await send('这趟花了多少？')
  console.log(result.body.slice(0, 300))
  if (!result.body.includes('36.85')) throw Error('合计未通过验收')
  console.log('已通过。仅临时测试库启用，个人库由用户决定。')
} finally {
  jobs.close()
  db.close()
}
