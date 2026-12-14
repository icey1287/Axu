// Opt-in integration test. Downloads two small, versioned public packages
// under a temporary library, without opening the real Axu workspace.
import { mkdtempSync, mkdirSync, realpathSync, rmSync, writeFileSync, existsSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import assert from 'node:assert/strict'
import { createRuntime } from '../server/runtime.js'
import { config } from '../server/config.js'
const root = realpathSync(mkdtempSync(join(tmpdir(), 'axu-dependencies-')))
const rt = createRuntime({
  home: join(root, 'home'),
  plugins: join(root, 'plugins'),
  projects: join(root, 'projects'),
  python: config.python,
})
const samples = [
  {
    runtime: 'node',
    dependencies: { 'is-number': '7.0.0' },
    file: 'main.cjs',
    code: "const check=require('is-number'); const input=JSON.parse(require('node:fs').readFileSync(0,'utf8'));console.log(JSON.stringify({text:check(input.text)?'number':'text'}))",
  },
  {
    runtime: 'python',
    dependencies: { six: '1.17.0' },
    file: 'main.py',
    code: 'import sys, json, six\nx=json.load(sys.stdin)["text"]\nprint(json.dumps({"text":"number" if isinstance(x,six.string_types) and x.isdigit() else "text"}))',
  },
]
try {
  for (const { runtime, dependencies, file, code } of samples) {
    const folder = join(root, runtime + '-example')
    mkdirSync(folder)
    const m = {
      api: 3,
      name: runtime + '示例',
      description: '是否为数字',
      version: '1.0.0',
      command: 'check' + runtime,
      runtime,
      dependencies,
      tests: [{ input: '12', contains: 'number' }],
    }
    writeFileSync(join(folder, 'axu.json'), JSON.stringify(m))
    writeFileSync(join(folder, file), code)
    const { hash, slug } = rt.plugins.importPackage(folder)
    const dir = join(root, 'home', 'runtimes', slug)
    assert.equal(existsSync(dir), false)
    await rt.plugins.enable(hash)
    assert.equal((await rt.plugins.invoke(slug, rt.db.space(1), 'foo')).body, 'text')
    const path = join(dir, hash, file)
    writeFileSync(path, '')
    await assert.rejects(rt.plugins.query(slug, rt.db.space(1), '12'), /变化/)
    rt.plugins.uninstall(slug, hash)
    assert.equal(existsSync(dir), false)
    console.log(runtime, '隔离安装、试跑、查询、改动校验和卸载 ✓')
  }
} finally {
  await rt.close()
  rmSync(root, { recursive: true, force: true })
}
