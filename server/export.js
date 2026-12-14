import { strToU8, zipSync } from 'fflate'
import { stamp } from './context.js'
const esc = (text) =>
  String(text).replace(
    /[&<>"']/g,
    (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c],
  )
export function exportDoc(db, d) {
  const files = {}
  let markdown = (d.body.startsWith('# ') ? '' : '# ' + d.title + '\n\n') + d.body
  const cards = []
  if (d.sources.length) markdown += '\n\n## 时间线\n'
  for (const m of d.sources) {
    const when = stamp(m.at)
    markdown += '\n### ' + when + '\n\n' + m.body + '\n'
    let image = ''
    if (m.photo) {
      const row = db.get('SELECT * FROM photos WHERE id=?', m.photo)
      if (row) {
        const name = 'photos/' + m.id + '.' + row.mime.split('/')[1]
        files[name] = row.data
        markdown += '\n![照片](' + name + ')\n'
        image = '<img loading="lazy" alt="" src="' + name + '">'
      }
    }
    cards.push('<article><time>' + when + '</time>' + image + '<p>' + esc(m.body) + '</p></article>')
  }
  files['journal.md'] = strToU8(markdown)
  files['index.html'] = strToU8(
    '<!doctype html><html lang="zh-CN"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>' +
      esc(d.title) +
      '</title><style>body{background:#fbf8f2;color:#38352d;font:17px/1.9 Georgia,"Songti SC",serif;margin:10vw auto;padding:0 7%;max-width:740px}p{white-space:pre-wrap;overflow-wrap:anywhere}b,time{color:#b25020;font:13px system-ui;letter-spacing:1px}h1{font-size:clamp(26px,5vw,42px)}article{border-top:1px solid #ded6c9;margin-top:2em;padding:1.5em 0;break-inside:avoid}img{width:100%;display:block;margin:1.2em 0;border-radius:12px}</style><b>AXU　/　阿序</b><h1>' +
      esc(d.title) +
      '</h1><p>' +
      esc(d.body) +
      '</p>' +
      cards.join('') +
      '</html>',
  )
  return zipSync(files, { level: 0 })
}
