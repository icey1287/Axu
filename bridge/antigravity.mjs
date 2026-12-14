// Runs inside the official Antigravity Desktop sidecar environment.
// It uses the app-provided agentapi transport, never a headless model runner.
import { writeFileSync, readdirSync, readFileSync, renameSync, unlinkSync, mkdirSync } from 'node:fs'
import { execFile } from 'node:child_process'
import { promisify } from 'node:util'
import { join } from 'node:path'
import { setTimeout as delay } from 'node:timers/promises'

const dir = process.argv[2]
mkdirSync(dir, { recursive: true, mode: 0o700 })
while (true) {
  writeFileSync(join(dir, 'heartbeat'), 'ready', { mode: 0o600 })
  for (const file of readdirSync(dir).filter((name) => /^task-\d+\.json$/.test(name))) {
    const source = join(dir, file),
      base = source.slice(0, -5)
    let receipt = { ok: false }
    try {
      renameSync(source, base + '.sending')
    } catch {
      continue
    }
    try {
      const { threadId, title, prompt } = JSON.parse(readFileSync(base + '.sending', 'utf8'))
      const args = threadId
        ? ['send-message', threadId, prompt]
        : ['new-conversation', '--title=' + title, '--', prompt]
      const { stdout } = await promisify(execFile)('agentapi', args, {
        timeout: 45000,
        maxBuffer: 1024 * 1024,
      })
      const id = threadId || stdout.match(/\b[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}\b/i)?.[0]
      receipt = { ok: true, id }
    } catch {}
    writeFileSync(base + '.tmp', JSON.stringify(receipt), { mode: 0o600 })
    renameSync(base + '.tmp', base + '.receipt')
    unlinkSync(base + '.sending')
  }
  await delay(1200)
}
