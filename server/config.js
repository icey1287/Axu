import { existsSync } from 'node:fs'
import { resolve, dirname } from 'node:path'
import { fileURLToPath } from 'node:url'
import { homedir } from 'node:os'

export const root = resolve(dirname(fileURLToPath(import.meta.url)), '..')
export const library = resolve(homedir(), 'Library', 'Application Support', 'Axu')
const file = process.env.AXU_CONFIG || resolve(root, '.env')
if (existsSync(file)) process.loadEnvFile(file)
else if (!process.env.AXU_CONFIG && existsSync(resolve(library, '.env')))
  process.loadEnvFile(resolve(library, '.env'))
const env = process.env
const desktopCLI = '/Applications/ChatGPT.app/Contents/Resources/codex-cli/CodexCLI.app/Contents/MacOS/codex'
const api = (address) => {
  const u = new URL(address)
  if (u.username || u.password || u.search || u.hash) throw new Error('模型地址请勿包含凭据、参数或片段')
  if (
    u.protocol !== 'https:' &&
    !(u.protocol === 'http:' && ['127.0.0.1', 'localhost', '[::1]'].includes(u.hostname))
  ) {
    throw new Error('请通过 HTTPS 或本机地址连接模型')
  }
  return u.href.replace(/\/+$/, '')
}
const discovery = 'https://discovery-api.intern-ai.org.cn'
const base = api(env.AXU_BASE || discovery + '/v1')
const routerBase = api(env.AXU_ROUTER_BASE || base).replace(/\/v1$/, '')
// Switching to a different provider must never send its key to the old
// decision service. A shared key is only valid on the very same origin.
const sharedOrigin = new URL(base).origin === new URL(routerBase).origin
const router = sharedOrigin
  ? (env.AXU_ROUTER ?? (new URL(base).origin === discovery ? 'intern-decision-4b' : ''))
  : ''
export const config = {
  key: env.AXU_API_KEY || '',
  base,
  model: env.AXU_MODEL || 'deepseek-v4.1-flash-1017',
  router,
  routerBase,
  home: resolve(root, env.AXU_HOME || library),
  settingsFile: file,
  chrome: env.AXU_CHROME || '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
  codex: env.AXU_CODEX || (existsSync(desktopCLI) ? desktopCLI : 'codex'),
  python: env.AXU_PYTHON || 'python3',
  plugins: resolve(env.AXU_PLUGINS || resolve(homedir(), 'Axu', 'Plugins')),
  projects: resolve(env.AXU_PROJECTS || resolve(homedir(), 'Axu', 'Projects')),
  weixin: 'https://ilinkai.weixin.qq.com',
}
