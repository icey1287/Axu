import {existsSync} from 'node:fs'
import {resolve} from 'node:path'

if (existsSync('.env')) process.loadEnvFile('.env')
const env = process.env
export const config = {
  key: env.AXU_API_KEY || '',
  base: env.AXU_BASE || 'https://discovery-api.intern-ai.org.cn/v1',
  model: env.AXU_MODEL || 'deepseek-v4.1-flash-1017',
  router: env.AXU_ROUTER ?? 'intern-decision-4b',
  routerBase: env.AXU_ROUTER_BASE || 'https://discovery-api.intern-ai.org.cn',
  home: resolve(env.AXU_HOME || '.axu'),
  port: Number(env.AXU_PORT || 4317),
  chrome: env.AXU_CHROME || '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome'
}
