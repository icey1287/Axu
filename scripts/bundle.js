import { execFileSync } from 'node:child_process'
import { cpSync, existsSync, mkdirSync, readFileSync, readdirSync, writeFileSync } from 'node:fs'
import { join, dirname } from 'node:path'
import { fileURLToPath } from 'node:url'

const root = fileURLToPath(new URL('../', import.meta.url))
export function bundle(target, temp) {
  const cp = (rel, path = rel, filter) =>
    cpSync(join(root, rel), join(target, path), {
      recursive: true,
      filter: filter || ((f) => !f.includes('__pycache__') && !/\.pyc$|\.DS_Store$/.test(f)),
    })
  mkdirSync(target, { recursive: true })
  writeFileSync(
    join(target, 'package.json'),
    JSON.stringify({ name: 'axu-core', type: 'module', private: true }),
  )
  for (const file of ['LICENSE', 'plugins', 'bridge', 'server/schema.sql', 'docs/plugin-sdk.md']) cp(file)
  cp('node_modules/@spotify/basic-pitch/model', 'model')
  const external = ['playwright-core', '@jitl/quickjs-wasmfile-release-asyncify', '@jitl/quickjs-ffi-types']
  for (const name of external) {
    const path = 'node_modules/' + name
    cp(
      path,
      path,
      (f) => !/\.(map|d\.ts|d\.mts)$/.test(f) && !f.includes('/lib/vite') && !f.includes('/.bin'),
    )
  }
  // Keep package-relative URLs stable across code splitting. The app uses
  // local modules for MIDI, the model and Playwright only on demand.
  const esbuild = fileURLToPath(import.meta.resolve('@esbuild/darwin-arm64/bin/esbuild'))
  const metadata = join(temp, 'inputs.json')
  const banner = "import {createRequire as _axuRequire} from 'node:module';"
  const requireLine = 'const require=_axuRequire(import.meta.url)'
  const inputs = new Set()
  function build(...args) {
    execFileSync(
      esbuild,
      [
        '--platform=node',
        '--target=node22',
        '--bundle',
        '--minify',
        '--format=esm',
        '--legal-comments=eof',
        '--log-level=warning',
        '--outdir=' + join(target, 'server'),
        '--metafile=' + metadata,
        ...args,
      ],
      { cwd: root, stdio: 'inherit' },
    )
    for (const input of Object.keys(JSON.parse(readFileSync(metadata, 'utf8')).inputs)) inputs.add(input)
  }
  build(
    'server/main.js',
    'server/sandbox.js',
    '--splitting',
    ...external.map((name) => '--external:' + name),
    '--banner:js=' +
      banner +
      "import {fileURLToPath as _axuPath} from 'node:url';import {dirname as _axuDir} from 'node:path';" +
      requireLine +
      ',__filename=_axuPath(import.meta.url),__dirname=_axuDir(__filename);',
  )
  build('server/pitch.js', '--main-fields=module,main', '--banner:js=' + banner + requireLine + ';')
  const packages = new Set(external.map((name) => join(root, 'node_modules', name)))
  for (const input of inputs) {
    if (!input.includes('node_modules/')) continue
    let path = dirname(join(root, input))
    while (path !== root && !existsSync(join(path, 'package.json'))) path = dirname(path)
    if (path !== root) packages.add(path)
  }
  const notices = []
  for (const path of [...packages].sort()) {
    const meta = JSON.parse(readFileSync(join(path, 'package.json')))
    notices.push([meta.name, meta.version, meta.license].filter(Boolean).join(' · '))
    for (const name of readdirSync(path).filter((n) => /^(NOTICE|LICENSE|LICENCE)(\.(txt|md))?$/i.test(n))) {
      notices.push(readFileSync(join(path, name), 'utf8'))
    }
  }
  writeFileSync(join(target, 'THIRD_PARTY.txt'), notices.join('\n\n'))
}
