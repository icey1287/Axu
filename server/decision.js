export async function decide(c, state, criteria, signal) {
  if (!c.router || !c.routerKey || !c.routerBase) throw Error('请先配置 System One')
  const timeout = AbortSignal.timeout(6000)
  const res = await fetch(c.routerBase + '/v1/systemone', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Authorization: 'Bearer ' + c.routerKey },
    signal: signal ? AbortSignal.any([signal, timeout]) : timeout,
    redirect: 'error',
    body: JSON.stringify({
      model: c.router,
      state,
      questions: {
        intent: {
          type: 'choice',
          instructions: '按用户此刻的真实意图分类。疑问、建议、假设与含糊的陈述归入 chat。',
          criteria,
        },
      },
    }),
  })
  if (!res.ok) throw Object.assign(Error('System One HTTP ' + res.status), { statusCode: res.status })
  return res.json()
}

const criteria = {
  chat: '闲聊、咨询、提问、推荐、假设、以后打算做的事，或不确定',
  moment: '用户用第一人称分享已经发生的具体经历，值得写入日记，不包含计划和问题',
  document: '明确请求撰写一篇文档、报告、提案或详细攻略，要求形成作品',
  plugin:
    '明确请求给阿序开发新的插件、加一项可重复使用的个人功能，不包括询问、讨论功能、日常记账和一次性任务',
  coding: '明确要求动手开发一个独立软件、修复代码或修改本地工程，不包括阿序插件和编程咨询',
  recap: '用户要求把已经记录的实际经历整理为回忆录或游记',
}

export async function classify(c, text, signal) {
  if (!c.routerKey || !c.router) return 'chat'
  try {
    const { answers } = await decide(c, text.slice(0, 1500), criteria, signal)
    const { choice, probabilities } = answers.intent
    return Object.hasOwn(criteria, choice) && probabilities[choice] >= 0.75 ? choice : 'chat'
  } catch {
    return 'chat'
  }
}
