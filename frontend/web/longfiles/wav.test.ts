import { expect, it, vi } from 'vitest'
import { readFrames, RATE, FRAME_LIMIT } from '../session'
import { decodeWav } from './wav'

type Options = { bits?: number; channels?: number; rate?: number; type?: number; extended?: boolean; pad?: boolean }
function file(data: ArrayBuffer, { bits = 16, channels = 1, rate = RATE, type = 1, extended, pad }: Options = {}) {
  const start = 44 + (extended ? 24 : 0) + (pad ? 10 : 0)
  const header = new Uint8Array(start)
  const view = new DataView(header.buffer)
  const text = (i: number, s: string) => header.set(new TextEncoder().encode(s), i)
  const stride = channels * bits / 8
  text(0, 'RIFF')
  view.setUint32(4, start + data.byteLength - 8, true)
  text(8, 'WAVEfmt ')
  view.setUint32(16, extended ? 40 : 16, true)
  view.setUint16(20, extended ? 0xfffe : type, true)
  view.setUint16(22, channels, true)
  view.setUint32(24, rate, true)
  view.setUint32(28, rate * stride, true)
  view.setUint16(32, stride, true)
  view.setUint16(34, bits, true)
  if (extended) {
    view.setUint16(36, 22, true)
    view.setUint16(38, bits, true)
    view.setUint32(44, type, true)
    header.set([0,0,16,0,128,0,0,170,0,56,155,113],48)
  }
  if (pad) {
    text(start-18, 'JUNK')
    view.setUint32(start-14, 1, true)
    view.setUint8(start-10, 17)
  }
  text(start-8, 'data')
  view.setUint32(start-4, data.byteLength, true)
  return new Blob([header, data])
}

it('reads canonical and extensible integer PCM without normalizing quiet channels', async () => {
  const examples = [
    file(new Uint8Array([0,128,192]).buffer, { bits:8 }),
    file(new Int16Array([-32768,0,16384]).buffer, { pad:true }),
    file(new Uint8Array([0,0,128, 0,0,0, 0,0,64]).buffer, { bits:24, extended:true, pad:true }),
    file(new Int32Array([-2147483648,0,1073741824]).buffer, { bits:32 }),
  ]
  for (const wav of examples) {
    const take = (await decodeWav(wav))!
    expect(await readFrames(take, 0, 3)).toEqual([Float32Array.of(-1,0,.5)])
  }
})

it('reads floating point WAV, preserves samples above unity and the sign of zero, isolates stereo planes', async () => {
  const samples = [1.125,-.25,.25,0,-.5,-0]
  for (const bits of [32,64]) {
    const data = bits === 32 ? new Float32Array(samples) : new Float64Array(samples)
    const wav = file(data.buffer, { bits, type: 3, extended:true, channels:2 })
    expect(await readFrames((await decodeWav(wav))!,0,3)).toEqual([
      Float32Array.of(1.125,.25,-.5), Float32Array.of(-.25,0,-0),
    ])
  }
})

it.each([8000,44100,48000,88200,96000,192000,384000])('resamples %i Hz without drift at page boundaries', async rate => {
  const frames = rate * 2 + 7
  const input = new Float32Array(frames*2)
  for (let i = 0; i < frames; ++i) {
    input[2*i] = .5 * Math.sin(i * 880 * Math.PI / rate)
    input[2*i+1] = -.75
  }
  const source = (await decodeWav(file(input.buffer, { rate, type:3, bits:32, channels:2 })))!
  expect(source.frames).toBe(Math.round(frames * RATE / rate))
  const [left, right] = await readFrames(source, 0, source.frames)
  let error = 0
  for (let n = 200; n < left.length - 200; n++) {
    error = Math.max(error, Math.abs(left[n] - .5 * Math.sin(n * 880 * Math.PI / RATE)))
  }
  expect(error).toBeLessThan(.0003)
  expect(right.every(v => Math.abs(v + .75) < 1e-6)).toBe(true)
})

it('attenuates content above the target Nyquist frequency before downsampling', async () => {
  const pcm = Float32Array.from({ length:96000 }, (_,n) => Math.sin(n * 2 * Math.PI / 3))
  const source = (await decodeWav(file(pcm.buffer, { rate:96000, type:3, bits:32 })))!
  const [result] = await readFrames(source, 500, 47000)
  expect(result.every(v => Math.abs(v) < .001)).toBe(true)
})

it('rejects bad input, reports unknown formats and notices cancellation between reads', async () => {
  const wav = file(new Int16Array([0,1,2,3]).buffer)
  expect(await decodeWav(new Blob(['not an audio file']))).toBeNull()
  expect(await decodeWav(file(new Int16Array([1]).buffer, {type: 6}))).toBeNull()
  await expect(decodeWav(wav.slice(0,-1))).rejects.toThrow()
  await expect(decodeWav(file(new Uint8Array(3).buffer))).rejects.toThrow()
  await expect(decodeWav(file(new Int16Array([1,2,3]).buffer, {channels:3}))).rejects.toThrow()
  await expect(decodeWav(file(new Float32Array([NaN]).buffer,{type:3,bits:32}))).rejects.toThrow()
  await expect(decodeWav(file(new Int16Array([1]).buffer, {rate:0}))).rejects.toThrow()
  const controller = new AbortController()
  const read = vi.spyOn(wav, 'slice').mockImplementation((...args) => {
    if (args[0] === 44) controller.abort()
    return Blob.prototype.slice.call(wav, ...args)
  })
  await expect(decodeWav(wav, controller.signal)).rejects.toMatchObject({ name: 'AbortError' })
  read.mockRestore()
})

it('rejects a source above the timeline limit before reading sample payload', async () => {
  const fileSize = 44 + (FRAME_LIMIT+1)*2
  const header = new Uint8Array(await file(new ArrayBuffer(0)).arrayBuffer())
  const view = new DataView(header.buffer)
  view.setUint32(4,fileSize-8,true)
  view.setUint32(40,fileSize-44,true)
  const wav = new Blob([header])
  Object.defineProperty(wav,'size',{ value:fileSize })
  await expect(decodeWav(wav)).rejects.toThrow(/duration/)
})
