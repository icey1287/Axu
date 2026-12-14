import { homedir } from 'node:os'
import { mkdirSync, readFileSync, writeFileSync, existsSync, renameSync, copyFileSync } from 'node:fs'
import { join } from 'node:path'
import { config, root } from '../server/config.js'
import { sidecarDir } from '../server/desktop.js'

const [space, projectId] = process.argv.slice(2)
if (!/^[1-9]\d*$/.test(space) || !projectId || projectId.length > 200)
  throw Error('用法 npm run connect:antigravity -- 工作区数字编号 Antigravity项目ID')
const name = 'axu-desktop-' + space
const home = join(homedir(), '.gemini', 'config')
const path = join(home, 'config.json')
const current = existsSync(path) ? JSON.parse(readFileSync(path, 'utf8')) : {}
const side = join(home, 'sidecars', name)
mkdirSync(side, { recursive: true, mode: 0o700 })
if (existsSync(path)) copyFileSync(path, path + '.axu-backup-' + Date.now())
const settings = {
  display_name: '阿序 · 工作区 ' + space,
  command: process.execPath,
  args: [join(root, 'bridge', 'antigravity.mjs'), sidecarDir(config, space)],
  restart_policy: 'always',
}
writeFileSync(join(side, 'sidecar.json'), JSON.stringify(settings, null, 2), { mode: 0o600 })
current.sidecars = { ...current.sidecars, [name]: { enabled: true, projectId } }
writeFileSync(path + '.axu-temp', JSON.stringify(current, null, 2) + '\n', { mode: 0o600 })
renameSync(path + '.axu-temp', path)
console.log('已配置工作区 ' + space + ' 的桌面接入，请重启 Antigravity Desktop。')
