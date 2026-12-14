// No server or background daemon to install. The native app owns its child.
// Only provision a private user file on first run. Never embed tokens in .app.
import { execFileSync } from 'node:child_process'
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
import { parseEnv } from 'node:util'
import { checkArm64, requireMac } from './runtime.js'

requireMac()
process.umask(0o077)
const root = fileURLToPath(new URL('../', import.meta.url))
const support = join(homedir(), 'Library', 'Application Support', 'Axu')
const original = join(root, 'Axu.app')
const here = process.argv.includes('--here')
const dest = here ? original : join(homedir(), 'Applications', 'Axu.app')
const run = (bin, args) => execFileSync(bin, args, { stdio: 'inherit' })
if (!existsSync(original)) throw Error('请先运行 npm run build')
run('/usr/bin/codesign', ['--verify', '--strict', original])
checkArm64(join(original, 'Contents/MacOS/Axu'))
mkdirSync(support, { recursive: true, mode: 0o700 })
if (!lstatSync(support).isDirectory()) throw Error('数据目录必须是独立文件夹')
const settings = join(support, '.env')
if (!existsSync(settings) && existsSync(join(root, '.env'))) {
  const source = parseEnv(readFileSync(join(root, '.env'), 'utf8'))
  const selected = [
    'AXU_API_KEY',
    'AXU_BASE',
    'AXU_MODEL',
    'AXU_ROUTER',
    'AXU_ROUTER_BASE',
    'AXU_HOME',
    'AXU_CHROME',
    'AXU_CODEX',
    'AXU_PYTHON',
    'AXU_PROJECTS',
    'AXU_PLUGINS',
  ]
  const lines = selected
    .filter((name) => source[name] !== undefined)
    .map((name) => {
      const val = source[name]
      if (/[\r\n"]/.test(val)) throw Error('请检查 .env 的格式')
      return name + '="' + val + '"'
    })
  if (lines.length) writeFileSync(settings, lines.join('\n') + '\n', { mode: 0o600, flag: 'wx' })
}
const defaultNode = ['/opt/homebrew/bin/node', '/usr/local/bin/node', '/opt/local/bin/node'].some(existsSync)
if (!defaultNode && !existsSync(join(support, 'node-path'))) {
  writeFileSync(join(support, 'node-path'), process.execPath + '\n', { mode: 0o600, flag: 'wx' })
}
if (!here) {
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
