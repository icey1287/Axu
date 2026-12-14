import { publicURL } from './network.js'
import { need } from './errors.js'

const clean = (value) =>
  String(value || '')
    .replace(/\s+/g, ' ')
    .trim()
const chromeOnly = /^(?:space\.bilibili\.com|www\.bilibili\.com|jobs\.bytedance\.com)$/
export const dynamicSite = (host) => chromeOnly.test(host)
export function readable(text, title) {
  need(
    !/安全验证|验证码用于|Unfortunately, bots|访问受限|异常请求|Just a moment|captcha|人机验证|sign in to continue|verify you are human|请先登录/i.test(
      title + ' ' + text.slice(0, 250),
    ),
    '网页需要验证或登录。',
  )
}

export function decodePage({ type, body }) {
  const charset =
    (type + ' ' + body.toString('latin1', 0, 1024)).match(/charset\s*=\s*["']?([\w-]+)/i)?.[1] || 'utf-8'
  return new TextDecoder(charset).decode(body)
}

// htmlparser2 only reads markup. This path runs no page scripts and never
// downloads images, fonts, stylesheets, iframes or other subresources.
export async function staticPage(html, url) {
  const { parseDocument, DomUtils: dom } = await import('htmlparser2')
  const doc = parseDocument(
    html.replace(/<\/(?:p|div|section|article|li|tr|h[1-6]|pre|blockquote)>|<br\s*\/?>/gi, '$&\n'),
  )
  const first = (name) => dom.getElementsByTagName(name, doc, true, 1)[0]
  const title = clean(dom.innerText(first('title') || [])).slice(0, 180) || new URL(url).hostname
  const search = new URL(url).hostname === 'html.duckduckgo.com'
  const root = first('main') || first('body') || doc
  const scripted = Boolean(first('script'))
  const omit = new Set(['style', 'script', 'noscript', 'nav', 'footer', 'iframe', 'template', 'svg', 'form'])
  const hidden = dom.findAll(
    (node) => omit.has(node.name) || 'hidden' in node.attribs || node.attribs['aria-hidden'] === 'true',
    [root],
  )
  for (const node of hidden) dom.removeElement(node)
  const lines = dom.innerText(root).split('\n').map(clean).filter(Boolean)
  const text = [...new Set(lines)].join('\n').slice(0, 26000)
  readable(text, title)
  // A client-rendered shell is not the article. Let the browser render it.
  if (
    text.length < 12 ||
    /enable javascript|请开启 javascript|loading[.…]{2}/i.test(text.slice(0, 140)) ||
    (text.length < 180 && scripted && !first('p'))
  )
    return
  const links = new Map()
  for (const a of dom.getElementsByTagName('a', root, true, 400)) {
    if (!a.attribs.href || (search && !a.attribs.class?.split(/\s+/).includes('result__a'))) continue
    const label = clean(a.attribs.title || dom.innerText(a) || a.attribs['aria-label']).slice(0, 180)
    if (label.length < 2) continue
    try {
      let href = URL.parse(a.attribs.href, url)
      if (!href) continue
      if (search && href.searchParams.has('uddg')) href = publicURL(href.searchParams.get('uddg'))
      const target = publicURL(href.href).href
      if (!links.has(target)) links.set(target, { title: label, url: target })
      if (links.size === 65) break
    } catch {
      continue
    }
  }
  return { title, url, text, links: [...links.values()], format: 'web' }
}
