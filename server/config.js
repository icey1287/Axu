import { existsSync } from 'node:fs'
import { resolve, dirname } from 'node:path'
import { fileURLToPath } from 'node:url'
import { homedir } from 'node:os'

export const root = resolve(dirname(fileURLToPath(import.meta.url)), '..')
const file = resolve(root, '.env')
if (existsSync(file)) process.loadEnvFile(file)
const env = process.env
const api = (address) => {
  const u = new URL(address)
  if (
    u.protocol !== 'https:' &&
    !(u.protocol === 'http:' && ['127.0.0.1', 'localhost', '[::1]'].includes(u.hostname))
  ) {
    throw new Error('请通过 HTTPS 或本机地址连接模型')
  }
  return u.href.replace(/\/+$/, '')
}
export const config = {
  key: env.AXU_API_KEY || '',
  base: api(env.AXU_BASE || 'https://discovery-api.intern-ai.org.cn/v1'),
  model: env.AXU_MODEL || 'deepseek-v4.1-flash-1017',
  router: env.AXU_ROUTER ?? 'intern-decision-4b',
  routerBase: api(env.AXU_ROUTER_BASE || 'https://discovery-api.intern-ai.org.cn').replace(/\/v1$/, ''),
  home: resolve(root, env.AXU_HOME || '.axu'),
  port: Number(env.AXU_PORT || 4317),
  chrome: env.AXU_CHROME || '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
  codex: env.AXU_CODEX || 'codex',
  agy: env.AXU_AGY || (existsSync(resolve(root, '.axu/bin/agy')) ? resolve(root, '.axu/bin/agy') : 'agy'),
  projects: resolve(env.AXU_PROJECTS || resolve(homedir(), 'Documents', 'Axu')),
  weixin: 'https://ilinkai.weixin.qq.com',
}
if (!Number.isInteger(config.port) || config.port < 1 || config.port > 65535)
  throw new Error('AXU_PORT 需要在 1–65535 之间')
