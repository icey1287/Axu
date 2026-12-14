import { spawnSync } from 'node:child_process'
import { fileURLToPath } from 'node:url'
import tone from '@tonejs/midi'
import assert from 'node:assert/strict'

const rate = 22050
const samples = new Float32Array(rate * 3)
for (let i = 0; i < samples.length; i++) {
  const t = i / rate,
    u = t % 1
  const w = 2 * Math.PI * [440, 523.25, 659.25][Math.floor(t)] * u
  samples[i] = (Math.sin(w) + 0.3 * Math.sin(2 * w) + 0.2 * Math.sin(3 * w)) * 0.52 * Math.exp(-3.5 * u)
}
const script = process.argv[2] || fileURLToPath(new URL('../server/pitch.js', import.meta.url))
const result = spawnSync(process.execPath, [script], {
  input: Buffer.from(samples.buffer),
  encoding: 'utf8',
  timeout: 30000,
})
assert.equal(result.status, 0, result.stderr.slice(-500) + ' ' + result.stdout.slice(-280))
const output = JSON.parse(result.stdout.trim().split('\n').at(-1))
const notes = new tone.Midi(Buffer.from(output.midi, 'base64')).tracks.flatMap((t) =>
  t.notes.map((n) => n.midi),
)
for (const pitch of [69, 72, 76]) assert(notes.includes(pitch))
console.log('MIDI ✓', notes)
