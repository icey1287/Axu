import { need, UserError } from './errors.js'

// iLink sometimes delivers Tencent SILK without a transcript. Check each frame
// before handing it to WASM and keep the Mac speech service entirely offline.
export async function normalizeVoice(bytes, name) {
  const start = bytes[0] === 2 ? 1 : 0
  if (bytes.subarray(start, start + 9).toString('latin1') !== '#!SILK_V3') return { bytes, name }
  const invalid = '微信语音不完整，请重新发一次。'
  need(bytes.length <= 1024 * 1024, '语音过长，请分段发送。')
  let frames = 0
  for (let cursor = start + 9; cursor < bytes.length;) {
    need(cursor + 2 <= bytes.length, invalid)
    const n = bytes.readInt16LE(cursor)
    cursor += 2
    if (n === -1 && cursor === bytes.length) break
    need(n >= 0 && n <= 1250 && cursor + n <= bytes.length, invalid)
    need(++frames <= 4500, '请发送 90 秒以内的语音。')
    cursor += n
  }
  need(frames > 0, invalid)
  try {
    const { decode } = await import('silk-wasm')
    const rate = 24000
    const { data } = await decode(Uint8Array.from(bytes), rate)
    if (!data.length || data.length > rate * 2 * 90) throw Error()
    const header = Buffer.alloc(44)
    header.write('RIFF')
    header.writeUInt32LE(data.length + 36, 4)
    header.write('WAVEfmt ', 8)
    header.writeUInt32LE(16, 16)
    header.writeUInt16LE(1, 20)
    header.writeUInt16LE(1, 22)
    header.writeUInt32LE(rate, 24)
    header.writeUInt32LE(rate * 2, 28)
    header.writeUInt16LE(2, 32)
    header.writeUInt16LE(16, 34)
    header.write('data', 36)
    header.writeUInt32LE(data.length, 40)
    return { name: '语音.wav', bytes: Buffer.concat([header, data]) }
  } catch {
    throw new UserError('无法解码这段语音。可以试试微信自带的语音转文字。')
  }
}
