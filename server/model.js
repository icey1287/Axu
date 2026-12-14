import { assistantAgent } from './text-model.js'
import { UserError, need } from './errors.js'
import { canChat, candidate, validModel } from './model-settings.js'
import { isAgent, agentChat } from './chat-agents.js'
import { decide } from './decision.js'

// A tool can request a handoff. End the model loop there so only the harness
// presents the actual pending action, never a model's claim that it ran.
export async function complete(
  c,
  system,
  input,
  { tools, image, signal, max = 2200, history = [], onStepFinish, onText, retries = 2, finished } = {},
) {
  c = { ...c }
  if (!canChat(c)) throw new UserError('请在 Mac 的「设置 → 对话模型」中选择对话方式')
  if (isAgent(c.backend)) return agentChat(c, system, input, { history, onText, signal, image })
  const [{ createOpenAICompatible }, { generateText, streamText }] = await Promise.all([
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
  const timeout = AbortSignal.timeout(tools ? 150000 : 90000)
  const options = {
    model: provider.chatModel(c.model),
    system,
    messages: [
      ...history,
      {
        role: 'user',
        content: image
          ? [
              { type: 'text', text: input },
              { type: 'image', image: image.bytes, mediaType: image.mime },
            ]
          : input,
      },
    ],
    maxOutputTokens: max,
    maxRetries: retries,
    abortSignal: signal ? AbortSignal.any([signal, timeout]) : timeout,
    tools,
    onStepFinish,
  }
  const { messages, abortSignal, system: instructions, ...settings } = options
  const agent = tools
    ? await assistantAgent({ ...settings, instructions, onError: () => {} }, finished)
    : null
  let output = ''
  if (onText) {
    const response = agent
      ? await agent.stream({ messages, abortSignal })
      : streamText({ ...options, onError: () => {} })
    for await (const part of response.fullStream) {
      if (part.type === 'error') throw part.error
      if (part.type === 'abort') throw options.abortSignal.reason || Error('已停止')
      if (part.type === 'start-step') output = ''
      if (part.type !== 'text-delta') continue
      output += part.text
      onText(output)
    }
    options.abortSignal.throwIfAborted()
  } else output = (await (agent ? agent.generate({ messages, abortSignal }) : generateText(options))).text
  output = output.trim()
  if (!output && !finished?.()) throw new UserError('模型没有给出文字答复，请再试一次。')
  return output
}

export function modelError(error) {
  const e = error?.lastError ?? error ?? {}
  if (e instanceof UserError) return e.message
  if (e.statusCode === 404) return '未找到接口或模型，请检查 Base URL 和模型名称'
  if ([400, 422].includes(e.statusCode)) return '服务未接受请求，请检查模型名称和聊天接口兼容性'
  if (e.statusCode === 401 || e.statusCode === 403) return '模型认证失败，请检查本机密钥或模型权限'
  if (e.statusCode === 429) {
    // Do not display server-provided text. Only use explicit error categories
    // or the Retry-After header as a hint.
    const detail = e.data?.error || {}
    const category = [detail.code, detail.type, e.message].join(' ')
    if (/insufficient_quota|quota_exceeded|余额不足|额度已用完/i.test(category))
      return '模型服务提示可用额度不足（HTTP 429），请检查对应账号的额度'
    const wait = e.responseHeaders?.['retry-after']
    const seconds = /^\d+$/.test(wait) ? Number(wait) : Math.ceil((Date.parse(wait) - Date.now()) / 1000)
    const when =
      seconds > 0 && seconds <= 86400
        ? (seconds < 90 ? seconds + ' 秒' : Math.ceil(seconds / 60) + ' 分钟') + '后'
        : '稍后'
    if (/overload|capacity|繁忙|过载/i.test(category)) return '模型服务繁忙（HTTP 429），请' + when + '再试'
    if (seconds > 0 || /rate.limit|too many requests|频率|请求过多/i.test(category))
      return '模型服务限制了请求频率（HTTP 429），请' + when + '再试'
    return '模型额度或请求频率受限（HTTP 429），请稍后再试'
  }
  if (e.statusCode >= 500 && e.statusCode < 600)
    return '对话服务暂时不可用（HTTP ' + e.statusCode + '），请稍后再试'
  const code = e.cause?.code ?? e.code
  if (['ENOTFOUND', 'EAI_AGAIN'].includes(code)) return '无法解析模型服务的域名，请检查服务地址和网络'
  if (code === 'ECONNREFUSED') return '模型服务拒绝连接，请检查服务是否启动和端口是否正确'
  if (
    /timeout/i.test(e.name) ||
    ['ETIMEDOUT', 'UND_ERR_CONNECT_TIMEOUT', 'UND_ERR_HEADERS_TIMEOUT'].includes(code)
  )
    return '模型响应超时'
  if (e.name === 'AI_NoOutputGeneratedError') return '对话模型没有返回有效内容，请再试一次'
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
