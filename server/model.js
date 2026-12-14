// Only read tools are exposed to the model. Scheduling, writes and agent execution
// are dispatched from explicit user actions in the harness.
export async function complete(
  c,
  system,
  input,
  { tools, signal, max = 2200, history = [], onStepFinish, onText } = {},
) {
  if (!c.key) throw new Error('未配置模型')
  const [{ createOpenAICompatible }, { generateText, stepCountIs, streamText }] = await Promise.all([
    import('@ai-sdk/openai-compatible'),
    import('ai'),
  ])
  const provider = createOpenAICompatible({
    name: 'axu',
    baseURL: c.base,
    apiKey: c.key,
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
    maxRetries: 1,
    abortSignal: signal ? AbortSignal.any([signal, timeout]) : timeout,
    tools,
    stopWhen: stepCountIs(4),
    onStepFinish,
    prepareStep: ({ stepNumber }) => (stepNumber === 3 ? { toolChoice: 'none' } : {}),
  }
  let output = ''
  if (onText) {
    let received = false
    try {
      const response = streamText({ ...options, onError: () => {} })
      for await (const part of response.fullStream) {
        if (part.type === 'error') throw part.error
        if (part.type === 'abort') throw options.abortSignal.reason || Error('已停止')
        if (part.type === 'start-step') output = ''
        if (part.type !== 'text-delta') continue
        received = true
        output += part.text
        onText(output)
      }
      options.abortSignal.throwIfAborted()
    } catch (error) {
      // A few compatible providers do not implement streaming. Never
      // retry a response that has already shown text to the user.
      if (received || options.abortSignal.aborted || ![400, 404, 405, 415, 422].includes(error?.statusCode))
        throw error
      output = (await generateText(options)).text
    }
  } else output = (await generateText(options)).text
  output = output.trim()
  if (!output) throw new Error('模型未返回正文')
  return output
}

export function modelError(e) {
  if (e.statusCode === 401 || e.statusCode === 403) return '模型认证失败，请检查本机密钥或模型权限'
  if (e.statusCode === 429) return '模型额度或请求频率受限，请稍后再试'
  if (/timeout/i.test(e.name)) return '模型响应超时'
  return '模型暂时连接不上，检查网络或运行 npm run check:models'
}
