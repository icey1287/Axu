import pLimit from 'p-limit'
import { z } from 'zod'
import { need, safeError } from './errors.js'

// One budget across tools. The model gets a final response after it is spent.
export const toolBudget = 64
export const remainingCalls = Symbol('remainingCalls')

// The SDK can dispatch a batch concurrently. Process it in proposal order so
// a later operation sees prior writes, source boundaries and pending approvals.
export function toolRegistry({ policy, loop, signal, progress, finished, actions, failure }) {
  const tools = {}
  const queue = pLimit(1)
  const observed = new Map()
  let calls = 0
  function add(name, label, description, shape, execute) {
    if (!policy.allowed(name)) return
    const inputSchema = z.object(shape).strict()
    tools[name] = {
      description,
      inputSchema,
      execute(input, ctx = {}) {
        const abort =
          ctx.abortSignal && signal ? AbortSignal.any([ctx.abortSignal, signal]) : ctx.abortSignal || signal
        return queue(async () => {
          try {
            abort?.throwIfAborted()
            need(!finished(), '有一项操作在等待确认。')
            need(++calls <= toolBudget, '请根据已有结果作答。')
            const parsed = inputSchema.safeParse(input)
            need(parsed.success, '请核对工具参数和必填项。')
            const args = parsed.data
            policy.guard(name, args)
            const key = name + JSON.stringify(args)
            if (observed.has(key)) return observed.get(key)
            progress(label)
            const result = await loop.run(name, label, args, () => {
              policy.guard(name, args)
              return execute(args, abort)
            })
            abort?.throwIfAborted()
            if (!result?.error && !result?.pending) policy.mark(name, args, result)
            if (
              !result?.pending &&
              !result?.error &&
              !result?.skipped &&
              !(name === 'bash' && result.exitCode !== 0)
            ) {
              if (!['planTask', 'suggestMemory'].includes(name)) actions.add(label)
              if (result?.verified) {
                for (const k of observed.keys())
                  if (/^(listFiles|findFiles|readFile|queryPlugin|searchLocal)\{/.test(k)) observed.delete(k)
              }
              // Only retry-safe observations and identical one-off effects
              // are memoized. Lists and controls must reflect changes in state.
              if (
                ![
                  'bash',
                  'planTask',
                  'trackChanges',
                  'schedule',
                  'memory',
                  'workspace',
                  'context',
                  'topic',
                  'plugin',
                  'documents',
                ].includes(name)
              )
                observed.set(key, result)
            }
            return result
          } catch (e) {
            abort?.throwIfAborted()
            const error = safeError(e, '这次' + label + '没有成功。')
            failure(name, error)
            return { error }
          }
        })
      },
    }
  }
  Object.defineProperty(tools, remainingCalls, { get: () => Math.max(0, toolBudget - calls) })
  return { tools, add }
}
