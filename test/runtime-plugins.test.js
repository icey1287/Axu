import test from 'node:test'
import assert from 'node:assert/strict'
import {
  readFileSync,
  writeFileSync,
  mkdtempSync,
  mkdirSync,
  realpathSync,
  rmSync,
  readdirSync,
  existsSync,
} from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { createRuntime } from '../server/runtime.js'
import { createController } from '../server/controller.js'
import { unzipSync } from 'fflate'
import { pluginRequest } from '../server/plugin-actions.js'

const info = {
  api: 3,
  name: '词条计数',
  description: '计算文本长度',
  version: '1.0.0',
  runtime: 'python',
  dependencies: {},
  command: '词长',
  triggers: ['算一下词长'],
  example: 'abc',
  tests: [{ input: 'abc', contains: '3' }],
}
const script = String.raw`import json,sys,os
obj=json.load(sys.stdin)
assert not os.environ.get("AXU_CONFIG")
print(json.dumps({"text":str(len(obj["text"]))}))`
const transform = {
  api: 3,
  name: '大写转换',
  description: '本机转换',
  version: '1.0.0',
  runtime: 'node',
  converter: { input: 'file', suffix: 'txt', label: '英文大写' },
  dependencies: {},
}
const converter =
  "const fs=require('node:fs');const s=fs.readFileSync(0,'utf8')||'test'; console.log(JSON.stringify({base64:Buffer.from(s.toUpperCase()).toString('base64')}))"
const blocks = (m, code) =>
  [
    '\x60\x60\x60json',
    JSON.stringify(m),
    '\x60\x60\x60',
    '\x60\x60\x60' + (m.runtime === 'python' ? 'python' : 'js'),
    code,
    '\x60\x60\x60',
  ].join('\n')
function setup(t, dependencies = {}) {
  const root = realpathSync(mkdtempSync(join(tmpdir(), 'axu-env-')))
  const config = {
    home: join(root, 'db'),
    plugins: join(root, 'plugins'),
    projects: join(root, 'projects'),
    userHome: root,
    backend: 'offline',
    python: '/usr/bin/python3',
  }
  const r = createRuntime(config, dependencies)
  const call = createController(r)
  const stage = (name, m, code) => {
    mkdirSync(r.plugins.pathFor(name), { recursive: true })
    return r.plugins.stage(name, blocks(m, code), r.plugins.fingerprint(name))
  }
  t.after(async () => {
    await r.close()
    rmSync(root, { recursive: true, force: true })
  })
  return { ...r, call, stage, root }
}
test('Python 文本适配器可在微信和 Mac 试跑、启用、更新、回退并确认卸载，源码包不包含安装环境', async (t) => {
  const { plugins, root, stage, harness } = setup(t)
  const say = (text, via = 'wx:sample') => harness.submit({ text, via })
  const { item } = await stage('counting', info, script)
  assert.ok(!plugins.active(item.slug))
  const result = await say('试试词条计数 你好')
  assert.match(result.body, /2/)
  assert.match((await say('好')).body, /已启用/)
  assert.equal((await say('算一下词长 axu', 'mac')).body, '3')
  const second = await stage(
    'counting',
    { ...info, version: '2.0.0' },
    script.replace('str(len', '"v2 "+str(len'),
  )
  assert.equal((await say('算一下词长 axu')).body, '3')
  await plugins.enable(second.item.hash)
  assert.equal(await plugins.query('counting', { id: 1, name: '示例' }, 'word'), 'v2 4')
  assert.deepEqual(Object.keys(unzipSync(plugins.exportPackage(second.item.hash).bytes)).sort(), [
    'counting/axu.json',
    'counting/main.py',
  ])
  assert.match((await say('回退词条计数插件')).body, /上一版/)
  assert.equal((await say('算一下词长 axu')).body, '3')
  assert.match((await say('卸载词条计数插件')).body, /卸载/)
  assert.ok(plugins.active(item.slug))
  await say('好')
  assert.equal(plugins.active(item.slug), undefined)
  assert.ok(!existsSync(plugins.pathFor('counting')))
  assert.ok(!existsSync(join(root, 'db', 'runtimes', 'counting')))
})
test('文件插件可从 Desktop 适配、使用本地文件并回退，未启用时不执行用户文件', async (t) => {
  const { call, stage, root, plugins } = setup(t)
  const { item } = await stage('uppercase', transform, converter)
  const path = join(root, 'original.txt')
  writeFileSync(path, 'Axu')
  const run = async (hash) => {
    const { id } = await call('convertFile', { space: 1, path, slug: 'uppercase', hash })
    const { base64 } = await call('exportArtifact', { id })
    return Buffer.from(base64, 'base64').toString()
  }
  await assert.rejects(run(item.hash))
  await plugins.enable(item.hash)
  assert.equal(await run(item.hash), 'AXU')
  const newer = await stage(
    'uppercase',
    { ...transform, version: '2.0.0' },
    converter.replace('toUpperCase', 'toLowerCase'),
  )
  await plugins.enable(newer.item.hash)
  assert.equal(await run(newer.item.hash), 'axu')
  plugins.rollback('uppercase')
  assert.equal(await run(item.hash), 'AXU')
  assert.equal(readFileSync(path, 'utf8'), 'Axu')
})
test('适配现有公开项目时只读用户提供的文档，带上对应运行规则，候选不会擅自安装依赖', async (t) => {
  const seen = []
  const { plugins, stage } = setup(t, {
    read: async (c, url) => {
      seen.push(url)
      return { text: 'Example parse(data) accepts utf-8', title: 'Example', url, links: [] }
    },
  })
  const text = '帮我把 https://example.org/library 这个开源项目适配成阿序插件，使用 Python'
  assert.ok(pluginRequest(text))
  const brief = await plugins.brief('adapter', text)
  assert.match(brief, /parse\(data\)/)
  assert.match(brief, /main\.py/)
  assert.deepEqual(seen, ['https://example.org/library'])
  const { item, body } = await stage(
    'adapter',
    { ...info, dependencies: { six: '1.17.0' }, project: 'https://example.org/library' },
    script,
  )
  assert.match(body, /six/)
  assert.doesNotMatch(body, /都通过了/)
  assert.ok(!plugins.active(item.slug))
})
test('拒绝命令、非固定版本和依赖路径，隔离插件读取其他文件、启动进程与联网', async (t) => {
  const { stage, root } = setup(t)
  for (const dependencies of [
    { '../abc': '1.2.3' },
    { x: 'git+https://example.org' },
    { six: '^1.1.0' },
    { 'a;echo x': '1.2.3' },
  ]) {
    await assert.rejects(stage('invalid', { ...info, dependencies }, script))
  }
  const secret = join(root, 'private.txt')
  writeFileSync(secret, 'not for this plugin')
  for (const action of [
    'open(' + JSON.stringify(secret) + ').read()',
    'import subprocess;subprocess.run(["/bin/echo","hi"],check=True)',
    'import socket;socket.socket().connect(("127.0.0.1",1))',
  ]) {
    await assert.rejects(stage('safety', info, action + '\n' + script))
  }
  await assert.rejects(
    stage(
      'safety',
      transform,
      "require('node:fs').readFileSync(" + JSON.stringify(secret) + ');' + converter,
    ),
  )
})

test('微信自然语言确认派工，Desktop 模拟返回的 Python 版本通过试跑后启用，更新后原入口可回退', async (t) => {
  const seen = []
  const { harness, jobs, plugins } = setup(t, {
    read: async (_, url) => ({ url, text: '示例项目的公开用法', links: [] }),
    runAgent: async (bin, job, signal, report) => {
      seen.push(job.instruction)
      report({ event: 'prepared', threadId: 'synthetic-project', cursor: 1 })
      report({ event: 'opened' })
      return seen.length === 1
        ? blocks(info, script)
        : blocks({ ...info, version: '2.0.0' }, script.replace('str(len', '"count:"+str(len'))
    },
  })
  const talk = (text) => harness.submit({ text, via: 'wx:sample' })
  async function delegate(text) {
    const offer = await talk(text)
    assert.ok(offer.meta.job, offer.body)
    assert.equal(jobs.get(offer.meta.job).status, 'pending')
    await talk('好')
    for (let i = 0; i < 300 && jobs.busy(); i++) await new Promise((resolve) => setTimeout(resolve, 50))
    const job = jobs.get(offer.meta.job)
    assert.equal(job.status, 'done', job.result)
    assert.match((await talk('好')).body, /启用/)
    return job.plugin
  }
  const slug = await delegate(
    '帮我把 https://example.org/opensource 这个开源项目适配成阿序插件，算一段文字的长度',
  )
  assert.match(seen[0], /示例项目的公开用法/)
  assert.equal((await talk('算一下词长 阿序')).body, '2')
  assert.equal(await delegate('给词条计数插件增加结果前缀'), slug)
  assert.equal((await talk('算一下词长 阿序')).body, 'count:2')
  await talk('回退词条计数插件')
  assert.equal(plugins.active(slug).manifest.version, '1.0.0')
})
