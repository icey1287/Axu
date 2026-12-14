import { randomUUID } from 'node:crypto'
import {
  existsSync,
  mkdirSync,
  readFileSync,
  writeFileSync,
  renameSync,
  lstatSync,
  unlinkSync,
} from 'node:fs'
import { join } from 'node:path'
import { homedir } from 'node:os'
import { fileURLToPath } from 'node:url'
import { need, UserError } from './errors.js'
import { sidecarDir } from './desktop.js'

// This module runs only on explicit requests from native settings or the
// developer setup script. No provider configuration enters a model prompt.
const identifier = (space) => 'axu-desktop-' + space.id
const root = (c) => c.sidecarConfig || join(homedir(), '.gemini', 'config')
const file = (c) => join(root(c), 'config.json')
const manifest = (c, id) => join(root(c), 'sidecars', id, 'sidecar.json')
const record = (data) => data && typeof data === 'object' && !Array.isArray(data)
function current(c) {
  if (!existsSync(file(c))) return { settings: {}, original: null }
  try {
    if (!lstatSync(file(c)).isFile()) throw Error()
    const original = readFileSync(file(c), 'utf8')
    const settings = JSON.parse(original)
    if (!record(settings) || (settings.sidecars !== undefined && !record(settings.sidecars))) throw Error()
    return { settings, original }
  } catch {
    throw new UserError('无法读取 Antigravity 的现有设置，未更改配置。')
  }
}
const valid = (id) => typeof id === 'string' && id.length <= 200 && /^[^\s\p{C}]+$/u.test(id)
function options(c, settings) {
  const seen = new Set(),
    rows = []
  for (const [source, value] of Object.entries(settings.sidecars || {})) {
    if (!/^[\w-]+$/.test(source) || !valid(value?.projectId) || seen.has(value.projectId)) continue
    try {
      const name = JSON.parse(readFileSync(manifest(c, source), 'utf8')).display_name
      if (typeof name === 'string' && name.trim() && !name.includes(value.projectId)) {
        rows.push({ source, name: name.trim().slice(0, 72) })
        seen.add(value.projectId)
      }
    } catch {}
  }
  return rows
}
export function sidecarProjects(c, space) {
  const { settings } = current(c)
  return { bound: !!settings.sidecars?.[identifier(space)]?.enabled, projects: options(c, settings) }
}
function replace(path, data) {
  const tmp = path + '.axu-' + randomUUID()
  try {
    writeFileSync(tmp, JSON.stringify(data, null, 2) + '\n', { mode: 0o600, flag: 'wx', flush: true })
    renameSync(tmp, path)
  } finally {
    if (existsSync(tmp)) unlinkSync(tmp)
  }
}

export function configureSidecar(c, space, { projectId, source, disconnect = false }) {
  const { settings, original } = current(c)
  const key = identifier(space)
  settings.sidecars ??= {}
  if (disconnect) {
    need(settings.sidecars[key], '此工作区尚未连接。')
    delete settings.sidecars[key]
  } else {
    if (source) {
      need(
        options(c, settings).some((item) => item.source === source),
        '找不到原来的项目，请重新选择。',
      )
      projectId = settings.sidecars[source].projectId
    }
    need(valid(projectId), '请选择已有项目或填写 Antigravity 的项目标识。')
    settings.sidecars[key] = { enabled: true, projectId }
  }
  try {
    if (original != null)
      writeFileSync(file(c) + '.axu-backup-' + randomUUID(), original, { mode: 0o600, flag: 'wx' })
    if (!disconnect) {
      const dir = join(root(c), 'sidecars', key)
      mkdirSync(dir, { recursive: true, mode: 0o700 })
      if (!lstatSync(dir).isDirectory()) throw Error()
      replace(manifest(c, key), {
        display_name: '阿序 · ' + space.name,
        command: process.execPath,
        args: [fileURLToPath(new URL('../bridge/antigravity.mjs', import.meta.url)), sidecarDir(c, space.id)],
        restart_policy: 'always',
      })
    }
    if (original !== null && readFileSync(file(c), 'utf8') !== original) throw Error()
    replace(file(c), settings)
  } catch {
    throw new UserError('无法保存桌面连接。请检查 Antigravity 的配置和文件权限。')
  }
  return { ok: true }
}
