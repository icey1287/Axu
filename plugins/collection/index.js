function run({ text }, axu) {
  let list = axu.get('list') || []
  if (text.startsWith('看完 ')) {
    const watched = text
      .slice(3)
      .trim()
      .replace(/^《|》$/g, '')
    if (!list.some((title) => title.replace(/^《|》$/g, '') === watched)) return '想看清单里没有这部作品。'
    list = list.filter((title) => title.replace(/^《|》$/g, '') !== watched)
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
        '\n\n看完后可以说「我看完了《' +
        list[0].replace(/^《|》$/g, '') +
        '》」。'
    : '清单还是空的，试试说「我想看宇宙探索编辑部」。'
}
