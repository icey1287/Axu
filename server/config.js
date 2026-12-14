import { existsSync, readFileSync } from 'node:fs'
import { parseEnv } from 'node:util'
import { modelConfig } from './model-settings.js'
import { resolve, dirname } from 'node:path'
import { fileURLToPath } from 'node:url'
import { homedir } from 'node:os'

export const root = resolve(dirname(fileURLToPath(import.meta.url)), '..')
export const library = resolve(homedir(), 'Library', 'Application Support', 'Axu')
const project = resolve(root, '.env')
const file = process.env.AXU_CONFIG || (existsSync(project) ? project : resolve(library, '.env'))
const saved = existsSync(file) ? parseEnv(readFileSync(file, 'utf8')) : {}
const env = { ...saved, ...process.env }
const desktopCLI = '/Applications/ChatGPT.app/Contents/Resources/codex-cli/CodexCLI.app/Contents/MacOS/codex'
export const config = {
  ...modelConfig(saved, process.env),
  reader: process.env.AXU_READER,
  home: resolve(root, env.AXU_HOME || library),
  settingsFile: file,
  chatBinaries: { codex: env.AXU_CHAT_CODEX, dsh: env.AXU_CHAT_DSH, agy: env.AXU_CHAT_AGY },
  chrome: env.AXU_CHROME || '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
  codex: env.AXU_CODEX || (existsSync(desktopCLI) ? desktopCLI : 'codex'),
  python: env.AXU_PYTHON || 'python3',
  plugins: resolve(env.AXU_PLUGINS || resolve(homedir(), 'Axu', 'Plugins')),
  projects: resolve(env.AXU_PROJECTS || resolve(homedir(), 'Axu', 'Projects')),
  weixin: 'https://ilinkai.weixin.qq.com',
}
