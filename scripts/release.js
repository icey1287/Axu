// Verify the mounted image and the example plugin before staging the two assets.
import { execFileSync } from 'node:child_process'
import assert from 'node:assert/strict'
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readlinkSync,
  renameSync,
  rmdirSync,
  writeFileSync,
} from 'node:fs'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import pkg from '../package.json' with { type: 'json' }
import { releasePath, requireMac, sha256 } from './runtime.js'
import { chatStory, exampleBytes, sampleName } from './demos/weixin.js'

process.chdir(fileURLToPath(new URL('../', import.meta.url)))
requireMac()
if (process.argv.length !== 2) throw Error('用法：npm run release:mac')
const local = '.build/pack-env/bin/dmgbuild'
const tool = existsSync(local) ? local : 'dmgbuild'
const run = (cmd, args) => execFileSync(cmd, args, { stdio: 'inherit' })
run(tool, ['--version'])
const folder = resolve('dist', 'v' + pkg.version)
mkdirSync(folder, { recursive: true })
const app = resolve(releasePath)
const dir = dirname(app)
const title = 'Axu ' + pkg.version
const file = 'Axu-' + pkg.version + '-macOS-arm64.dmg'
run(process.execPath, ['scripts/build.js', '--dist'])
const stage = mkdtempSync(join(dir, 'image-'))
const image = join(stage, file)
const settings = join(dir, 'layout.json')
writeFileSync(
  settings,
  JSON.stringify({
    title,
    format: 'ULMO',
    filesystem: 'HFS+',
    icon: resolve('macos/AppIcon.icns'),
    background: join(dir, 'install.png'),
    window: { position: { x: 220, y: 160 }, size: { width: 640, height: 390 } },
    'icon-size': 108,
    'text-size': 13,
    contents: [
      // Forcing the extension hidden would add FinderInfo after signing.
      { type: 'file', path: app, x: 161, y: 248 },
      { type: 'link', path: '/Applications', x: 479, y: 248 },
    ],
  }),
)
run(tool, ['-s', settings, title, image])
run('/usr/bin/hdiutil', ['verify', '-quiet', image])
const mount = mkdtempSync(join(dir, 'verify-'))
run('/usr/bin/hdiutil', ['attach', '-readonly', '-quiet', '-nobrowse', '-mountpoint', mount, image])
try {
  assert.equal(readlinkSync(join(mount, 'Applications')), '/Applications')
  assert(existsSync(join(mount, '.DS_Store')))
  run(process.execPath, ['scripts/verify-release.js', join(mount, 'Axu.app'), '--dist'])
  run('/usr/bin/diff', ['-qr', app, join(mount, 'Axu.app')])
} finally {
  run('/usr/bin/hdiutil', ['detach', '-quiet', mount])
  if (existsSync(mount)) rmdirSync(mount)
}
const bytes = exampleBytes()
await chatStory(bytes)
const plugin = join(stage, sampleName)
writeFileSync(plugin, bytes)
const hashes = []
for (const [path, name] of [
  [image, file],
  [plugin, sampleName],
]) {
  const digest = sha256(path)
  const output = join(folder, name)
  renameSync(path, output)
  assert.equal(sha256(output), digest)
  hashes.push(digest + '  ' + name)
}
rmdirSync(stage)
console.log(folder, '\n' + hashes.join('\n'))
