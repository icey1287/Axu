// Run after build. Uses only a disposable, offline user directory.
import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { readdirSync, readFileSync, statSync } from 'node:fs'
import { join, relative, resolve } from 'node:path'
import { homedir } from 'node:os'

const app = resolve(process.argv[2] || 'Axu.app')
const core = join(app, 'Contents/Resources/Core')
const run = (bin, args) => execFileSync(bin, args, { stdio: 'inherit' })
run('/usr/bin/plutil', ['-lint', join(app, 'Contents/Info.plist')])
run('/usr/bin/codesign', ['--verify', '--strict', app])
let bytes = 0
for (const entry of readdirSync(app, { recursive: true, withFileTypes: true })) {
  const path = join(entry.parentPath, entry.name)
  const name = relative(app, path)
  assert(!entry.isSymbolicLink(), 'Unexpected symlink ' + name)
  assert(
    !/^(?:\.env(?:\..*)?|\.git|\.axu|\.DS_Store|__pycache__)$|\.sqlite(?:-wal|-shm)?$|\.pyc$/.test(
      entry.name,
    ),
    'Unexpected file ' + name,
  )
  if (!entry.isFile()) continue
  bytes += statSync(path).size
  const buffer = readFileSync(path)
  assert(!buffer.includes(homedir() + '/'), 'User path in ' + name)
  assert(!/sk-[a-f0-9]{28,}/i.test(buffer.toString('latin1')), 'Potential key in ' + name)
}
const thirdParty = readFileSync(join(core, 'THIRD_PARTY.txt'), 'utf8')
for (const dep of [
  '@spotify/basic-pitch',
  '@ai-sdk/openai-compatible',
  'quickjs-emscripten-core',
  'playwright-core',
])
  assert(thirdParty.includes(dep))
assert(
  readFileSync(join(core, 'bridge/codex_bridge/LICENSE'), 'utf8').includes('Permission is hereby granted'),
)
console.log('应用内容与签名 ✓  ' + (bytes / 1024 / 1024).toFixed(1) + ' MiB')
for (const [test, entry] of [
  ['check-core', 'main'],
  ['check-music', 'pitch'],
]) {
  run(process.execPath, [join('scripts', test + '.js'), join(core, 'server', entry + '.js')])
}
