import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, rmSync, writeFileSync, mkdirSync, readFileSync, existsSync, readdirSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { configureSidecar, sidecarProjects } from '../server/desktop-settings.js'

test('桌面桥只列出已有项目的名称，保存保留其他配置，断开只移除当前工作区的连接', (t) => {
  const root = mkdtempSync(join(tmpdir(), 'axu-bridge-config-'))
  t.after(() => rmSync(root, { recursive: true, force: true }))
  const c = { home: join(root, 'data'), sidecarConfig: join(root, 'config') }
  const space = { id: 9, name: '音乐' }
  const path = join(c.sidecarConfig, 'config.json')
  const side = join(c.sidecarConfig, 'sidecars', 'axu-desktop-9', 'sidecar.json')
  assert.deepEqual(sidecarProjects(c, space), { bound: false, projects: [] })
  mkdirSync(join(c.sidecarConfig, 'sidecars', 'demo'), { recursive: true })
  const original = { other: 'keep', sidecars: { demo: { enabled: true, projectId: 'private-existing-id' } } }
  writeFileSync(path, JSON.stringify(original))
  writeFileSync(
    join(c.sidecarConfig, 'sidecars', 'demo', 'sidecar.json'),
    JSON.stringify({ display_name: '练习曲' }),
  )
  const list = sidecarProjects(c, space)
  assert.equal(list.projects[0].name, '练习曲')
  assert.doesNotMatch(JSON.stringify(list), /private-existing-id/)
  assert.throws(() => configureSidecar(c, space, { source: 'missing' }), /重新选择/)
  configureSidecar(c, space, { source: list.projects[0].source })
  const config = () => JSON.parse(readFileSync(path, 'utf8'))
  assert.equal(config().sidecars['axu-desktop-9'].projectId, original.sidecars.demo.projectId)
  assert.equal(config().other, 'keep')
  assert.equal(sidecarProjects(c, space).bound, true)
  assert.equal(JSON.parse(readFileSync(side, 'utf8')).display_name, '阿序 · 音乐')
  assert.ok(readdirSync(c.sidecarConfig).some((name) => name.startsWith('config.json.axu-backup-')))
  configureSidecar(c, space, { projectId: 'second' })
  assert.equal(config().sidecars['axu-desktop-9'].projectId, 'second')
  configureSidecar(c, space, { disconnect: true })
  assert.deepEqual(config(), original)
  assert.equal(sidecarProjects(c, space).bound, false)
  assert.equal(existsSync(join(c.home, 'antigravity', '9', 'heartbeat')), false)
  writeFileSync(path, '{')
  assert.throws(() => configureSidecar(c, space, { projectId: 'first' }), /未更改/)
  assert.equal(readFileSync(path, 'utf8'), '{')
})
