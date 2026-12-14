// Optional, project-local installation. Do not edit shell profiles or global PATH.
import { createHash } from 'node:crypto'
import { mkdirSync, writeFileSync, chmodSync, renameSync, rmSync, mkdtempSync } from 'node:fs'
import { join } from 'node:path'
import { execFileSync } from 'node:child_process'
import { root } from '../server/config.js'

if (process.platform !== 'darwin') throw Error('请从 antigravity.google/download 安装对应系统的 CLI')
const arch = process.arch === 'arm64' ? 'arm64' : 'amd64'
const manifest =
  'https://antigravity-cli-auto-updater-974169037036.us-central1.run.app/manifests/darwin_' + arch + '.json'
const response = await fetch(manifest, { signal: AbortSignal.timeout(30000) })
if (!response.ok) throw Error('无法获取 Antigravity 版本清单 ' + response.status)
const { version, url, sha512 } = await response.json()
if (!url.startsWith('https://') || !/^[a-f0-9]{128}$/.test(sha512)) throw Error('下载清单无效')
const out = join(root, '.axu', 'bin')
mkdirSync(out, { recursive: true, mode: 0o700 })
const dir = mkdtempSync(join(out, 'staging-'))
try {
  const payload = await fetch(url, { signal: AbortSignal.timeout(180000) })
  if (!payload.ok) throw Error('下载失败 ' + payload.status)
  const data = Buffer.from(await payload.arrayBuffer())
  if (createHash('sha512').update(data).digest('hex') !== sha512) throw Error('SHA-512 校验失败')
  const exe = join(dir, 'antigravity')
  if (url.includes('.tar.gz')) {
    writeFileSync(join(dir, 'release.tar.gz'), data)
    execFileSync('/usr/bin/tar', ['-xzf', 'release.tar.gz', 'antigravity'], { cwd: dir })
  } else writeFileSync(exe, data)
  chmodSync(exe, 0o700)
  execFileSync('/usr/bin/codesign', ['--verify', '--strict', exe])
  renameSync(exe, join(out, 'agy'))
  console.log('已校验并安装 Antigravity CLI', version, '首次登录可运行 .axu/bin/agy')
} finally {
  rmSync(dir, { recursive: true, force: true })
}
