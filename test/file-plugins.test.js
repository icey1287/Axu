import { test } from 'node:test'
import assert from 'node:assert/strict'
import { existsSync, writeFileSync, readFileSync, mkdtempSync, rmSync } from 'node:fs'
import { join } from 'node:path'
import { tmpdir } from 'node:os'
import { strToU8, zipSync, unzipSync } from 'fflate'
import { createRuntime } from '../server/runtime.js'
import { createController } from '../server/controller.js'

const spec = {
  api: 2,
  name: '大写助手',
  version: '1.0.0',
  description: '把文本转成大写',
  converter: { input: 'file', suffix: 'txt', label: '大写文本' },
}
const script = String.raw`
const fs=require('node:fs')
async function convert(){
  const data=[]
  for await(const chunk of process.stdin)data.push(chunk)
  let text = process.argv.includes('--test')?'test':Buffer.concat(data).toString()
  process.stdout.write(JSON.stringify({base64:Buffer.from(text.toUpperCase()).toString('base64'),summary:'已转换'}))
}
convert()
`
function app(t) {
  const dir = mkdtempSync(join(tmpdir(), 'axu-file-plugin-'))
  const config = {
    home: join(dir, 'db'),
    userHome: dir,
    plugins: join(dir, 'plugins'),
    projects: join(dir, 'projects'),
    backend: 'offline',
  }
  const rt = createRuntime(config)
  const call = createController(rt)
  const path = join(dir, 'source.txt')
  writeFileSync(path, 'study')
  const install = async (code = script, manifest = spec, more = {}) => {
    const archive = join(dir, 'example.zip')
    writeFileSync(
      archive,
      zipSync({
        'example/axu.json': strToU8(JSON.stringify(manifest)),
        'example/convert.cjs': strToU8(code),
        ...more,
      }),
    )
    return call('importPlugin', { path: archive })
  }
  t.after(async () => {
    await rt.close()
    rmSync(dir, { recursive: true, force: true })
  })
  return { call, rt, install, dir, path }
}
test('独立文件插件在导入和启用前不运行，只处理用户选择的文件，卸载后保留作品', async (t) => {
  const { call, rt, install, path } = app(t)
  let state = await call('state')
  assert.deepEqual(state.artifacts, [])
  assert.ok(!state.plugins.some((p) => p.manifest?.converter))
  const { slug, hash } = await install()
  assert.equal((await install()).existing, true)
  const action = (action) => call('plugin', { action, slug, hash })
  const convert = () => call('convertFile', { space: 1, path, slug, hash })
  await assert.rejects(convert, /启用/)
  assert.equal((await action('test')).count, 1)
  await action('enable')
  assert.ok(!rt.plugins.queries().some((p) => p.slug === slug))
  assert.equal(rt.plugins.match(spec.name), null)
  assert.equal((await call('state')).plugins.find((p) => p.slug === slug).enabled, true)
  const { id } = await convert()
  const output = await call('exportArtifact', { id })
  assert.equal(output.name, 'source.txt')
  assert.equal(Buffer.from(output.base64, 'base64').toString(), 'STUDY')
  assert.equal(readFileSync(path, 'utf8'), 'study')
  assert.equal((await call('state', { space: 2 })).artifacts.length, 0)
  const encoded = await call('exportPlugin', { hash })
  assert.equal(
    Buffer.from(unzipSync(Buffer.from(encoded.base64, 'base64'))['example/convert.cjs']).toString(),
    script,
  )
  await action('disable')
  await assert.rejects(convert, /启用/)
  await action('enable')
  await action('uninstall')
  assert.equal(existsSync(rt.plugins.pathFor(slug)), false)
  assert.ok(!(await call('state')).plugins.some((p) => p.slug === slug))
  assert.equal(rt.db.get('select count(*) n from releases where slug=?', slug).n, 0)
  await assert.rejects(convert)
  assert.deepEqual(await call('exportArtifact', { id }), output)
  await call('removeArtifact', { id })
  assert.equal((await call('state')).artifacts.length, 0)
})

test('文件插件不继承本机权限或账号设置，无法读写旁边文件、执行程序或联网', async (t) => {
  const { call, install, path } = app(t)
  const guard = [
    'const blocked = fn => {try {fn();process.exit(3)}catch{}}',
    'if (process.env.AXU_CONFIG || process.env.HOME || process.env.NODE_OPTIONS) process.exit(4)',
    "blocked(()=>require('node:fs').readFileSync(" + JSON.stringify(path) + '))',
    "blocked(()=>require('node:fs').writeFileSync(" + JSON.stringify(path) + ",'overwritten'))",
    "blocked(()=>require('node:child_process').execFileSync('/bin/echo',['hello']))",
    "require('node:net').connect({host:'127.0.0.1',port:9}).on('connect',()=>process.exit(6)).on('error',e=>{if(!['EACCES','EPERM','ERR_ACCESS_DENIED'].includes(e.code))process.exit(5)})",
  ].join('\n')
  const { slug, hash } = await install(guard + '\n' + script)
  await call('plugin', { slug, hash, action: 'enable' })
  assert.equal(readFileSync(path, 'utf8'), 'study')
})

test('拒绝混合可执行入口、越权能力与变更后未复核的代码，运行时可取消', async (t) => {
  const { install, call, rt, path } = app(t)
  await assert.rejects(install(script, spec, { 'example/index.js': strToU8('function run(){}') }))
  await assert.rejects(install(script, { ...spec, permissions: ['web'] }))
  await assert.rejects(install(script, { ...spec, converter: { ...spec.converter, suffix: '../out' } }))
  await assert.rejects(install(script, { ...spec, converter: { ...spec.converter, suffix: 'command' } }))
  const { slug, hash } = await install("if (!process.argv.includes('--test'))while(true){}\n" + script)
  await call('plugin', { slug, hash, action: 'enable' })
  const result = call('convertFile', { space: 1, path, slug, hash })
  const failure = assert.rejects(result, /取消|停止/)
  await new Promise((ok) => setTimeout(ok, 130))
  await call('cancelConversion', { slug })
  await failure
  writeFileSync(join(rt.plugins.pathFor(slug), 'convert.cjs'), script)
  await assert.rejects(call('convertFile', { space: 1, path, slug, hash }), /变化|审阅|更新|版本/)
  assert.equal((await call('state')).artifacts.length, 0)
})
