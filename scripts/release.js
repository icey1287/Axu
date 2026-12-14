// Build each architecture from source. Verify the files in the final mounted
// image with that image's own Node before writing the downloadable checksums.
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
import { releasePath, sha256 } from './runtime.js'
import { chatStory, exampleBytes, sampleName } from './demos/weixin.js'

process.chdir(fileURLToPath(new URL('../', import.meta.url)))
if (process.platform !== 'darwin') throw Error('需要 macOS')
const targets = process.argv.length === 2 ? [process.arch] : process.argv.slice(2)
assert.equal(targets.length, new Set(targets).size)
for (const arch of targets) releasePath(arch)
const local = '.build/pack-env/bin/dmgbuild'
const tool = existsSync(local) ? local : 'dmgbuild'
const run = (cmd, args) => execFileSync(cmd, args, { stdio: 'inherit' })
run(tool, ['--version'])
const folder = resolve('dist', 'v' + pkg.version)
mkdirSync(folder, { recursive: true })
const hashes = []
for (const arch of targets) {
  const app = resolve(releasePath(arch))
  const dir = dirname(app)
  const title = 'Axu ' + pkg.version
  const file = 'Axu-' + pkg.version + '-macOS-' + arch + '.dmg'
  run(process.execPath, ['scripts/build.js', '--dist=' + arch])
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
    run(process.execPath, ['scripts/verify-release.js', join(mount, 'Axu.app'), arch])
    run('/usr/bin/diff', ['-qr', app, join(mount, 'Axu.app')])
  } finally {
    run('/usr/bin/hdiutil', ['detach', '-quiet', mount])
    if (existsSync(mount)) rmdirSync(mount)
  }
  const hash = sha256(image)
  renameSync(image, join(folder, file))
  rmdirSync(stage)
  hashes.push(hash + '  ' + file)
}
const bytes = exampleBytes()
await chatStory(bytes)
const plugin = join(folder, sampleName)
writeFileSync(plugin, bytes)
hashes.push(sha256(plugin) + '  ' + sampleName)
writeFileSync(join(folder, 'SHA256SUMS.txt'), hashes.join('\n') + '\n')
console.log(folder, '\n' + hashes.join('\n'))
