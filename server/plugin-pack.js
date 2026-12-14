import { zipSync, unzipSync, strToU8 } from 'fflate'
import { need, UserError } from './errors.js'

export const pluginFiles = { 'axu.json': 16000, 'index.js': 96000 }
export const validSlug = /^[a-z][a-z0-9-]{1,47}$/

// No database, settings, worktree or extra files from the developer's directory.
export function packagePlugin({ slug, manifest, code }) {
  need(validSlug.test(slug), '无效的插件名')
  const json = JSON.stringify(manifest)
  need(Buffer.byteLength(json) <= pluginFiles['axu.json'], '清单过长，请精简后导出')
  return zipSync({ [slug + '/axu.json']: strToU8(json), [slug + '/index.js']: strToU8(code) })
}

// Never extract paths from archives. Only read two bounded byte strings into
// memory, stage them under fixed names and validate with the usual loader.
export function unpackPlugin(bytes) {
  const seen = new Map()
  let folder
  try {
    need(bytes.length <= 160000, '插件包过大')
    const table = unzipSync(bytes, {
      filter({ name, originalSize, size, compression }) {
        const match = name.match(/^(?:([a-z][a-z0-9-]{1,47})\/)?(axu\.json|index\.js)?$/)
        need(match && name.length, '插件包中只应包含 axu.json 和 index.js')
        const [, prefix = '', file] = match
        if (folder === undefined) folder = prefix
        need(folder === prefix && !seen.has(file), '文件重复或不在同一个插件目录')
        if (!file) return false
        need((compression === 0 || compression === 8) && size <= bytes.length, '不支持的压缩格式')
        need(originalSize > 0 && originalSize <= pluginFiles[file], '插件文件为空或过大')
        seen.set(file, { name, originalSize })
        return true
      },
    })
    const files = {}
    for (const file of Object.keys(pluginFiles)) {
      const entry = seen.get(file)
      const buf = entry && table[entry.name]
      need(
        buf && buf.length === entry.originalSize && buf.length <= pluginFiles[file],
        '插件包缺少文件或已经损坏',
      )
      files[file] = buf
    }
    return { folder, files }
  } catch (error) {
    if (error instanceof UserError) throw error
    throw new UserError('无法打开这个 ZIP 插件包，请确认文件完整。')
  }
}
