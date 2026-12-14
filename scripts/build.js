import { execFileSync } from 'node:child_process'
import {
  cpSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  renameSync,
  writeFileSync,
  rmSync,
} from 'node:fs'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { bundle } from './bundle.js'
import { embedNode, releasePath, swiftArch } from './runtime.js'

if (process.platform !== 'darwin') throw Error('需在 macOS 上构建')
const root = fileURLToPath(new URL('../', import.meta.url))
process.chdir(root)
const demo = process.argv.includes('--demo')
const verify = demo || process.argv.includes('--verify')
const distribution = process.argv.find((arg) => arg.startsWith('--dist='))?.split('=')[1]
const arch = distribution || process.arch
if (distribution && verify) throw Error('验收包不可发布')
const target = distribution ? releasePath(arch) : verify ? '.build/AxuCheck.app' : 'Axu.app'
const run = (bin, args, extra = {}) => execFileSync(bin, args, { stdio: 'inherit', ...extra })
mkdirSync('.build', { recursive: true })
// A few CLT updates leave a stale, second SwiftBridging module map.
// Hide only that duplicate during compilation, never edit the user's SDK.
function compilerFlags() {
  const dir = '/Library/Developer/CommandLineTools/usr/include/swift'
  const paths = ['bridging.modulemap', 'module.modulemap'].map((p) => join(dir, p))
  if (!paths.every((p) => existsSync(p) && /module SwiftBridging\s*\{/.test(readFileSync(p, 'utf8'))))
    return []
  const empty = join(root, '.build/ignored.modulemap')
  const overlay = join(root, '.build/sdk-overlay.json')
  writeFileSync(empty, '// duplicate SwiftBridging')
  writeFileSync(
    overlay,
    JSON.stringify({ version: 0, roots: [{ type: 'file', name: paths[1], 'external-contents': empty }] }),
  )
  return ['-vfsoverlay', overlay, '-Xcc', '-ivfsoverlay', '-Xcc', overlay]
}
const temp = mkdtempSync(join(root, '.build/package-'))
try {
  const app = join(temp, 'Axu.app')
  const contents = join(app, 'Contents')
  const resources = join(contents, 'Resources')
  const bin = join(contents, 'MacOS')
  const cache = join(root, '.build/modules')
  const common = [
    'swiftc',
    '-target',
    swiftArch(arch) + '-apple-macosx14.0',
    '-module-cache-path',
    cache,
    ...compilerFlags(),
  ]
  for (const dir of [resources, bin, cache]) mkdirSync(dir, { recursive: true })
  const plist = readFileSync('macos/Info.plist', 'utf8')
  writeFileSync(
    join(contents, 'Info.plist'),
    verify ? plist.replace('org.axuapp.axu', 'org.axuapp.verification') : plist,
  )
  mkdirSync(join(resources, 'Art'))
  for (const name of ['sun.svg', 'coast.webp', 'tools.webp']) {
    cpSync(join('art', name), join(resources, 'Art', name))
  }
  const icon = 'macos/AppIcon.icns'
  if (!existsSync(icon) || process.argv.includes('--icon')) {
    const set = join(temp, 'AppIcon.iconset')
    mkdirSync(set)
    run('/usr/bin/xcrun', [...common, 'scripts/icon.swift', '-o', join(temp, 'make-icon')])
    run(join(temp, 'make-icon'), [set])
    const nextIcon = join(temp, 'AppIcon.icns')
    run('/usr/bin/iconutil', ['-c', 'icns', '-o', nextIcon, set])
    renameSync(nextIcon, icon)
  }
  cpSync(icon, join(resources, 'AppIcon.icns'))
  await bundle(join(resources, 'Core'))
  if (distribution) {
    mkdirSync(join(target, '..'), { recursive: true })
    embedNode(arch, contents, temp)
    const makeBG = join(temp, 'make-background')
    run('/usr/bin/xcrun', [
      'swiftc',
      '-module-cache-path',
      cache,
      ...compilerFlags(),
      'scripts/installer.swift',
      '-o',
      makeBG,
    ])
    run(makeBG, [join(target, '..')])
  }
  const sources = readdirSync('macos')
    .filter((p) => p.endsWith('.swift'))
    .sort()
    .map((p) => join('macos', p))
  if (demo) {
    sources.splice(sources.indexOf('macos/Verify.swift'), 1, 'scripts/demos/record.swift')
    run('/usr/bin/xcrun', [...common, 'scripts/demos/render.swift', '-o', '.build/render-demos'])
  }
  const flags = verify
    ? ['-D', 'AXU_CHECK', '-Onone', '-whole-module-optimization']
    : ['-Osize', '-whole-module-optimization']
  run('/usr/bin/xcrun', [
    ...common,
    '-parse-as-library',
    '-swift-version',
    '5',
    ...flags,
    ...(demo ? ['-D', 'AXU_DEMO'] : []),
    ...sources,
    '-o',
    join(bin, 'Axu'),
  ])
  run('/usr/bin/codesign', ['--force', '--sign', '-', app])
  run('/usr/bin/codesign', ['--verify', '--strict', app])
  if (existsSync(target)) {
    const old = readFileSync(join(target, 'Contents', 'Info.plist'), 'utf8')
    if (!old.includes('org.axuapp.')) throw Error('同名应用不属于阿序，未覆盖。')
    renameSync(target, join(temp, 'previous.app'))
  }
  try {
    renameSync(app, target)
  } catch (error) {
    const previous = join(temp, 'previous.app')
    if (existsSync(previous) && !existsSync(target)) renameSync(previous, target)
    throw error
  }
  console.log('已构建', target)
} finally {
  rmSync(temp, { recursive: true, force: true })
}
if (verify && !demo) {
  run(process.execPath, ['scripts/check-core.js', join(target, 'Contents/Resources/Core/server/main.js')])
  run(process.execPath, ['scripts/check-music.js', join(target, 'Contents/Resources/Core/server/pitch.js')])
}
if (verify) {
  run(join(target, 'Contents/MacOS/Axu'), [], {
    timeout: 120000,
    env: { ...process.env, AXU_CHECK_DIR: join(root, '.build', demo ? 'Demos' : 'Visuals') },
  })
}
