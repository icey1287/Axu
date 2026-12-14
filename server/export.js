import { strToU8, zipSync } from 'fflate'
import { stamp } from './context.js'

// A plain Markdown export keeps the complete chronological text too. Only the
// ZIP contains relative photo links, so there are no dangling file references.
export function documentMarkdown(doc, photoLink) {
  let markdown = (doc.body.startsWith('# ') ? '' : '# ' + doc.title + '\n\n') + doc.body
  if (doc.sources.length) markdown += '\n\n## 当时的片段\n'
  for (const m of doc.sources) {
    markdown += '\n### ' + stamp(m.at) + '\n\n' + m.body + '\n'
    const photo = m.photo && photoLink?.(m)
    if (photo) markdown += '\n![照片](' + photo + ')\n'
  }
  return markdown
}

export function exportDoc(db, doc) {
  const files = {}
  const markdown = documentMarkdown(doc, (m) => {
    const row = db.get('SELECT * FROM photos WHERE id=?', m.photo)
    if (!row) return
    const name = 'photos/' + m.id + '.' + row.mime.split('/')[1]
    files[name] = row.data
    return name
  })
  files['journal.md'] = strToU8(markdown)
  return zipSync(files, { level: 0 })
}
