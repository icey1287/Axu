function run({text, now, space, preview}, axu) {
  const rules = [
    ["交通", /地铁|公交|打车|出租车|滴滴|高铁|动车|火车|机票|车票|船票|停车|过路费|加油|租车|骑行|大巴/],
    ["餐饮", /早餐|早饭|午餐|午饭|晚餐|晚饭|夜宵|小吃|咖啡|奶茶|饮料|矿泉水|水果|火锅|烧烤|海鲜|沙茶面|米粉|面条|包子|饭|粥|汤|饼/],
    ["住宿", /酒店|民宿|旅馆|客栈|青旅|房费|住宿/],
    ["游玩", /门票|景区|景点|博物馆|导游|乐园|演出|游船/],
    ["购物", /伴手礼|特产|纪念品|超市|购物|衣服/],
    ["其他", /.*/]
  ]
  const names = rules.map(rule => rule[0])
  let input = (text || "").trim().replace(/[。！!]$/, "")
  // “船票 28.5 元”、“一杯咖啡花了18块”和原来的金额在前形式共用分位校验。
  const spoken = input.match(/^([^\d，,。？！?]{1,60}?)\s*(?:花了|用了|付了|花费|共计|，|,)?\s*[¥￥]?(\d+(?:\.\d+)?)\s*(?:元钱?|块钱?)?$/)
  if (spoken && spoken[1].trim() && !/[负减+\-]/.test(spoken[1])) input = spoken[2] + " " + spoken[1].trim()
  else input = input.replace(/^[¥￥]?(\d+(?:\.\d+)?)\s*(?:元钱?|块钱?)\s*(.+)$/, "$1 $2")
  const help = [
    "可以说「记一笔，船票 28.5 元」。我会自动分类，也可以写「记一笔 28.50 交通 船票」。",
    "可选类别有" + names.join("、") + "。",
    "查总额就问「这趟花了多少？」",
    "记错了可以说「撤销上一笔旅费」。"
  ].join("\n")
  if (!input || input === "帮助") return help

  function money(cents) {
    return Math.floor(cents / 100) + "." + String(cents % 100).padStart(2, "0") + " 元"
  }
  function describe(entry) {
    return entry.category + " · " + entry.note + " " + money(entry.cents)
  }

  // 每页只读写最近的 100 笔，汇总与笔数单独保存。
  const book = axu.get("book") || {count: 0, sums: {}}
  const total = names.reduce((sum, name) => sum + (book.sums[name] || 0), 0)
  if (input === "合计") {
    const lines = ["本工作区共 " + book.count + " 笔"]
    for (const name of names) {
      if (book.sums[name]) lines.push(name + " " + money(book.sums[name]))
    }
    lines.push("总额 " + money(total))
    if (!book.count) lines.push("试着说「记一笔，船票 28.5 元」。")
    return lines.join("\n")
  }

  const undo = input === "撤销" || input === "撤销上一笔"
  if (undo && !book.count) return "没有可撤销的记录。"
  let entry
  if (!undo) {
    const parts = input.split(/\s+/)
    const amount = parts.shift()
    const error = "请输入 0.01 至 99999999.99 元的金额，最多两位小数。"
    if (!/^\d{1,8}(?:\.\d{1,2})?$/.test(amount)) return error + "\n" + help
    const [yuan, fraction = ""] = amount.split(".")
    const cents = Number(yuan) * 100 + Number(fraction.padEnd(2, "0"))
    if (!cents) return error
    if (!parts.length) return "请写下买了什么，比如「记一笔，船票 28.5 元」。"
    const explicit = parts.length > 1 && names.includes(parts[0]) ? parts.shift() : null
    const note = parts.join(" ")
    if (note.length > 60 || /[\x00-\x1f]/.test(note)) return "说明限 60 字以内，请去掉控制字符。"
    const category = explicit || (names.includes(note) ? note : rules.find(rule => rule[1].test(note))[0])
    if (book.count >= 3000) return "本工作区已记满 3000 笔，请换工作区继续记账。"
    entry = {cents, category, note, time: now}
  }

  const index = undo ? book.count - 1 : book.count
  const key = "page-" + Math.floor(index / 100)
  const page = axu.get(key) || []
  if (page.length !== index % 100 + (undo ? 1 : 0)) return "账本笔数与明细不一致，未修改记录。"
  if (undo) entry = page.pop()
  else page.push(entry)
  const delta = undo ? -entry.cents : entry.cents
  book.count += undo ? -1 : 1
  book.sums[entry.category] = (book.sums[entry.category] || 0) + delta
  axu.put(key, page)
  axu.put("book", book)
  if (preview) return describe(entry)
  return (undo ? "已撤销 " : "记好了，") + describe(entry) + "\n总额 " + money(total + delta)
}
