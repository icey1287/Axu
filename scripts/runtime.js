// Distribution builds ship the original signed executable, not npm or a
// version of Node linked to the packager's Homebrew libraries. Update these
// hashes together from https://nodejs.org/dist/v24.24.0/SHASUMS256.txt.
import { execFileSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import { copyFileSync, existsSync, mkdirSync, readFileSync, renameSync } from 'node:fs'
import { join } from 'node:path'
import assert from 'node:assert/strict'

export const runtime = 'v24.24.0'
const hashes = {
  arm64: 'b44dda7ea8b483f634fc68905757ce3f75f20a52467d748a12dfc364eb605960',
  x64: '9f749d88dc6e897408052afabe47634f9543b3f79a1e019324cbc8adba4c4862',
}

export function swiftArch(arch) {
  assert(Object.hasOwn(hashes, arch), '目标架构必须是 arm64 或 x64')
  return arch === 'x64' ? 'x86_64' : 'arm64'
}
export function releasePath(arch) {
  swiftArch(arch)
  return join('.build', 'release', arch, 'Axu.app')
}
export function sha256(path) {
  return createHash('sha256').update(readFileSync(path)).digest('hex')
}
export function checkRuntime(path, arch) {
  const target = swiftArch(arch)
  execFileSync('/usr/bin/lipo', [path, '-verify_arch', target])
  execFileSync('/usr/bin/codesign', [
    '--verify',
    '--strict',
    '-R=anchor apple generic and certificate leaf[subject.OU] = "HX7739G8FX"',
    path,
  ])
}
export function embedNode(arch, contents, temp) {
  swiftArch(arch)
  const dist = 'node-' + runtime + '-darwin-' + arch
  const name = dist + '.tar.xz'
  const cache = join('.build', 'dist-cache')
  mkdirSync(cache, { recursive: true })
  const archive = join(cache, name)
  if (!existsSync(archive)) {
    const download = join(temp, name)
    execFileSync('/usr/bin/curl', [
      '-qfsSL',
      '--proto',
      '=https',
      '--max-time',
      '240',
      '--retry',
      '2',
      '-o',
      download,
      'https://nodejs.org/dist/' + runtime + '/' + name,
    ])
    assert.equal(sha256(download), hashes[arch], 'Node.js 下载校验失败')
    renameSync(download, archive)
  }
  assert.equal(sha256(archive), hashes[arch], 'Node.js 缓存校验失败')
  execFileSync('/usr/bin/tar', ['-xJf', archive, '-C', temp, dist + '/bin/node', dist + '/LICENSE'])
  const helpers = join(contents, 'Helpers')
  mkdirSync(helpers, { recursive: true })
  const node = join(helpers, 'node')
  copyFileSync(join(temp, dist, 'bin/node'), node)
  checkRuntime(node, arch)
  copyFileSync(join(temp, dist, 'LICENSE'), join(contents, 'Resources', 'Node-LICENSE.txt'))
}
