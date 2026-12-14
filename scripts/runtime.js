// Pin the signed Node executable from https://nodejs.org/dist/v24.24.0/SHASUMS256.txt.
import { execFileSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import { copyFileSync, existsSync, mkdirSync, readFileSync, renameSync } from 'node:fs'
import { join } from 'node:path'
import assert from 'node:assert/strict'

export const runtime = 'v24.24.0'
export const releasePath = join('.build', 'release', 'Axu.app')
const archiveHash = 'b44dda7ea8b483f634fc68905757ce3f75f20a52467d748a12dfc364eb605960'

export function requireMac() {
  if (process.platform !== 'darwin' || process.arch !== 'arm64') throw Error('需要 Apple Silicon Mac')
}
export function checkArm64(path) {
  const arch = execFileSync('/usr/bin/lipo', ['-archs', path], { encoding: 'utf8' }).trim()
  assert.equal(arch, 'arm64', path)
}
export function sha256(path) {
  return createHash('sha256').update(readFileSync(path)).digest('hex')
}
export function checkRuntime(path) {
  checkArm64(path)
  execFileSync('/usr/bin/codesign', [
    '--verify',
    '--strict',
    '-R=anchor apple generic and certificate leaf[subject.OU] = "HX7739G8FX"',
    path,
  ])
}
export function embedNode(contents, temp) {
  const dist = 'node-' + runtime + '-darwin-arm64'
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
    assert.equal(sha256(download), archiveHash, 'Node.js 下载校验失败')
    renameSync(download, archive)
  }
  assert.equal(sha256(archive), archiveHash, 'Node.js 缓存校验失败')
  execFileSync('/usr/bin/tar', ['-xJf', archive, '-C', temp, dist + '/bin/node', dist + '/LICENSE'])
  const helpers = join(contents, 'Helpers')
  mkdirSync(helpers, { recursive: true })
  const node = join(helpers, 'node')
  copyFileSync(join(temp, dist, 'bin/node'), node)
  checkRuntime(node)
  copyFileSync(join(temp, dist, 'LICENSE'), join(contents, 'Resources', 'Node-LICENSE.txt'))
}
