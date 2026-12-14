import { build } from 'esbuild'
import { cpSync, existsSync, mkdirSync, readFileSync, readdirSync, writeFileSync } from 'node:fs'
import { join, dirname } from 'node:path'
import { fileURLToPath } from 'node:url'

const root = fileURLToPath(new URL('../', import.meta.url))
export async function bundle(target) {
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
  const common = {
    platform: 'node',
    target: 'node22',
    absWorkingDir: root,
    bundle: true,
    minify: true,
    legalComments: 'eof',
    metafile: true,
    logLevel: 'warning',
  }
  const outdir = join(target, 'server')
  const core = await build({
    ...common,
    entryPoints: ['server/main.js', 'server/sandbox.js'],
    outdir,
    external,
    format: 'esm',
    splitting: true,
    banner: {
      js: "import {createRequire as _axuRequire} from 'node:module';import {fileURLToPath as _axuPath} from 'node:url';import {dirname as _axuDir} from 'node:path';const require=_axuRequire(import.meta.url),__filename=_axuPath(import.meta.url),__dirname=_axuDir(__filename);",
    },
  })
  const music = await build({
    ...common,
    entryPoints: ['server/pitch.js'],
    outdir,
    format: 'esm',
    mainFields: ['module', 'main'],
    banner: {
      js: "import {createRequire as _axuRequire} from 'node:module';const require=_axuRequire(import.meta.url);",
    },
  })
  const packages = new Set(external.map((name) => join(root, 'node_modules', name)))
  for (const input of [...Object.keys(core.metafile.inputs), ...Object.keys(music.metafile.inputs)]) {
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
