import { mkdtempSync, mkdirSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { createJobs } from '../server/jobs.js'
import { openStore } from '../server/store.js'
import { config } from '../server/config.js'
import { setTimeout as delay } from 'node:timers/promises'
const path = mkdtempSync(join(tmpdir(), 'axu-desktop-'))
const c = { ...config, home: join(path, 'data'), projects: join(path, 'projects') }
mkdirSync(c.projects)
const db = openStore(c.home)
const jobs = createJobs({ db, config: c })
let previous
try {
  for (const [prompt, want] of [
    ['桌面会话验证。不调用工具，仅回复 AXU_OK。', 'AXU_OK'],
    ['在上次的答案后加上 _AGAIN，仅给结果，不调用工具。', 'AXU_OK_AGAIN'],
  ]) {
    const id = jobs.create(db.space(1), 'codex', prompt)
    jobs.action(id, 'approve')
    const deadline = Date.now() + 100000
    while (['queued', 'running'].includes(jobs.get(id).status) && Date.now() < deadline) await delay(500)
    const job = jobs.get(id)
    if (
      job.status !== 'done' ||
      !job.external ||
      job.result.trim() !== want ||
      (previous && previous !== job.external)
    )
      throw Error('桌面回环测试未通过，请查看桌面会话。')
    previous = job.external
    console.log('已验证', want, 'codex://threads/' + job.external)
  }
} finally {
  jobs.close()
  db.close()
}
