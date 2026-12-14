function run({ text, now }, axu) {
  const since = Date.parse(now.slice(0, 10) + 'T00:00:00Z') - 6 * 86400000
  const rows = axu
    .recall('')
    .filter((m) => m.kind === 'moment' && Date.parse(m.date.slice(0, 10) + 'T00:00:00Z') >= since)
  if (!rows.length) return '这一周还没有亲历记录。可以先发「记下」加上你想留下的事。'
  const excerpts = rows.map((m) => m.date + ' ' + m.body).join('\n')
  const letter = axu.ask(
    (text || '写给未来的我') + '。写成一封短笺，只用以下事实，不编造经历。材料：\n' + excerpts,
  )
  axu.document('一周来信 · ' + now.slice(0, 10), letter + '\n\n## 亲历片段\n\n' + excerpts)
  return letter
}
