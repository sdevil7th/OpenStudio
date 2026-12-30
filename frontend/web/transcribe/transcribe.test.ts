import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'
import { sampleRate, validatePattern } from '../instruments/pattern'
import { analyze, quantize, type Detection } from './analysis'
import { initialize } from './model'
import { transcribe } from './index'

const module = new WebAssembly.Module(readFileSync(new URL('./pitch.wasm', import.meta.url)))
const model = Uint8Array.from(readFileSync(new URL('../../../resources/models/basic_pitch_nmp.onnx', import.meta.url)))
const tone = (frames: number) => Float32Array.from({ length: frames },
  (_, i) => 0.45 * Math.sin(2 * Math.PI * 440 * i / sampleRate))

describe('local Basic Pitch transcription', () => {
  it('rejects wrong graph versions and corrupt model bytes', async () => {
    expect(WebAssembly.Module.imports(module)).toEqual([])
    await expect(initialize(module, new ArrayBuffer(3))).rejects.toThrow(/Unsupported/)
    const corrupt = model.slice()
    corrupt[95091] ^= 1
    await expect(initialize(module, corrupt.buffer)).rejects.toThrow(/verification/)
  })

  it('transcribes a sustained test tone across windows with the bundled ONNX weights', async () => {
    const engine = await initialize(module, model.buffer)
    const samples = tone(sampleRate * 2)
    const before = samples.slice()
    const progress: number[] = []
    const { pattern } = analyze(engine, [samples, samples], 120, p => progress.push(p))
    expect(pattern).toEqual(validatePattern(pattern))
    expect(pattern.bars).toBe(1)
    const target = pattern.notes.find(n => n.pitch === 69)
    expect(target?.step).toBe(0)
    expect(target?.length).toBeGreaterThanOrEqual(15)
    expect(progress).toHaveLength(2)
    expect(progress[0]).toBeGreaterThan(0)
    expect(progress[1]).toBe(1)
    expect(Buffer.from(before.buffer).equals(Buffer.from(samples.buffer))).toBe(true)
  })

  it('refuses malformed, silent or long clips, and cancels before allocating a worker', async () => {
    const engine = await initialize(module, model.buffer)
    expect(() => analyze(engine, [new Float32Array(200)], 120, () => {})).toThrow(/silent/)
    expect(() => analyze(engine, [Float32Array.of(NaN)], 120, () => {})).toThrow(/Invalid/)
    await expect(transcribe([tone(1), tone(2)], 120)).rejects.toThrow(/stereo/)
    await expect(transcribe([tone(1)], 0)).rejects.toThrow(/tempo/)
    await expect(transcribe([new Float32Array(8 * sampleRate + 1)], 120)).rejects.toThrow(/four bars/)
    const controller = new AbortController()
    controller.abort()
    await expect(transcribe([tone(1)], 120, { signal: controller.signal })).rejects.toMatchObject({ name: 'AbortError' })
  })

  it('counts out-of-range and overlapping estimates, keeps the strongest candidate and splits long notes', () => {
    const hit: Detection = { pitch: 60, start: 0, end: 3, velocity: 110, confidence: 0.91 }
    const { pattern, skipped } = quantize([
      { ...hit, confidence: 0.35, velocity: 50 }, { ...hit, pitch: 21 }, hit,
    ], sampleRate * 3, 120)
    expect(skipped).toBe(2)
    expect(pattern.bars).toBe(2)
    expect(pattern.notes).toEqual([
      { pitch: 60, step: 0, length: 16, velocity: 110 }, { pitch: 60, step: 16, length: 8, velocity: 110 },
    ])
    expect(() => quantize([], sampleRate, 120)).toThrow(/No playable/)
  })
})
