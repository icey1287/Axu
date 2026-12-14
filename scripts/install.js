// No server or background daemon to install. The native app owns its child.
import { execFileSync, spawnSync } from 'node:child_process'
import { homedir } from 'node:os'
import {
  existsSync,
  readFileSync,
  writeFileSync,
  mkdirSync,
  cpSync,
  renameSync,
  lstatSync,
  mkdtempSync,
  rmSync,
} from 'node:fs'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { checkArm64, checkRuntime, releasePath, requireMac } from './runtime.js'

requireMac()
process.umask(0o077)
const root = fileURLToPath(new URL('../', import.meta.url))
const support = join(homedir(), 'Library', 'Application Support', 'Axu')
const distribution = process.argv.includes('--dist')
const original = join(root, distribution ? releasePath : 'Axu.app')
const here = process.argv.includes('--here')
const dest = here ? original : join(homedir(), 'Applications', 'Axu.app')
const run = (bin, args) => execFileSync(bin, args, { stdio: 'inherit' })
if (!existsSync(original))
  throw Error(distribution ? '请先运行 npm run release:mac' : '请先运行 npm run build')
run('/usr/bin/codesign', ['--verify', '--strict', original])
checkArm64(join(original, 'Contents/MacOS/Axu'))
if (distribution) checkRuntime(join(original, 'Contents/Helpers/node'))
mkdirSync(support, { recursive: true, mode: 0o700 })
if (!lstatSync(support).isDirectory()) throw Error('数据目录必须是独立文件夹')
const defaultNode = ['/opt/homebrew/bin/node', '/usr/local/bin/node', '/opt/local/bin/node'].some(existsSync)
if (!distribution && !defaultNode && !existsSync(join(support, 'node-path'))) {
  writeFileSync(join(support, 'node-path'), process.execPath + '\n', { mode: 0o600, flag: 'wx' })
}
if (!here) {
  // Launch Services will otherwise just bring the previous process to the front.
  const running = spawnSync('/usr/bin/pgrep', ['-x', '-u', String(process.getuid()), 'Axu'], {
    stdio: 'ignore',
  })
  if (running.status === 0) throw Error('阿序还在运行。请从菜单栏退出阿序，再安装新版本。')
  const apps = join(homedir(), 'Applications')
  mkdirSync(apps, { recursive: true })
  if (existsSync(dest)) {
    const bundle = readFileSync(join(dest, 'Contents', 'Info.plist'), 'utf8')
    if (!lstatSync(dest).isDirectory() || !bundle.includes('<string>org.axuapp.axu</string>'))
      throw Error('同名应用不属于阿序，未覆盖。')
  }
  const tmp = mkdtempSync(join(apps, '.axu-'))
  const old = join(tmp, 'previous.app')
  try {
    const stage = join(tmp, 'Axu.app')
    cpSync(original, stage, { recursive: true, verbatimSymlinks: true })
    run('/usr/bin/codesign', ['--verify', '--strict', stage])
    if (existsSync(dest)) renameSync(dest, old)
    try {
      renameSync(stage, dest)
    } catch (e) {
      if (existsSync(old)) renameSync(old, dest)
      throw e
    }
  } finally {
    if (existsSync(dest) || !existsSync(old)) rmSync(tmp, { recursive: true, force: true })
  }
}
console.log('阿序 · ' + dest)
if (process.argv.includes('--open')) run('/usr/bin/open', [dest])
