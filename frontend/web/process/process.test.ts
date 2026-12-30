import { describe, it, expect } from 'vitest'
import { readFileSync } from 'node:fs'
import { RATE } from '../session'
import { processRack, protect, rackDefaults } from './rack'
import { analyze, correct, label } from './pitch'
import { amplify, readCapture } from './nam'

const sine = (hz: number, length = RATE) =>
  Float32Array.from({ length }, (_, i) => 0.3 * Math.sin(2 * Math.PI * hz * i / RATE))

describe('Offline clip processing', () => {
  it('preserves flat rack audio bit for bit and applies peaking gain', () => {
    const original = sine(1200), copy = original.slice()
    processRack([copy], rackDefaults)
    expect(copy.every((x, i) => x === original[i])).toBe(true)
    processRack([copy], { ...rackDefaults, mid: 6 })
    expect(copy[12010]).toBeCloseTo(0.3 * 10 ** (6 / 20), 4)
  })

  it('links compressor gain across channels and scales both channels together', () => {
    const left = new Float32Array(4800).fill(1), right = new Float32Array(4800).fill(-0.5)
    processRack([left, right], { ...rackDefaults, threshold: -24 })
    expect(left[4799]).toBeLessThan(0.2)
    expect(left[4799]).toBe(-2 * right[4799])
    left[0] = 2
    expect(protect([left, right])).toBeCloseTo(-6.0206)
    expect(left[0]).toBe(1)
    expect(left[4799]).toBe(-2 * right[4799])
    expect(() => protect([Float32Array.of(NaN)])).toThrow()
  })

  it('places repeat taps in sample time, keeps the clip length and produces a decay', () => {
    const impulse = new Float32Array(RATE)
    impulse[0] = 1
    const room = impulse.slice()
    processRack([impulse], { ...rackDefaults, delay: 50, time: 100, feedback: 50 })
    expect(impulse[4800]).toBe(0.5)
    expect(impulse[9600]).toBe(0.25)
    processRack([room], { ...rackDefaults, room: 50 })
    expect(room[0]).toBe(0.5)
    expect(room.slice(1000).some(x => x !== 0)).toBe(true)
    expect(room.length).toBe(RATE)
    expect(room.every(Number.isFinite)).toBe(true)
  })

  it('rejects silence, DC and short inputs, groups a monophonic test signal', () => {
    expect(analyze([new Float32Array(100)])).toEqual([])
    expect(analyze([new Float32Array(RATE)])).toEqual([])
    expect(analyze([new Float32Array(RATE).fill(0.25)])).toEqual([])
    const x = new Float32Array(3 * RATE)
    x.set(sine(220))
    x.set(sine(440), 2 * RATE)
    const notes = analyze([x])
    expect(notes.map(n => label(n.midi))).toEqual(['A3', 'A4'])
    expect(notes[0].stop).toBeLessThan(notes[1].start)
  })

  it('preserves strength zero exactly, linked stereo timing, boundaries and finite output', () => {
    const signal = sine(436)
    const original = signal.slice(), other = signal.map(x => -x)
    const notes = analyze([signal])
    expect(notes).toHaveLength(1)
    expect(notes[0].target).toBe(69)
    correct([signal], notes, 0)
    expect(signal.every((x, i) => x === original[i])).toBe(true)
    correct([signal, other], notes, 100)
    expect(signal.every((x, i) => Number.isFinite(x) && x === -other[i])).toBe(true)
    expect(signal.some((x, i) => x !== original[i])).toBe(true)
    expect(signal.at(-1)).toBe(original.at(-1))
    expect(signal.length).toBe(RATE)
    expect(() => correct([signal], [{ ...notes[0], target: 120 }], 100)).toThrow()
  })
})

const layer = { input_size: 1, condition_size: 1, head_size: 8, channels: 16, kernel_size: 3,
  dilations: Array.from({ length: 10 }, (_, i) => 2 ** i), activation: 'Tanh', gated: false, head_bias: false }
const config = { layers: [layer, { ...layer, input_size: 16, head_size: 1, channels: 8, head_bias: true }],
  head: null, head_scale: 0.02 }
const file = (fields: object = {}) => new TextEncoder().encode(JSON.stringify({ version: '0.5.0', architecture: 'WaveNet',
  config, weights: new Array(13802).fill(0), ...fields })).buffer

describe('A1 weights-only adapter', () => {
  it('rejects unsupported topologies, rates, shape changes, sizes and non-numeric weights', async () => {
    for (const data of [{ sample_rate: 44100 }, { config: { ...config, condition_dsp: {} } },
      { config: { ...config, layers: [{ ...layer, gated: true }, config.layers[1]] } },
      { weights: [1] }, { weights: new Array(13802).fill(null) }, { architecture: 'LSTM' }]) {
      expect(() => readCapture('test.nam', file(data))).toThrow()
    }
    expect(() => readCapture('x.nam', new ArrayBuffer(1024 * 1024 + 1))).toThrow()
  })

  it('executes the bundled module with synthetic weights, two channels and a partial final block', async () => {
    const module = await WebAssembly.compile(readFileSync(new URL('./nam-a1.wasm', import.meta.url)))
    const weights = readCapture('test.nam', file({ sample_rate: RATE }))
    const audio = [sine(400, 257), sine(440, 257)]
    const meters:{input:number;output:number}[]=[]
    const input=audio.map(c=>Math.max(...c.map(Math.abs)))
    amplify(module, audio, weights, 0, 0, () => {},'A1',channel=>meters.push(channel))
    expect(meters).toEqual(input.map(peak=>({input:peak,output:0})))
    expect(audio.every(channel => channel.every(x => x === 0))).toBe(true)
    weights[0] = Infinity
    expect(() => amplify(module, audio, weights, 0, 0, () => {})).toThrow()
  })
})
