import { execFile } from 'node:child_process'
import { promisify } from 'node:util'
import { join, dirname, isAbsolute } from 'node:path'
import { existsSync, realpathSync, lstatSync, rmSync } from 'node:fs'
import { mkdtemp, mkdir, rename, writeFile, rm, realpath, readdir, lstat, readFile } from 'node:fs/promises'
import { createHash } from 'node:crypto'
import { need, UserError } from './errors.js'
import { entryName, validSlug } from './plugin-pack.js'

const execute = promisify(execFile)
const baseEnv = { LANG: 'en_US.UTF-8', PATH: '/usr/bin:/bin:/opt/homebrew/bin' }
const version = /^[a-f0-9]{64}$/
const pythonCommand =
  'import os,sys,json; print(json.dumps([os.path.realpath(sys.executable),os.path.realpath(sys.base_prefix)]))'
export const hasPackages = (m) => Object.keys(m.dependencies || {}).length > 0

// The trusted package manager runs before any source is written. It gets no
// user profile, tokens, install scripts, shell, repo or other plugin directory.
const installPolicy = String.raw`(version 1)
(deny default)
(allow sysctl-read file-read-metadata network-outbound)
(allow mach-lookup (global-name "com.apple.SystemConfiguration.configd")
 (global-name "com.apple.system.opendirectoryd.libinfo") (global-name "com.apple.trustd")
 (global-name "com.apple.trustd.agent") (global-name "com.apple.system.notification_center"))
(allow process-exec (literal (param "EXEC")))
(allow file-read* file-map-executable (subpath "/System/Library") (subpath "/usr/lib")
 (literal (param "EXEC")) (subpath (param "LIB")) (regex #"^/opt/homebrew/.*[.]dylib$"))
(allow file-read* (literal "/") (literal "/dev/urandom") (literal "/dev/random")
 (subpath "/private/etc") (subpath "/opt/homebrew/etc/ca-certificates")
 (subpath "/Library/Keychains/System.keychain") (subpath "/private/var/db/timezone"))
(allow file-read* file-write* (literal "/dev/null") (subpath (param "STAGE")))`

const workerPolicy = String.raw`(version 1)
(deny default)
(allow sysctl-read file-read-metadata)
(allow process-exec (literal (param "EXEC")))
(allow file-read* file-map-executable (literal (param "EXEC")) (subpath (param "LIB"))
 (subpath "/System/Library") (subpath "/usr/lib")
 (regex #"^/opt/homebrew/.*[.]dylib$") (subpath (param "STAGE")))
(allow file-read* (literal "/") (literal "/dev/urandom") (literal "/dev/random") (literal "/dev/null"))`

function sandbox({ exec, lib }, stage, policy, argv, options) {
  return execute(
    '/usr/bin/sandbox-exec',
    ['-D', 'EXEC=' + exec, '-D', 'LIB=' + lib, '-D', 'STAGE=' + stage, '-p', policy, exec, ...argv],
    {
      cwd: stage,
      env: baseEnv,
      killSignal: 'SIGKILL',
      maxBuffer: 8 * 1024 * 1024,
      ...options,
    },
  )
}
async function interpreter(c, runtime, signal) {
  if (runtime === 'node') return { exec: realpathSync(process.execPath), lib: realpathSync(process.execPath) }
  const py = [
    isAbsolute(c.python || '') ? c.python : null,
    '/opt/homebrew/bin/python3',
    '/usr/bin/python3',
  ].find((x) => x && existsSync(x))
  try {
    const { stdout } = await execute(py, ['-I', '-S', '-c', pythonCommand], {
      cwd: '/',
      env: baseEnv,
      signal,
      timeout: 10000,
    })
    const [exec, lib] = JSON.parse(stdout)
    need(
      isAbsolute(exec) && isAbsolute(lib) && lib !== '/' && lib !== '/usr' && lib !== '/opt/homebrew',
      'Python 安装目录过宽。',
    )
    const app = join(lib, 'Resources/Python.app/Contents/MacOS/Python')
    return { exec: existsSync(app) ? app : exec, lib }
  } catch {
    signal.throwIfAborted()
    throw new UserError('此插件需要 Python 3。请先在这台 Mac 上安装 Python 3。')
  }
}
async function install(m, engine, stage, signal) {
  const deps = Object.entries(m.dependencies)
  if (!deps.length) return
  const node = m.runtime === 'node'
  const manager = { ...engine }
  let args
  if (node) {
    const npm = ['/opt/homebrew/bin/npm', '/usr/local/bin/npm', join(dirname(process.execPath), 'npm')].find(
      existsSync,
    )
    need(npm, '这个插件需要 npm 来准备依赖，请先安装 Node.js 和 npm。')
    const cli = realpathSync(npm)
    need(cli.endsWith('/bin/npm-cli.js'), '找不到 npm 的命令入口。')
    manager.lib = dirname(dirname(cli))
    await writeFile(
      join(stage, 'package.json'),
      JSON.stringify({
        name: 'axu-local-tool',
        version: '1.0.0',
        private: true,
        dependencies: m.dependencies,
      }),
    )
    args = [
      '--openssl-config=/dev/null',
      cli,
      'install',
      '--ignore-scripts',
      '--no-bin-links',
      '--no-audit',
      '--no-fund',
      '--omit=dev',
      '--omit=optional',
      '--registry=https://registry.npmjs.org/',
      '--fetch-retries=1',
      '--no-update-notifier',
      '--cache=' + join(stage, 'cache'),
      '--userconfig=/dev/null',
      '--globalconfig=' + join(stage, 'empty.npmrc'),
    ]
  } else {
    args = [
      '-I',
      '-B',
      '-m',
      'pip',
      '--isolated',
      '--disable-pip-version-check',
      '--no-input',
      'install',
      '--target',
      join(stage, 'packages'),
      '--only-binary=:all:',
      '--no-compile',
      '--no-cache-dir',
      '--index-url',
      'https://pypi.org/simple/',
      '--retries',
      '1',
      ...deps.map(([name, v]) => name + '==' + v),
    ]
  }
  try {
    await sandbox(manager, stage, installPolicy, args, {
      signal,
      timeout: 120000,
      env: {
        ...baseEnv,
        HOME: stage,
        TMPDIR: stage,
        PIP_CONFIG_FILE: '/dev/null',
        NODE_OPTIONS: '--no-addons',
      },
    })
    await rm(join(stage, 'cache'), { force: true, recursive: true })
    if (node) {
      const lock = JSON.parse(await readFile(join(stage, 'package-lock.json'), 'utf8'))
      for (const [name, record] of Object.entries(lock.packages)) {
        if (!name) continue
        need(
          !record.link && record.integrity && record.resolved?.startsWith('https://registry.npmjs.org/'),
          '依赖来源不符合要求。',
        )
      }
    }
  } catch (e) {
    signal.throwIfAborted()

    if (e instanceof UserError) throw e
    throw new UserError(
      '依赖没有准备好。请检查 ' +
        (node ? 'npm 与 npm 公共仓库' : 'Python、pip 和适用的 PyPI wheel') +
        '，并核对版本。',
    )
  }
}

// Do not follow links out of the version directory. The seal also detects
// replacement of a dependency after the user has reviewed and enabled it.
async function seal(folder) {
  const sha = createHash('sha256')
  let size = 0,
    count = 0
  async function walk(path) {
    for (const name of (await readdir(path)).sort()) {
      const file = join(path, name),
        info = await lstat(file)
      need(++count < 30000 && (info.isDirectory() || info.isFile()), '依赖包含链接或文件过多。')
      sha.update(JSON.stringify([file.slice(folder.length), info.isFile() ? info.size : null]))
      if (info.isDirectory()) await walk(file)
      else {
        need((size += info.size) <= 400 * 1024 * 1024, '依赖超过 400 MB，请精简后再试。')
        sha.update(await readFile(file))
      }
    }
  }
  await walk(folder)
  return sha.digest('hex')
}
export function createEnvironments({ config, db }) {
  const base = join(config.home, 'runtimes')
  const controllers = new Map()
  const cancel = (slug) => controllers.get(slug)?.abort()
  const versions = (slug) => join(base, slug)
  const versionPath = ({ slug, hash }) => {
    need(validSlug.test(slug) && version.test(hash), '无效的插件版本。')
    return join(versions(slug), hash)
  }
  async function prepare(item, engine, signal, review) {
    const { manifest: m, hash, slug } = item
    const target = versionPath(item)
    const expected = db.get('SELECT seal FROM plugin_env WHERE hash=? AND slug=?', hash, slug)
    if (expected && existsSync(target)) {
      need(
        lstatSync(base).isDirectory() &&
          lstatSync(versions(slug)).isDirectory() &&
          lstatSync(target).isDirectory() &&
          (await seal(target)) === expected.seal,
        '运行环境已变化。请卸载后重新导入。',
      )
      return realpath(target)
    }
    need(review || !hasPackages(m), '插件依赖尚未准备好，请在插件页重新检查。')
    await mkdir(versions(slug), { recursive: true, mode: 0o700 })
    need(lstatSync(base).isDirectory() && lstatSync(versions(slug)).isDirectory(), '插件环境目录无效。')
    const stage = await realpath(await mkdtemp(join(versions(slug), '.install-')))
    try {
      await install(m, engine, stage, signal)
      signal.throwIfAborted()
      await writeFile(join(stage, entryName(m)), item.code, { flag: 'wx', mode: 0o600 })
      const signature = await seal(stage)
      signal.throwIfAborted()
      need(!existsSync(target), '运行环境未准备完整，请重新导入。')
      await rename(stage, target)
      db.run('INSERT OR REPLACE INTO plugin_env(hash,slug,seal) VALUES(?,?,?)', hash, slug, signature)
      return target
    } finally {
      await rm(stage, { recursive: true, force: true })
    }
  }
  async function run(item, data, { test = false, review = false, signal: parent } = {}) {
    const { slug, manifest: m } = item
    need(!controllers.has(slug), '插件正在运行，请稍后再试。')
    const ctrl = new AbortController()
    controllers.set(slug, ctrl)
    config.agentScope?.calls.add(ctrl)
    const signal = AbortSignal.any([parent, ctrl.signal, config.agentScope?.signal].filter(Boolean))
    try {
      const engine = await interpreter(config, m.runtime, signal)
      const folder = await prepare(item, engine, signal, test || review)
      signal.throwIfAborted()
      const script = join(folder, entryName(m))
      const args =
        m.runtime === 'node'
          ? [
              '--openssl-config=/dev/null',
              '--permission',
              '--no-addons',
              '--max-old-space-size=384',
              '--allow-fs-read=' + folder,
              script,
            ]
          : [
              '-I',
              '-B',
              '-S',
              '-c',
              'import sys,runpy,resource;resource.setrlimit(resource.RLIMIT_CPU,(30,30));sys.path.insert(0,"packages");sys.argv=sys.argv[1:];runpy.run_path(sys.argv[0],run_name="__main__")',
              script,
            ]
      if (test) args.push('--test')
      const worker = sandbox(engine, folder, workerPolicy, args, { timeout: test ? 30000 : 120000, signal })
      worker.child.stdin.on('error', () => {})
      worker.child.stdin.end(data)
      const result = await worker
      const out = JSON.parse(result.stdout)
      if (typeof out?.error === 'string') throw new UserError(out.error.slice(0, 220))
      return out
    } catch (e) {
      signal.throwIfAborted()

      if (e instanceof UserError) throw e
      throw new UserError('插件没有成功返回结果，请核对依赖、运行环境和输出格式。')
    } finally {
      controllers.delete(slug)
      config.agentScope?.calls.delete(ctrl)
    }
  }
  function remove(slug) {
    need(validSlug.test(slug) && !controllers.has(slug), '请先等插件停止。')
    if (existsSync(versions(slug))) {
      need(lstatSync(base).isDirectory() && lstatSync(versions(slug)).isDirectory(), '插件环境目录无效。')
      rmSync(versions(slug), { recursive: true, force: true })
    }
    db.run('DELETE FROM plugin_env WHERE slug=?', slug)
  }
  return { run, remove, cancel, busy: (slug) => controllers.has(slug) }
}
