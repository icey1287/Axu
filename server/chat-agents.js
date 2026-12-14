import { spawn } from 'node:child_process'
import { existsSync, mkdtempSync, realpathSync, rmSync } from 'node:fs'
import { homedir, tmpdir } from 'node:os'
import { join, dirname, basename } from 'node:path'
import { once } from 'node:events'
import { setTimeout as delay } from 'node:timers/promises'
import { childEnvironment, executable } from './desktop.js'
import { need, UserError } from './errors.js'
import { dshProfile } from './dsh-profile.js'
import { acpChat } from './acp-chat.js'
import { codexArgs, codexChat } from './codex-chat.js'

// Adapters own a single exchange. No reusable session ID or project directory
// ever crosses the conversation boundary.
const agents = {
  codex: { name: 'Codex', args: codexArgs, run: codexChat, home: '.codex' },
  dsh: { name: 'DeepSeek Harness', args: dshProfile, run: acpChat, home: '.dsh' },
  agy: { name: 'Antigravity', args: ['acp'], run: acpChat, home: '.gemini' },
}
export const agentIDs = Object.keys(agents)
export const isAgent = (id) => Object.hasOwn(agents, id)

function binary(c, id) {
  const home = homedir()
  const custom = c.chatBinaries?.[id]
  const candidates = custom
    ? [custom]
    : [
        ...(id === 'codex' ? [c.codex] : []),
        id,
        ...[
          '.local/bin',
          '.dsh/bin',
          '.antigravity/bin',
          '.antigravity/antigravity/bin',
          '.bun/bin',
          '.npm-global/bin',
        ].map((path) => join(home, path, id)),
        ...(id === 'codex' ? ['/Applications/Codex.app/Contents/Resources/codex'] : []),
      ]
  const path = candidates.map(executable).find(Boolean)
  if (!path) return
  const file = realpathSync(path)
  // The official npm launcher forks a Rust executable. Invoke it directly so
  // the no-child-process rule can also apply to npm installations.
  if (id === 'codex' && basename(file) === 'codex.js') {
    const base = dirname(dirname(file))
    for (const root of [join(base, 'node_modules/@openai/codex-darwin-arm64'), base]) {
      for (const folder of ['bin', 'codex']) {
        const native = join(root, 'vendor/aarch64-apple-darwin', folder, 'codex')
        if (executable(native)) return native
      }
    }
  }
  return file
}
export function agentList(c) {
  return agentIDs.map((id) => ({
    id,
    name: agents[id].name,
    status: binary(c, id) ? 'installed' : 'missing',
    models: [],
    detail: '',
  }))
}

function agentError(id, problem) {
  const name = agents[id].name
  const hint = typeof problem === 'string' ? problem : JSON.stringify(problem ?? '')
  if (/quota|usage.?limit|rate.?limit|insufficient|429|额度|余额|billing|credits/i.test(hint))
    return new UserError(name + ' 可用额度不足或请求过快，请检查账号用量或稍后再试', 429)
  if (
    /auth|login|log.?in|sign.?in|signed.?in|api.?key|401|403|凭据|登录|unauthenticated|(-32000)\b/i.test(hint)
  )
    return new UserError('请先在 ' + name + ' 中登录或配置它的凭据，再点「重新检测」', 401)
  if (/timeout|timed out/i.test(hint)) return new UserError(name + ' 连接超时，请稍后再试')
  if (/model.*(not|unknown|unsupported|invalid)/i.test(hint))
    return new UserError(name + ' 当前账号无法使用此模型，请改用默认模型')
  return new UserError(name + ' 连接失败，请检查工具版本、授权和网络后重试')
}

// The child has no application credentials or project access. Enforce the
// restriction in macOS as well as in the protocol, including silent built-ins.
const profile = String.raw`(version 1)
(allow default)
(deny process-fork)
(deny appleevent-send)
(deny file-write*)
(allow file-write* (subpath (param "WORK")) (literal "/dev/null"))
; Codex locks its installation identifier using a read/write file descriptor.
(allow file-write-data file-write-create (literal (param "INSTALLATION")))
(deny file-read-data (subpath (param "HOME")))
(allow file-read-data (subpath (param "AGENT")) (subpath (param "WORK")) (literal (param "BIN"))
  (subpath (param "MODULES")) (literal (param "NODE")))
(deny file-read-data (subpath (param "AXU")) (subpath (param "HISTORY"))
 (subpath (param "ARCHIVE")) (subpath (param "MEMORIES")) (literal (param "TRANSCRIPT")))
`
function run(c, id, options = {}) {
  const scope = c.agentScope
  const signal = scope
    ? AbortSignal.any([scope.signal, ...(options.signal ? [options.signal] : [])])
    : options.signal
  const request = exchange(c, id, { ...options, signal })
  if (!scope) return request
  scope.calls.add(request)
  return request.finally(() => scope.calls.delete(request))
}

async function exchange(c, id, { text, image, signal: parent, onText, model } = {}) {
  const adapter = need(agents[id], '请选择支持的 Agent')
  const file = need(binary(c, id), '未找到 ' + adapter.name + '，请先安装对应命令行工具')
  const signal = AbortSignal.any([
    AbortSignal.timeout(text === undefined ? 15000 : 100000),
    ...(parent ? [parent] : []),
  ])
  signal.throwIfAborted()
  const cwd = realpathSync(mkdtempSync(join(tmpdir(), 'axu-chat-')))
  const home = homedir()
  const modules = file.match(/^(.+\/node_modules)\//)?.[1] || cwd
  const agentHome = join(home, adapter.home)
  const params = {
    WORK: cwd,
    MODULES: modules,
    NODE: process.execPath,
    INSTALLATION: id === 'codex' ? join(home, '.codex', 'installation_id') : join(cwd, 'id'),
    HOME: home,
    AGENT: agentHome,
    AXU: existsSync(c.home) ? realpathSync(c.home) : c.home,
    BIN: file,
    HISTORY: join(agentHome, 'sessions'),
    ARCHIVE: join(agentHome, 'archived_sessions'),
    MEMORIES: join(agentHome, 'memories'),
    TRANSCRIPT: join(agentHome, 'history.jsonl'),
  }
  const env = { ...childEnvironment(), TMPDIR: cwd, CODEX_SQLITE_HOME: cwd, NO_COLOR: '1' }
  env.PATH = dirname(process.execPath) + ':' + env.PATH
  let args
  try {
    args = typeof adapter.args === 'function' ? adapter.args(cwd, params.AGENT, env) : adapter.args
  } catch {
    rmSync(cwd, { recursive: true, force: true })
    throw new UserError('未能准备临时对话，请检查本机文件权限')
  }
  const child = spawn(
    '/usr/bin/sandbox-exec',
    [...Object.entries(params).flatMap(([k, v]) => ['-D', k + '=' + v]), '-p', profile, file, ...args],
    { cwd, env, stdio: ['pipe', 'pipe', 'pipe'] },
  )
  child.stdin.on('error', () => {})
  let diagnostic = ''
  child.stderr.on('data', (chunk) => {
    diagnostic = (diagnostic + chunk).slice(-2048)
  })
  const closed = once(child, 'close').catch(() => {})
  const failure = (problem) => agentError(id, problem || diagnostic)
  let cancel
  const aborted = new Promise((_, reject) => {
    cancel = () => reject(signal.reason)
    signal.addEventListener('abort', cancel, { once: true })
  })
  try {
    const result = await Promise.race([
      adapter.run({ child, cwd, signal, text, image, model, onText, failure }),
      aborted,
      closed.then(() => {
        throw failure()
      }),
    ])
    if (text === undefined) return result
    return need(result?.trim(), '当前 Agent 没有返回正文，请检查模型和账号额度')
  } catch (e) {
    if (parent?.aborted) throw parent.reason
    if (e instanceof UserError) throw e
    throw failure(e?.name === 'TimeoutError' ? 'timeout' : e?.message || diagnostic)
  } finally {
    signal.removeEventListener('abort', cancel)
    child.stdin.end()
    await Promise.race([closed, delay(350, undefined, { ref: false })])
    if (child.exitCode === null && !child.signalCode) child.kill('SIGKILL')
    await closed
    rmSync(cwd, { recursive: true, force: true })
  }
}
export async function inspectAgent(c, id) {
  const info = need(
    agentList(c).find((a) => a.id === id),
    '请选择支持的 Agent',
  )
  if (info.status === 'missing') return info
  try {
    return { ...info, ...(await run(c, id)) }
  } catch (e) {
    return {
      ...info,
      status: e.status === 401 ? 'login' : 'installed',
      detail: e instanceof UserError ? e.message : '暂时无法确认连接',
    }
  }
}
export function agentChat(c, system, input, { history = [], onText, signal, image } = {}) {
  return run(c, c.backend, {
    text: JSON.stringify({ system, history, input }),
    model: c.agentModel,
    image,
    onText,
    signal,
  })
}
