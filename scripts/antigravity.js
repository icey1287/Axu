import { config } from '../server/config.js'
import { configureSidecar } from '../server/desktop-settings.js'
import { openStore } from '../server/store.js'

const [space, projectId] = process.argv.slice(2)
if (!/^[1-9]\d*$/.test(space) || !projectId) throw Error('也可以在「设置 → 桌面任务」连接 Antigravity。')
const db = openStore(config.home)
try {
  const s = db.space(Number(space))
  configureSidecar(config, s, { projectId })
  console.log('已配置「' + s.name + '」的桌面接入，请重启 Antigravity Desktop。')
} finally {
  db.close()
}
