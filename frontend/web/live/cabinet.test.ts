import { readFileSync } from 'node:fs'
import { afterEach, expect, it, vi } from 'vitest'
import type { Setup } from '../processor'
import { cabinet } from '../process/cabinet'
import { amplify } from '../process/nam'
import { wav } from '../wav'
import { LiveCabinet, MAX_IR_BYTES, MAX_TAPS } from './cabinet'
import { LiveNam, QUANTUM } from './nam'
import { checkNam } from './namCheck'
import { readCabinet } from './readCabinet'

const module = new WebAssembly.Module(readFileSync(new URL('../process/nam-a1.wasm', import.meta.url)))
const weights = Float32Array.from({ length: 13802 }, (_, i) => Math.sin(i * 9) * .09)
const taps = Float32Array.from({ length: MAX_TAPS }, (_, i) => i === 0 ? .5 : Math.sin(i) * .003)
const signal = Float32Array.from({ length: QUANTUM }, (_, i) => (i % 17 - 8) / 64)
afterEach(() => vi.unstubAllGlobals())

it('rejects invalid, silent, oversize and stereo cabinets without truncation', async () => {
  const file = new File(['{}'], 'local.nam')
  await expect(checkNam(file, undefined, new File(['x'], 'cab.mp3'))).rejects.toThrow('WAV')
  await expect(checkNam(file, undefined, new File([new ArrayBuffer(MAX_IR_BYTES+1)], 'cab.wav'))).rejects.toThrow('64 KiB')
  for (const data of [new ArrayBuffer(24), wav([taps,taps]), wav([new Float32Array(MAX_TAPS+1)])])
    await expect(readCabinet('cab.wav', data)).rejects.toThrow('mono')
  const decoded = await readCabinet('cab.WAV', wav([taps]))
  expect(decoded).toHaveLength(MAX_TAPS)
  expect(decoded[0]).toBeCloseTo(.5, 4)
  for (const bad of [[], [0], [1,NaN], [1,Infinity], [16.1], new Array(MAX_TAPS+1).fill(1)]) {
    expect(() => new LiveNam({ module, weights, cabinet: Float32Array.from(bad) })).toThrow('cabinet')
  }
})

it('keeps every tap aligned across ring wraps and owns immutable coefficients', () => {
  const source = Float32Array.of(.5, -.25, .125)
  const filter = new LiveCabinet(source)
  source.fill(0)
  expect([1,0,0,0,1,0,0,0].map(x => filter.tick(x))).toEqual([.5,-.25,.125,0,.5,-.25,.125,0])
  const delayed = new Float32Array(MAX_TAPS)
  delayed[MAX_TAPS - 1] = 1
  const line = new LiveCabinet(delayed)
  for (let i = 0; i < MAX_TAPS * 2; ++i)
    expect(line.tick(i === 0 ? 1 : 0)).toBe(i === MAX_TAPS - 1 ? 1 : 0)
})

it('matches the primed offline amp and full-wet cabinet through repeated transports', () => {
  const reference = new Float32Array(QUANTUM * 16)
  for (let i = QUANTUM; i < reference.length; i++) reference[i] = Math.sin(i * 7) * .1
  const dry = reference.slice()
  amplify(module, [reference], weights, 0, 0, () => {})
  const ampOnly = reference.slice()
  cabinet([reference], [taps], 100)
  expect(ampOnly).not.toEqual(reference)
  for (let take = 0; take < 2; ++take) {
    const live = new LiveNam({ module, weights, cabinet: taps })
    const wet = new Float32Array(QUANTUM)
    let error = 0
    for (let start = QUANTUM; start < reference.length; start += QUANTUM) {
      const input = dry.slice(start, start + QUANTUM)
      expect(live.process(input, wet, QUANTUM)).toBe(true)
      expect(input).toEqual(dry.subarray(start, start + QUANTUM))
      for (let i = 0; i < QUANTUM; ++i) error = Math.max(error, Math.abs(wet[i] - reference[start + i]))
    }
    expect(error).toBeLessThan(1e-6)
  }
})

it('rejects mismatched worker replies instead of arming an amp alone', async () => {
  vi.stubGlobal('Worker', class {
    onmessage!: (message: object) => void
    terminate() {}
    postMessage() { this.onmessage({ data: { allowed: true, setup: { module, weights } } }) }
  })
  const file = new File(['{}'], 'local.nam')
  await expect(checkNam(file, undefined, new File([wav([taps])], 'cab.wav'))).rejects.toThrow('verify')
})

// Run the actual recording worklet with a synthetic signal, without a device.
it('keeps the transferred journal dry during combined monitoring, mute and failure', async () => {
  const wasm = new WebAssembly.Module(readFileSync(new URL('../mixer.wasm', import.meta.url)))
  const packets: { type: string; buffer: Float32Array; count: number }[] = []
  type Processor = new (options: { processorOptions: Setup }) => {
    port: { onmessage(event: { data: string }): void }
    process(inputs: Float32Array[][], outputs: Float32Array[][]): boolean
  }
  let Processor!: Processor
  vi.resetModules()
  vi.stubGlobal('AudioWorkletProcessor', class {
    port = { postMessage(packet: object, transfer: Transferable[] = []) {
      packets.push(structuredClone(packet, { transfer }) as typeof packets[number])
    }}
  })
  vi.stubGlobal('registerProcessor', (_: string, ctor: Processor) => { Processor = ctor })
  await import('../processor')
  for (const fault of ['none', 'setup', 'quantum']) {
    packets.length = 0
    const nam = { module, weights, cabinet: fault === 'setup' ? new Float32Array(4) : taps }
    const monitor = { nam, db: -12, lowCut: false, compress: false }
    const n = fault === 'quantum' ? QUANTUM-1 : QUANTUM
    const node = new Processor({ processorOptions: { wasm, start: 0, stop: 2*n, voices: [], record: true, monitor } })
    const input = signal.slice(0,n)
    for (let block = 0; block < 2; ++block) {
      if (block && fault === 'none') node.port.onmessage({ data: 'mute-input' })
      const out = [new Float32Array(n), new Float32Array(n)]
      expect(node.process([[input]], [out])).toBe(block === 0)
      expect(out.every(channel => channel.some(x => x !== 0))).toBe(fault === 'none' && block === 0)
      expect(input).toEqual(signal.slice(0,n))
    }
    expect(packets.filter(p => p.type === 'monitor-muted')).toHaveLength(fault === 'none' ? 0 : 1)
    const pcm = packets.find(p => p.type === 'pcm')!
    expect(pcm.count).toBe(2*n)
    expect(pcm.buffer.slice(0, 2*n)).toEqual(Float32Array.from([...input,...input]))
    expect(packets.at(-1)).toMatchObject({ type: 'end', error: undefined })
  }
})
