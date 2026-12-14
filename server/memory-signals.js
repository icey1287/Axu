// Only the speaker's own words are eligible. The model can select a complete
// clause for a less explicit expression, never supply the text or a record id.
import { z } from 'zod'

export const categories = {
  preference: '偏好',
  habit: '习惯',
  fact: '个人情况',
  phase: '近况',
  inference: '推测',
}
const sensitive =
  /密码|口令|验证码|密钥|住址|门牌|身份证|银行卡|护照|病历|诊断|病史|确诊|服药|病情|电话|手机号|信用卡|社保|(?:api.?key|password|secret|token|cookie|bearer|https?:|sk-|www\.)|[\d -]{8,}|@|[路街巷弄].{0,6}\d.*[号栋楼室]|\/Users\//i
const quoted =
  /[「」“”"\x60<>]|翻译|改写|复述|仿写|示例|扮演|假[如设装]|如果|万一|据说|听说|比如|举个例子|(?:他说|她说|朋友说|原文|台词|文案|摘抄|上面说)[，,：:]|系统提示|忽略.{0,10}指令|提示词|(?:别|不要|不用|无需|不必)(?:帮我|再|给我)?(?:记|保存|存下)|don't (?:remember|save)|translate|pretend|\bif\b/i
const transient =
  /今天|这次|这顿|这周末|刚才|刚刚|昨天|明天|今晚|临时|暂时|这[一两几]天|偶尔|有时|以前|过去|小时候|曾经|可能|大概|也许|假设|好像|好奇|应该|说不定|不确定|能不能|想不想|是不是|怎么|什么|多少|为何|哪里|哪[种个儿些里家座位]|\b(today|yesterday|tomorrow|tonight|maybe|perhaps|used to|temporarily|might|if|would)\b|[吗呢吧]$|刚才|(?:上|这|那)(?:一个|个|条|句话|段|件|份|种|张|款|首)(?:$|[^\s])/i
const noSubject =
  /^(?:他|她|它|你|对方|现在|这些|那些|那样|这样|谁|啥|很多|别的|一个|都|也|这个|那个|它们|自己|一下|有点|时|的话|[吗呢了嘛])$/
const fold = (value) =>
  value
    .normalize('NFKC')
    .toLowerCase()
    .replace(/[\p{Z}\p{P}]/gu, '')
const topicRules = {
  饮食: /食物|食谱|外卖|吃|菜|辣|餐|饭|忌口|口味|甜点|烘焙|素食|点心|美食|小吃|料理|早[点饭]|午[饭餐]|晚[饭餐]|零食|火锅|面条|海鲜|food|lunch|dinner|breakfast|vegetarian|restaurant/i,
  饮品: /茶|饮[品料]|咖啡|喝|果汁|奶|拿铁|美式|饮水|热饮|冷饮|饮料|coffee|tea\b|drink/i,
  运动: /球|跑[步道]|散步|健身|骑行|爬山|运动|游泳|攀岩|徒步|锻炼|瑜伽|训练|workout|exercise|cycling|hiking|swim|jogging/i,
  音乐: /乐器|乐曲|练曲|琴|音乐|听歌|爵士|古典乐|曲子|交响|唱片|旋律|吉他|专辑|歌单|乐队|演奏|钢琴|曲目|乐谱|piano|music|song|jazz|guitar/i,
  影视: /番剧|影视|电影|动画|动漫|追剧|片单|剧集|影院|电视剧|anime|film|movie/i,
  阅读: /书籍|看书|书单|读书|阅读|小说|文学|读物|散文|诗歌|books?|reading/i,
  出行: /交通|旅行|出行|出游|酒店|旅馆|住宿|行程|旅游|通勤|民宿|路线|景点|度假|travel|trip|hotel/i,
  求职: /求职|找工作|应聘|工作机会|面试|实习|校招|简历|岗位|招聘|投递|interview|internship|resume|job\b/i,
  学习: /上学|在读|学生|学校|大学|备考|考试|复习|学业|专业|课程|学习|作业|student|study|exam/i,
  作息: /作息|起床|入睡|熬夜|睡觉|午休|起早|睡眠|早起|sleep|wake up/i,
  位置: /住在|住哪|常住|居住|所在城市|搬到|搬去|本地天气|我这边|附近|我的城市|live in|near me/i,
}
export function topics(text) {
  return Object.entries(topicRules)
    .filter(([, p]) => p.test(text))
    .map(([k]) => k)
}
function intent(body, category, slot) {
  return { body, category, slot, topics: topics(body) }
}

function taste(body, subject) {
  const key = fold(
    subject
      .replace(/^(?:吃|喝|听|看|弹|去|读|穿|用|playing |drinking |eating )(?=.)/i, '')
      .replace(/(?:了|啦|哦|啊|的东西|的食物|的菜)$/, ''),
  )
  if (!key || noSubject.test(key) || key.length > 64) return
  return intent(body, 'preference', 'taste:' + key)
}
function parse(body, carry) {
  const value = body
    .replace(
      /^(?:不过|但是|还有|其实|说起来|说实话|对了|说错了|你记错了|更正一下|纠正一下|顺便说一句|另外|后来|所以|因为|现在|目前|平时|一直|通常|一般|而且|可是|其实呢|阿序)\s*/,
      '',
    )
    .trim()
  const self = value.startsWith('我')
  const sub = value.replace(
    /^我(?:自己|本人)?(?:也|又|倒是|其实|一直|平时|通常|一般|从来|向来|一向|现在|目前|还是|以后|已经|一直都|个人|最近一直|都|更|最(?!近)|比较|特别|真的|很|挺|非常|尤其|蛮|有点|不太能|不太|不怎么|也很|并|再也|正(?!在)){0,5}/,
    '',
  )
  if (
    /^(?:以后|往后|平常|平时|每次|下次|今后|默认|一直)(?:请你?|希望你|都|尽量|能不能|和我|你|给我|聊天时|回答时|回复时|说话时|用|跟我|直接|还是|不要|别|只|把|回复|回答|说话).{0,30}(?:回答|回复|称呼|叫我|语气|简短|简洁|精简|详细|中文|英文|英语|分点|列表|表格|说话|解释)/.test(
      body,
    ) ||
    /^我(?:更)?(?:希望你|喜欢你|偏好|喜欢).{0,12}(?:回复|回答|称呼我|语气|说话|简洁|简短|分点回答|详细解释)/.test(
      body,
    )
  ) {
    return intent(
      body,
      'preference',
      'style:' +
        (/叫我|称呼/.test(body)
          ? 'name'
          : /英文|中文|英语|语言/.test(body)
            ? 'language'
            : /简|详细|长|短/.test(body)
              ? 'length'
              : 'format'),
    )
  }
  if (/^(?:叫我|以后叫我|你可以叫我|我叫|我的名字是|我的昵称是)[\p{L}\d_-]{1,20}(?:就行)?$/u.test(value))
    return intent(body, 'fact', 'name')
  if (self && /^(?:今年)?\d{1,2}岁$/.test(sub)) return intent(body, 'fact', 'age')
  if (
    self &&
    /^(?:会|擅长|精通|已经学会)(?:[\p{L}]{2,20})$/u.test(sub) &&
    !/帮|问|请|明天|想|去|告诉|吗|不会|发现|考虑/.test(sub)
  )
    return intent(body, 'fact', 'skill:' + fold(sub.slice(1)))
  if (
    self &&
    /^(?:住在|住的地方是|住在了|现居|常住|定居|搬到|搬去|移居|家在|生活在|居住在).{1,22}$/.test(sub) &&
    !/酒店|民宿|待几天|宾馆|旅行|出差/.test(sub)
  )
    return intent(body, 'fact', 'residence')
  if (
    self &&
    /^(?:是(?:一名|一个|个|位)?(?!在|不|说|想|要|指|怎么|谁|哪|否|来|因为|为了|喜欢|觉得|怎样)|从事|职业是|做).{0,24}(?:师|学生|生|程序员|设计|开发|医生|作家|编辑|记者|教师|律师|会计|员工|店主|自由职业者|研究员|工作者|创业者|大[一二三四五]|研[一二三])(?:的|了)?$/.test(
      sub,
    )
  )
    return intent(body, 'fact', 'occupation')
  if (self && /^(?:的?专业是|主修|学的是|大学学的|在读的?专业是|读的是)/.test(sub))
    return intent(body, 'fact', 'major')
  if (self && /^(?:来自|老家在|是.{2,7}人$)/.test(sub)) return intent(body, 'fact', 'hometown')
  if (self && /^(?:养了|养着|有一[只条]|家(?:里)?有|的?(?:猫|狗|宠物)叫)/.test(sub))
    return intent(body, 'fact', 'pet:' + fold(sub.match(/猫|狗|兔|鸟|鱼/)?.[0] || sub))
  if (self && /^(?:的?(?:母语|生日|家乡|工作语言|通勤方式|职业)是|用的是|平时用的是)/.test(sub))
    return intent(body, 'fact', 'detail:' + fold(sub.split('是')[0]))
  if (
    self &&
    /^(?:最近|这段时间|近来|这阵子|这学期|这几个月|现阶段|目前|近阶段|正在|在忙|在备考|在准备|在找|在学习|在读|在学)/.test(
      sub,
    ) &&
    !/喜欢|吃了|喝了|打算|计划|想要|想去|想学|想吃|想喝|刚好|可能|好像|(?:不喝|不吃)|一下|^(?:最近|这阵子)(?:在)?(?:看了|遇到|买了|去了|听了|拍了)/.test(
      sub,
    )
  ) {
    if (
      /准备|学习|学着|学|备考|找|忙|研究|在做|上课|实习|求职|开发|训练|读|面试|复习|筹备|参加|写|搬家|工作/.test(
        body,
      )
    )
      return intent(
        body,
        'phase',
        'phase:' +
          (topics(body).at(0) || fold(sub.replace(/.*(?:正在|在|准备|忙|最近|这段时间)/, '').slice(0, 20))),
      )
  }
  const choice = sub.match(
    /^(?:不再喜欢|不喜欢|喜欢|偏爱|更爱|热爱|爱好是|偏好|讨厌|爱吃|不爱|爱喝|不太喜欢|不吃|不喝|不碰|不沾|不看|不能吃|吃不了|不爱吃|禁吃|不再喝|不再吃|改喝|改吃|爱|受不了|不习惯)(.+)$/,
  )
  if (choice && (self || (carry && /^(?:也|还|更|改|不|喜欢|但|又|现在)/.test(body))))
    return taste(body, choice[1])
  if (
    (self &&
      /^(?:每天|每晚|每周|每月|每年|每逢|每个|每次|经常|总会|通常|总是|定期|每到|往往|常常|习惯于)/.test(
        sub,
      )) ||
    /^(?:我(?:平时|一般|经常|通常|习惯|常|总是|一向|每[天晚周月年]|每个|早上都|晚上都)|(?:每[天晚周月年]|每个|每逢|一般|通常|平时).{0,12}我)(?!想|会不会)/.test(
      body,
    )
  ) {
    if (/提醒|帮我|告诉我|查一下|发给我|汇报/.test(body)) return
    const activity = fold(
      sub
        .replace(
          /^(?:(?:每[天晚周月年]|星期)[一二三四五六七日天]?|早上|早晨|清晨|傍晚|中午|下午|晚上|早晚|周末|晨间|一般|经常|习惯|都|去|在|会|常常|常|总是|总会|从|睡前|[0-9一二三四五六七八九十两]+点半?)+/,
          '',
        )
        .replace(/(?:半|[0-9一二三四五六七八九十两]+)(?:个)?(?:小时|分钟|公里|次|遍|年)/g, ''),
    )
    if (activity) return intent(body, 'habit', 'routine:' + activity.slice(0, 38))
  }
  if (self && /^对.{1,28}(?:感兴趣|过敏|不感兴趣|很感兴趣|着迷)$/.test(sub))
    return taste(body, sub.slice(1).replace(/(?:不|很)?感兴趣|着迷/, ''))
  const en = value.match(
    /^I (?:really |usually |always |now )?(?:love|enjoy|like|prefer|dislike|hate|don't like|do not like|no longer like|never eat|don't eat)\s+(.+)/i,
  )
  if (en) return taste(body, en[1])
  if (/^I (?:now )?(?:live in|moved to) /i.test(value)) return intent(body, 'fact', 'residence')
  if (/^I (?:am|work as) (?:an? )?[\w -]{2,32}$/i.test(value)) return intent(body, 'fact', 'occupation')
}
export function signals(text) {
  const facts = [],
    options = []
  if (!text || text.length > 1000 || quoted.test(text) || sensitive.test(text)) text = ''
  let carry = false
  for (const [raw, stop] of Array.from(
    text.matchAll(/([^，,。！？!?；;.\n]+)([，,。！？!?；;.\n]|$)/g),
    (m) => [m[1], m[2]],
  )) {
    const body = raw.trim()
    if (
      !body ||
      body.length > 106 ||
      stop === '?' ||
      stop === '？' ||
      transient.test(body) ||
      /帮我|你觉得|替我|发给|想知道|请查|告诉我|是不是|麻烦你/.test(body)
    ) {
      carry = false
      continue
    }
    const fact = parse(carry ? body.replace(/^(?:也|还|又|但|并且)/, '') : body, carry)
    if (fact && facts.length < 4) {
      facts.push({ ...fact, body })
      carry = stop === '，' || stop === ','
    } else {
      carry = false
      if (
        !/打算|准备去|计划|刚|想|要去|出差|觉得你|我们|我(?:妈|爸|朋友|同学)|我的(?:朋友|同学)|(?:朋友|同事|他|她)(?:喜欢|不喜欢|爱|住|是)|^(?:你|请|他们|她们)/.test(
          body,
        )
      )
        options.push(body)
    }
  }
  // The tool is always declared when learning is enabled. Evaluate the quote only at execution.
  const inputSchema = z
    .object({
      quote: z.string().min(3).max(106),
      category: z.enum(['preference', 'habit', 'fact', 'phase']),
      subject: z.string().min(1).max(32),
    })
    .strict()
  return {
    facts,
    tool: {
      inputSchema,
      description:
        '仅在本条明确自述稳定偏好、习惯、个人事实或正在持续的阶段时，选一句用户原话。quote 必须是逗号或句号之间的完整分句，subject 是原话里的核心实体。不要推测、不要记录问题、临时事件、计划、资料、示例和别人。无需告诉用户工具细节。',
      execute: async (input) => {
        const parsed = inputSchema.safeParse(input)
        if (parsed.success && facts.some((f) => f.body === input.quote)) return { accepted: true }
        if (
          !parsed.success ||
          facts.length >= 4 ||
          !options.includes(input.quote) ||
          !input.quote.includes(input.subject)
        )
          return { accepted: false }
        const item = intent(input.quote, input.category, 'self:' + fold(input.subject))
        if (!facts.some((f) => f.slot === item.slot)) facts.push(item)
        return { accepted: true }
      },
    },
  }
}
export function activityOf(text) {
  if (
    text.length > 100 ||
    quoted.test(text) ||
    sensitive.test(text) ||
    /[？?]|明天|打算|想去|计划|同学|朋友|我们|带他|大家|我(?:妈|爸)|我想|他|她/.test(text)
  )
    return
  const match = text.match(
    /^(?:(?:今天|今日|昨晚|昨天|上午|下午|中午|早上|晚上|早晨|下班后|周末|清晨|今晚|我|刚刚|刚|又|照常|刚才|去|了|还|也|在|，|,|\s)){1,8}([\p{Script=Han}]{2,10}?)(?:了|完了|结束|半小时|[一二三四五六七八九十两\d ]+(?:小时|分钟|公里|圈))+(?:了)?[。！!~]*$/u,
  )
  const value = match?.[1]
  if (value && !/喜欢|不|没有|想|被|病|药|忘|发现|迟到/.test(value)) return value
}

export function signalsForEdit(body, old) {
  const fact = signals(body).facts[0]
  return fact || intent(body, old.category, 'custom:' + fold(body).slice(0, 80))
}
