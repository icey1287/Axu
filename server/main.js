import { serve } from '@hono/node-server'
import { config, root } from './config.js'
import { createRuntime } from './runtime.js'
import { createApp } from './api.js'

process.umask(0o077)
process.chdir(root)
const runtime = createRuntime(config)
const app = createApp(runtime)
const server = serve({ fetch: app.fetch, hostname: '127.0.0.1', port: config.port }, () => {
  runtime.start()
  console.log('阿序 · http://127.0.0.1:' + config.port)
})
server.on('error', (e) => {
  console.error(e.code === 'EADDRINUSE' ? '端口已被占用，阿序可能已在运行。' : '启动失败 ' + e.code)
  process.exit(1)
})
let quitting = false
async function stop() {
  if (quitting) return
  quitting = true
  const timer = setTimeout(() => process.exit(1), 15000)
  server.close()
  await runtime.close()
  clearTimeout(timer)
  process.exit(0)
}
process.on('SIGINT', stop)
process.on('SIGTERM', stop)
