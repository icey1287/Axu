// With --codex this sends only the synthetic UI fixture from test:mac.
import { existsSync, readFileSync, mkdtempSync, realpathSync, rmSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { tmpdir } from 'node:os'
import assert from 'node:assert/strict'
import { config } from '../server/config.js'
import { createRuntime } from '../server/runtime.js'
const dir = realpathSync(mkdtempSync(join(tmpdir(), 'axu-vision-')))
const fixture = readFileSync('.build/Visuals/goal-editor.png')
const live = process.argv.includes('--codex')
const reader = process.env.AXU_READER || resolve('.build/AxuCheck.app/Contents/MacOS/Axu')
assert.ok(existsSync(reader))
const rt = createRuntime({
  ...config,
  userHome: dir,
  reader,
  home: join(dir, 'db'),
  plugins: join(dir, 'plugins'),
  projects: join(dir, 'projects'),
  backend: live ? 'codex' : 'offline',
  model: '',
  agentModel: '',
  key: '',
  router: '',
  routerKey: '',
})
try {
  const send = (text, image) => rt.harness.submit({ text, image, via: 'wx:fixture' })
  const photo = await send('', fixture)
  assert.match(photo.body, /保存修改/)
  console.log('本机 OCR ✓')
  if (live) {
    const answer = await send('这张截图中间的白色窗口右下角深色按钮上写着什么？只回答按钮上的四个字。')
    console.log('读图', answer.body.slice(0, 170))
    assert.ok(answer.meta.visual, answer.body.slice(0, 180))
    assert.match(answer.body, /保存修改/)
    const more = await send('左边紧挨着的是哪一个按钮？只回答两个字。')
    console.log('追问', more.body.slice(0, 70))
    assert.match(more.body, /取消/)
  }
  assert.ok(rt.db.find(rt.db.space(1), '修改任务').some((x) => x.id === photo.meta.memory))
  console.log('照片检索 ✓')
} finally {
  await rt.close()
  rmSync(dir, { recursive: true, force: true })
}
