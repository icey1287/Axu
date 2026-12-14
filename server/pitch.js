// Optional child process. AVFoundation sends mono 22,050 Hz float samples.
// All model tensors leave memory when this process exits.
import * as tf from '@tensorflow/tfjs'
import { BasicPitch, noteFramesToTime, outputToNotesPoly } from '@spotify/basic-pitch'
import tone from '@tonejs/midi'
import { existsSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'

const send = (value) => process.stdout.write(JSON.stringify(value) + '\n')
const rate = 22050
async function run() {
  const chunks = []
  let size = 0
  for await (const chunk of process.stdin) {
    size += chunk.length
    if (size > rate * 4 * 600) throw Error()
    chunks.push(chunk)
  }
  if (size % 4 || size < rate * 4 * 0.4) throw Error()
  const b = Buffer.concat(chunks)
  const samples = new Float32Array(b.buffer, b.byteOffset, size / 4)
  const root = fileURLToPath(new URL('../', import.meta.url))
  const path = existsSync(join(root, 'model/model.json'))
    ? join(root, 'model')
    : join(root, 'node_modules/@spotify/basic-pitch/model')
  const { modelTopology, weightsManifest } = JSON.parse(readFileSync(join(path, 'model.json'), 'utf8'))
  const weights = readFileSync(join(path, 'group1-shard1of1.bin'))
  await tf.setBackend('cpu')
  await tf.ready()
  const graph = await tf.loadGraphModel(
    tf.io.fromMemory({
      modelTopology,
      weightSpecs: weightsManifest[0].weights,
      weightData: weights.buffer.slice(weights.byteOffset, weights.byteOffset + weights.byteLength),
    }),
  )
  const engine = new BasicPitch(Promise.resolve(graph))
  const midi = new tone.Midi()
  const track = midi.addTrack()
  track.name = 'Axu'
  for (let offset = 0; offset < samples.length; offset += rate * 16) {
    const segment = samples.subarray(offset, offset + rate * 16)
    if (segment.length < rate / 12) break
    const frames = [],
      onsets = []
    tf.engine().startScope()
    try {
      await engine.evaluateModel(
        segment,
        (f, o) => {
          frames.push(...f)
          onsets.push(...o)
        },
        (p) => send({ progress: (offset + p * segment.length) / samples.length }),
      )
      const notes = noteFramesToTime(outputToNotesPoly(frames, onsets, 0.4, 0.28, 5))
      for (const n of notes) {
        track.addNote({
          midi: n.pitchMidi,
          time: n.startTimeSeconds + offset / rate,
          duration: n.durationSeconds,
          velocity: Math.min(1, Math.max(0.12, n.amplitude)),
        })
      }
    } finally {
      tf.engine().endScope()
    }
  }
  if (!track.notes.length) return send({ error: '没有识别到音符。请选择更清晰的独奏录音。' })
  send({
    duration: samples.length / rate,
    notes: track.notes.length,
    midi: Buffer.from(midi.toArray()).toString('base64'),
  })
}
run().catch((e) => {
  send({ error: '录音转谱失败，请更换文件或检查本机模型。' })
  process.exitCode = 1
})
