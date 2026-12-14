// Run after build. Uses only a disposable, offline user directory.
import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs'
import { join, relative, resolve } from 'node:path'
import { homedir } from 'node:os'
import { checkArm64, checkRuntime, requireMac, runtime } from './runtime.js'
import pkg from '../package.json' with { type: 'json' }

requireMac()
if (process.argv.length > 4 || (process.argv[3] && process.argv[3] !== '--dist'))
  throw Error('用法：node scripts/verify-release.js [Axu.app] [--dist]')
const app = resolve(process.argv[2] || 'Axu.app')
const core = join(app, 'Contents/Resources/Core')
const run = (bin, args) => execFileSync(bin, args, { stdio: 'inherit' })
run('/usr/bin/plutil', ['-lint', join(app, 'Contents/Info.plist')])
run('/usr/bin/codesign', ['--verify', '--strict', app])
checkArm64(join(app, 'Contents/MacOS/Axu'))
const output = (bin, args) => execFileSync(bin, args, { encoding: 'utf8' }).trim()
const helper = join(app, 'Contents/Helpers/node')
const node = existsSync(helper) ? helper : process.execPath
const version = output('/usr/bin/plutil', [
  '-extract',
  'CFBundleShortVersionString',
  'raw',
  join(app, 'Contents/Info.plist'),
])
assert.equal(version, pkg.version, '应用与源码版本不一致')
if (node === helper || process.argv[3] === '--dist') {
  assert.equal(node, helper, '发行包缺少运行时')
  checkRuntime(node)
  assert.equal(output(node, ['-p', 'process.version + " " + process.arch']), runtime + ' arm64')
  assert(
    readFileSync(join(app, 'Contents/Resources/Node-LICENSE.txt'), 'utf8').includes('Node.js contributors'),
  )
  console.log('内置 Node.js 签名、平台与版本 ✓', runtime, 'arm64')
}
let bytes = 0
for (const entry of readdirSync(app, { recursive: true, withFileTypes: true })) {
  const path = join(entry.parentPath, entry.name)
  const name = relative(app, path)
  assert(entry.name !== 'convert.cjs', '不要把用户的文件插件打包进主程序')
  assert(!entry.isSymbolicLink(), 'Unexpected symlink ' + name)
  assert(
    !/^(?:\.env(?:\..*)?|\.git|\.axu|\.DS_Store|__pycache__)$|\.sqlite(?:-wal|-shm)?$|\.pyc$/.test(
      entry.name,
    ),
    'Unexpected file ' + name,
  )
  if (!entry.isFile()) continue
  bytes += statSync(path).size
  if (path === helper) continue // Verified against the Node.js Foundation signature above.
  const buffer = readFileSync(path)
  assert(!buffer.includes(homedir() + '/'), 'User path in ' + name)
  assert(!/sk-[a-f0-9]{28,}/i.test(buffer.toString('latin1')), 'Potential key in ' + name)
}
assert(existsSync(join(core, 'node_modules/silk-wasm/lib/silk.wasm')), '未打包微信语音解码器')
const thirdParty = readFileSync(join(core, 'THIRD_PARTY.txt'), 'utf8')
for (const dep of [
  '@ai-sdk/openai-compatible',
  '@agentclientprotocol/sdk',
  'quickjs-emscripten-core',
  'playwright-core',
  'htmlparser2',
  'p-limit',
  'silk-wasm',
])
  assert(thirdParty.includes(dep))
assert(
  readFileSync(join(core, 'bridge/codex_bridge/LICENSE'), 'utf8').includes('Permission is hereby granted'),
)
console.log('应用内容与签名 ✓  ' + (bytes / 1024 / 1024).toFixed(1) + ' MiB')
run(node, ['scripts/check-core.js', join(core, 'server', 'main.js')])
