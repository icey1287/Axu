import { Worker, isMainThread, parentPort, workerData } from 'node:worker_threads'
import { need, UserError, safeError } from './errors.js'

// A separate worker owns one WASM instance and a time/memory bounded JS heap.
// The host responds to plain JSON RPC only. Never import extension code in Node.
async function isolate({ code, input }) {
  const { newQuickJSAsyncWASMModuleFromVariant } = await import('quickjs-emscripten-core')
  const { default: variant } = await import('@jitl/quickjs-wasmfile-release-asyncify')
  const vm = (await newQuickJSAsyncWASMModuleFromVariant(variant)).newContext()
  vm.runtime.setMemoryLimit(16 * 1024 * 1024)
  vm.runtime.setMaxStackSize(320 * 1024)
  // Signal readiness before evaluating a single byte of extension code. Slow
  // cold starts must not consume the extension's execution time budget.
  parentPort.postMessage({ ready: true })
  let ticks = 0
  vm.runtime.setInterruptHandler(() => ++ticks > 2400)
  const bridge = vm.newAsyncifiedFunction('call', async (raw) => {
    const data = vm.getString(raw)
    if (data.length > 90000) return vm.newString('{"error":"请求过长"}')
    const result = await new Promise((resolve) => {
      parentPort.once('message', resolve)
      parentPort.postMessage({ call: data })
    })
    return vm.newString(result)
  })
  vm.setProp(vm.global, '__request', bridge)
  bridge.dispose()
  try {
    const prelude =
      'const axu=Object.freeze(Object.fromEntries(["get","put","recall","remember","document","read","ask","json"].map(method=>[method,(...args)=>{const r=JSON.parse(__request(JSON.stringify({method,args}))); if(r.error)throw Error(r.error);return r.value}])));\n'
    const expression =
      '"use strict";\n' + prelude + code + '\n;JSON.stringify(run(' + JSON.stringify(input) + ',axu))'
    const result = await vm.evalCodeAsync(expression, 'index.js', { type: 'global' })
    if (result.error) {
      const issue = vm.dump(result.error)
      result.error.dispose()
      throw Error(issue?.message?.slice(0, 180) || '插件运行失败')
    }
    const resultText = vm.getString(result.value)
    result.value.dispose()
    return JSON.parse(resultText)
  } finally {
    vm.dispose()
  }
}

if (!isMainThread && workerData?.type === 'axu-v1') {
  isolate(workerData)
    .then((value) => parentPort.postMessage({ value }))
    .catch((err) => parentPort.postMessage({ error: err.message?.slice(0, 180) }))
}
export async function runIsolated(code, input, call, signal) {
  signal?.throwIfAborted()
  const worker = new Worker(new URL('./sandbox.js', import.meta.url), {
    workerData: { type: 'axu-v1', input, code },
    env: {},
    execArgv: [],
    resourceLimits: { maxOldGenerationSizeMb: 64 },
  })
  let timer,
    calls = 0
  const timeout = AbortSignal.timeout(100000)
  const abort = signal ? AbortSignal.any([timeout, signal]) : timeout
  return new Promise((done, fail) => {
    let closed = false
    function finish(error, output) {
      if (closed) return
      closed = true
      clearTimeout(timer)
      abort.removeEventListener('abort', cancel)
      void worker.terminate()
      if (error) fail(error)
      else done(output)
    }
    const cancel = () => finish(new UserError('插件运行已停止或超时'))
    abort.addEventListener('abort', cancel, { once: true })
    const arm = () => {
      timer = setTimeout(cancel, 2500)
    }
    timer = setTimeout(() => finish(new UserError('插件沙箱启动超时，请稍后再试')), 15000)
    worker.once('error', () => finish(new UserError('插件沙箱启动或运行失败')))
    worker.once('exit', () => finish(new UserError('插件沙箱意外退出')))
    worker.on('message', async (message) => {
      if (closed) return
      try {
        if (message.ready) {
          clearTimeout(timer)
          arm()
          return
        }
        if (message.call !== undefined) {
          clearTimeout(timer)
          need(++calls <= 32, '插件调用次数过多')
          const { method, args } = JSON.parse(message.call)
          need(typeof method === 'string' && Array.isArray(args), '调用格式不正确')
          const value = await call(method, args, abort)
          if (!closed) {
            arm()
            worker.postMessage(JSON.stringify({ value: value ?? null }))
          }
          return
        }
        need(!message.error, '插件错误 · ' + message.error)
        need(
          typeof message.value === 'string' && message.value.trim() && message.value.length <= 12000,
          '插件应返回 1–12000 字的文本',
        )
        finish(null, message.value)
      } catch (e) {
        finish(new UserError(safeError(e, '插件调用失败，请检查参数与网络权限')))
      }
    })
  })
}
