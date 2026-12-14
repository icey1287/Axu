import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { openStore } from '../server/store.js'

export function fixture(t) {
  const home = mkdtempSync(join(tmpdir(), 'axu-test-'))
  const db = openStore(home)
  t.after(() => {
    db.close()
    rmSync(home, { recursive: true, force: true })
  })
  return {
    db,
    home,
    config: { home, key: '', model: 'offline', router: '', projects: join(home, 'projects'), port: 4317 },
  }
}
