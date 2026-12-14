import { randomUUID } from 'node:crypto'
import { existsSync, readFileSync, renameSync, unlinkSync, writeFileSync } from 'node:fs'
import { parseEnv } from 'node:util'
import { isAgent } from './chat-agents.js'
import { need, UserError } from './errors.js'

const discovery = 'https://discovery-api.intern-ai.org.cn'
export const providers = [
  { name: '书生 · Intern', base: discovery + '/v1', model: 'deepseek-v4.1-flash-1017' },
  { name: 'DeepSeek', base: 'https://api.deepseek.com', model: 'deepseek-flash' },
  { name: 'OpenAI', base: 'https://api.openai.com/v1', model: '' },
  { name: 'LM Studio', base: 'http://localhost:1234/v1', model: '', local: true },
  { local: true, name: 'Ollama · 本机', base: 'http://localhost:11434/v1', model: '' },
]
const local = (url) => ['127.0.0.1', 'localhost', '[::1]'].includes(url.hostname)
const apiReady = (c) => !!c.key || !!(c.base && c.model && local(new URL(c.base)))
export const canChat = (c) => c.backend !== 'offline' && (isAgent(c.backend) || apiReady(c))

function endpoint(address, intent = false) {
  const url = URL.parse(address)
  need(
    url &&
      /^https?:\/\//i.test(address) &&
      !/[\s\\?#'"\x00-\x1f]/u.test(address) &&
      !url.username &&
      !url.password,
    '请填写完整的服务地址，不要包含密钥、参数或片段',
  )
  need(
    url.protocol === 'https:' || (url.protocol === 'http:' && local(url)),
    '请使用 HTTPS 地址，只有本机服务可以使用 HTTP',
  )
  const base = url.href.replace(/\/+$/, '')
  return intent ? base.replace(/\/v1(?:\/systemone)?$/, '') : base.replace(/\/chat\/completions$/, '')
}

// Keep settings editable even if a configured URL is invalid.
function loadedBase(address, intent) {
  try {
    return endpoint(address.trim(), intent)
  } catch {
    return ''
  }
}
// Resolve service addresses before layering process overrides. A URL supplied
// by an alternate launch environment must not pick up a saved credential.
export function modelConfig(saved, overrides = {}) {
  const env = { ...saved, ...overrides }
  function connection(address, secret, defaultBase, intent = false) {
    const base = loadedBase(env[address] ?? defaultBase, intent)
    const savedBase = loadedBase(saved[address] ?? defaultBase, intent)
    const key = overrides[secret] ?? (base === savedBase ? saved[secret] : '')
    return { base, key: base ? key?.trim() || '' : '' }
  }
  const { base, key } = connection('AXU_BASE', 'AXU_API_KEY', providers[0].base)
  const { base: routerBase, key: routerKey } = connection(
    'AXU_ROUTER_BASE',
    'AXU_ROUTER_KEY',
    discovery,
    true,
  )
  const model = (env.AXU_MODEL ?? providers[0].model).trim()
  const routerModel = env.AXU_ROUTER?.trim() || 'intern-decision-4b'
  const enabled = env.AXU_ROUTER_ENABLED === 'true'
  const selected = env.AXU_CHAT_BACKEND
  const api =
    base && validModel(model) && apiReady({ base, model, key })
      ? local(new URL(base))
        ? 'local'
        : 'api'
      : 'offline'
  const backend = isAgent(selected)
    ? selected
    : !selected || selected === 'api' || (selected === 'local' && api === 'local')
      ? api
      : 'offline'
  const agentModel = env.AXU_AGENT_MODEL || ''
  const router = enabled && routerKey && validModel(routerModel) && backend !== 'offline' ? routerModel : ''
  return {
    backend,
    agentModel,
    base,
    model,
    key,
    router,
    routerBase,
    routerKey,
    routerModel,
  }
}

export function publicModels(c) {
  return {
    providers,
    backend: c.backend,
    agentModel: c.agentModel,
    base: c.base,
    model: c.model,
    hasKey: !!c.key,
    modelReady: canChat(c),
    router: c.router,
    routerBase: c.routerBase,
    routerModel: c.routerModel,
    hasRouterKey: !!c.routerKey,
  }
}

export const validModel = (id) => typeof id === 'string' && id.length <= 256 && /^[^\s\p{C}'"\\]+$/u.test(id)

// Omitted key = use the saved secret for this role and this exact API root.
// An empty key is an explicit unauthenticated request, permitted on loopback only.
export function candidate(c, draft, intent = false, list = false) {
  const base = endpoint(draft.base.trim(), intent)
  if (draft.localOnly) need(local(new URL(base)), '本地模型请填写本机回环地址')
  const same = base === (intent ? c.routerBase : c.base)
  need(draft.key !== undefined || same, '地址已更改，请为新服务填写 API Key')
  const key = draft.key === undefined ? (same ? (intent ? c.routerKey : c.key) : '') : draft.key.trim()
  need(
    key || (!intent && local(new URL(base))),
    (intent ? 'System One' : '对话模型') + '需要填写此地址的 API Key',
  )
  need(!key || (/^[!-~]+$/.test(key) && !/['"\\]/.test(key)), 'API Key 中有空白或不支持的字符')
  const model = draft.model.trim()
  if (!list) need(validModel(model), '请填写有效的' + (intent ? ' System One ' : '') + '模型名称')
  return { base, model, key }
}

function persist(c, next) {
  const path = need(c.settingsFile, '找不到本机配置目录')
  const fields = {
    AXU_CHAT_BACKEND: next.backend,
    AXU_AGENT_MODEL: next.agentModel,
    AXU_BASE: next.base,
    AXU_MODEL: next.model,
    AXU_API_KEY: next.key,
    AXU_ROUTER_ENABLED: next.router ? 'true' : 'false',
    AXU_ROUTER_BASE: next.routerBase,
    AXU_ROUTER: next.routerModel,
    AXU_ROUTER_KEY: next.routerKey,
  }
  const tmp = path + '.' + randomUUID()
  try {
    const original = existsSync(path) ? readFileSync(path, 'utf8') : ''
    const lines = original.split(/\r?\n/).filter((line) => {
      const match = line.match(/^[ \t]*(?:export[ \t]+)?(\w+)[ \t]*=/)
      return !match || !Object.hasOwn(fields, match[1])
    })
    while (lines.at(-1) === '') lines.pop()
    for (const [name, value] of Object.entries(fields)) {
      if (/[\r\n'\0]/.test(value)) throw Error()
      lines.push(name + "='" + value + "'")
    }
    const data = lines.join('\n') + '\n'
    const roundtrip = parseEnv(data)
    for (const [k, v] of Object.entries({ ...parseEnv(original), ...fields })) {
      if (roundtrip[k] !== v) throw Error()
    }
    writeFileSync(tmp, data, { mode: 0o600, flag: 'wx', flush: true })
    renameSync(tmp, path)
  } catch {
    try {
      unlinkSync(tmp)
    } catch {}
    throw new UserError('模型设置未保存，请检查本机配置目录和写入权限')
  }
  Object.assign(c, modelConfig(fields))
}

export function clearModels(c) {
  persist(c, modelConfig({}))
}

export function saveModels(c, { backend = 'api', chat, intent, agentModel = '' }) {
  const agent = isAgent(backend)
  const main =
    agent || backend === 'offline'
      ? { base: c.base, model: c.model, key: c.key }
      : candidate(c, need(chat, '请填写对话模型'))
  if (backend === 'local') need(local(new URL(main.base)), '本地模型请填写本机回环地址')
  if (agent && agentModel) need(/^[^\p{C}'\\]+$/u.test(agentModel), '请重新选择 Agent 模型')
  const route = intent && backend !== 'offline' ? candidate(c, intent, true) : null
  persist(c, {
    ...main,
    backend,
    agentModel: agent ? agentModel : '',
    router: route?.model || '',
    routerBase: route?.base ?? c.routerBase,
    routerModel: route?.model ?? c.routerModel,
    routerKey: route?.key ?? c.routerKey,
  })
}
