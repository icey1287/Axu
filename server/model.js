import { UserError, need } from './errors.js'
import { canChat, candidate, validModel } from './model-settings.js'
import { isAgent, agentChat } from './chat-agents.js'
import { decide } from './decision.js'

// Only read tools are exposed to the model. Scheduling, writes and agent execution
// are dispatched from explicit user actions in the harness.
export async function complete(
  c,
  system,
  input,
  { tools, signal, max = 2200, history = [], onStepFinish, onText, retries = 1 } = {},
) {
  c = { ...c }
  if (!canChat(c)) throw new UserError('请在 Mac 的「设置 → 对话模型」中选择对话方式')
  if (isAgent(c.backend)) return agentChat(c, system, input, { history, onText, signal })
  const [{ createOpenAICompatible }, { generateText, stepCountIs, streamText }] = await Promise.all([
    import('@ai-sdk/openai-compatible'),
    import('ai'),
  ])
  const provider = createOpenAICompatible({
    name: 'axu',
    baseURL: c.base,
    apiKey: c.key || undefined,
    transformRequestBody: (args) =>
      c.model.startsWith('deepseek-') ? { ...args, thinking: { type: 'disabled' } } : args,
    fetch: (url, options) => fetch(url, { ...options, redirect: 'error' }),
  })
  const timeout = AbortSignal.timeout(90000)
  const options = {
    model: provider.chatModel(c.model),
    system,
    messages: [...history, { role: 'user', content: input }],
    maxOutputTokens: max,
    maxRetries: retries,
    abortSignal: signal ? AbortSignal.any([signal, timeout]) : timeout,
    tools,
    stopWhen: stepCountIs(4),
    onStepFinish,
    prepareStep: ({ stepNumber }) => (stepNumber === 3 ? { toolChoice: 'none' } : {}),
  }
  let output = ''
  if (onText) {
    const response = streamText({ ...options, onError: () => {} })
    for await (const part of response.fullStream) {
      if (part.type === 'error') throw part.error
      if (part.type === 'abort') throw options.abortSignal.reason || Error('已停止')
      if (part.type === 'start-step') output = ''
      if (part.type !== 'text-delta') continue
      output += part.text
      onText(output)
    }
    options.abortSignal.throwIfAborted()
  } else output = (await generateText(options)).text
  output = output.trim()
  if (!output) throw new Error('模型未返回正文')
  return output
}

export function modelError(e) {
  if (e instanceof UserError) return e.message
  if (e.statusCode === 404) return '未找到接口或模型，请检查 Base URL 和模型名称'
  if ([400, 422].includes(e.statusCode)) return '服务未接受请求，请检查模型名称和聊天接口兼容性'
  if (e.statusCode === 401 || e.statusCode === 403) return '模型认证失败，请检查本机密钥或模型权限'
  if (e.statusCode === 429) return '模型额度或请求频率受限，请稍后再试'
  if (/timeout/i.test(e.name)) return '模型响应超时'
  return '模型暂时连接不上，请在 Mac 的「设置 → 对话模型」中测试连接'
}

export async function listModels(c, draft) {
  const { base, key } = candidate(c, draft, false, true)
  try {
    const res = await fetch(base + '/models', {
      headers: key ? { authorization: 'Bearer ' + key } : {},
      redirect: 'error',
      signal: AbortSignal.timeout(10000),
    })
    if (!res.ok) throw Object.assign(Error(), { statusCode: res.status })
    let data = ''
    const decoder = new TextDecoder()
    for await (const part of res.body) {
      data += decoder.decode(part, { stream: true })
      if (data.length > 2_000_000) throw Error()
    }
    const entries = JSON.parse(data + decoder.decode()).data
    const names = entries
      .map((item) => item?.id)
      .filter((id) => validModel(id) && (!key || !id.includes(key)))
    need(names.length, '没有可用的模型列表，请手动填写模型名称')
    return { models: [...new Set(names)].slice(0, 1500) }
  } catch (err) {
    if ([401, 403, 429].includes(err.statusCode)) throw new UserError(modelError(err))
    throw new UserError('暂时无法获取列表，可以手动填写模型名称并测试连接')
  }
}

export async function testModel(c, { target, connection }) {
  const intent = target === 'intent'
  const draft = candidate(c, connection, intent)
  try {
    if (intent) {
      const config = { routerBase: draft.base, routerKey: draft.key, router: draft.model }
      const res = await decide(config, '你好', { chat: '日常对话', note: '笔记' })
      need(
        ['chat', 'note'].includes(res?.answers?.intent?.choice),
        '未收到 System One 的意图结果，请检查服务地址',
      )
    } else {
      await complete(draft, '仅作连接测试。', '请只回复 OK', {
        max: 64,
        retries: 0,
        signal: AbortSignal.timeout(20000),
      })
    }
    return { ok: true }
  } catch (err) {
    throw new UserError(modelError(err))
  }
}
