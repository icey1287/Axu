import { openStore } from './store.js'
import { createJobs } from './jobs.js'
import { createHarness } from './harness.js'
import { createWatches } from './watches.js'
import { createBrowser } from './browser.js'
import { createPlugins } from './plugins.js'
import { createRoutines } from './routines.js'
import { createWeixin } from './weixin.js'
import { setTimeout as delay } from 'node:timers/promises'

export function createRuntime(config, dependencies = {}) {
  const db = openStore(config.home, dependencies.changed)
  let wx
  const options = { ...dependencies, db, config, notify: (owner, body) => wx?.notify(owner, body) }
  const plugins = createPlugins(options)
  plugins.init()
  const jobs = createJobs({ ...options, plugins })
  const routines = createRoutines({ ...options, plugins })
  const watches = createWatches(options)
  const browse = createBrowser(config, dependencies.read, dependencies.model)
  const harness = createHarness({ ...options, jobs, watches, routines, browse, plugins })
  wx = createWeixin({ ...options, submit: harness.submit })
  let stopped = false
  let stopObserving
  function start() {
    stopObserving = plugins.observe(dependencies.changed)
    wx.start()
    jobs.start()
    watches.start()
    routines.start()
  }
  async function close() {
    if (stopped) return
    stopped = true
    stopObserving?.()
    wx.close()
    harness.close()
    jobs.close()
    watches.close()
    routines.close()
    while (wx.busy() || harness.busy().length || jobs.busy() || watches.busy() || routines.busy())
      await delay(20)
    db.close()
  }
  return { config, db, jobs, plugins, routines, watches, harness, wx, start, close }
}
