function run({ text }, axu) {
  let list = axu.get('list') || []
  if (text.startsWith('看完 ')) {
    list = list.filter((title) => title !== text.slice(3).trim())
  } else if (text && text !== '清单') {
    if (text.length > 160) return '请只写下片名。'
    if (!list.includes(text)) list.push(text)
  }
  axu.put('list', list.slice(-120))
  return list.length
    ? '还想看的 ' +
        list.length +
        ' 部\n\n' +
        list.map((title, i) => i + 1 + '. ' + title).join('\n') +
        '\n\n用 /想看 看完 片名 标记完成。'
    : '清单还是空的。发 /想看 加上片名就能收下。'
}
