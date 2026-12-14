function run({ text, now }, axu) {
  const log = axu.get('sessions') || []
  const found = text.trim().match(/^(\d{1,3})\s*(?:分钟|分|min)?\s*(.{0,90})$/i)
  let receipt = ''
  if (found) {
    const minutes = Number(found[1])
    if (!minutes || minutes > 720) return '请填写 1 到 720 分钟。'
    const piece = found[2] || '自由练习'
    log.push({ at: now, minutes, piece })
    axu.put('sessions', log.slice(-180))
    receipt = '已记录「' + piece + '」' + minutes + ' 分钟。\n\n'
  } else if (text && !/^(本周|统计|查看)$/.test(text)) {
    return '发「/练琴 30 分钟 月光」记录练习，发「/练琴 本周」查看统计。'
  }
  const today = new Date(now.slice(0, 10) + 'T00:00:00Z')
  today.setUTCDate(today.getUTCDate() - ((today.getUTCDay() + 6) % 7))
  const recent = log.filter((s) => s.at.slice(0, 10) >= today.toISOString().slice(0, 10))
  const days = new Set(recent.map((s) => s.at.slice(0, 10))).size
  const minutes = recent.reduce((sum, s) => sum + s.minutes, 0)
  return (
    receipt +
    '本周 ' +
    days +
    ' 天，共 ' +
    minutes +
    ' 分钟。' +
    (recent.length
      ? '\n\n' +
        recent
          .slice(-6)
          .reverse()
          .map((s) => '- ' + s.at.slice(5, 10) + ' · ' + s.piece + ' · ' + s.minutes + ' 分钟')
          .join('\n')
      : '\n从第一段练习开始吧。')
  )
}
