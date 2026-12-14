import { config } from '../server/config.js'
import { readPublic } from '../server/browser.js'
const urls = process.argv.slice(2)
for (const url of urls.length
  ? urls
  : [
      'https://example.com',
      'https://jobs.bytedance.com/campus/position',
      'https://space.bilibili.com/2/upload/video',
    ]) {
  try {
    const p = await readPublic(config, url)
    console.log(
      url,
      p.title,
      p.format,
      p.text.length,
      p.links.length,
      p.links.slice(0, 4).map((a) => a.title),
    )
  } catch (e) {
    console.log(url, e.message)
    process.exitCode = 1
  }
}
