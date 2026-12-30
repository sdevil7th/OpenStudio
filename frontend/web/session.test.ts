import { readFileSync } from 'node:fs'
import { expect, it } from 'vitest'
import { addTake, blank, edit, end, FRAME_LIMIT, peaks, validate } from './session'
import { mixdown, Mixer, voices } from './mix'
import { joinBlocks } from './library'
import { wav } from './wav'

const wasm = new WebAssembly.Module(readFileSync(new URL('./mixer.wasm', import.meta.url)))
function fixture() {
  const length = 3003
  const mono = Float32Array.from({ length }, (_, i) => (i % 103 - 50) / 256)
  const media = new Map([['source', [mono]]])
  const doc = addTake(blank(), 'source', 'Take', 17, length)
  return { doc, media, clip: doc.tracks[0].clips[0] }
}

it('preserves source offsets through trims and splits in real-time and offline paths', () => {
  const { doc, media, clip } = fixture()
  const cut = edit(edit(doc, clip.id, 'trim-start', 65), clip.id, 'split', 450)
  const [a, b] = cut.tracks[0].clips
  expect(a.offset).toBe(48)
  expect(b.offset).toBe(433)
  expect(clip.offset).toBe(0)
  validate(cut, media)
  const [left, right] = mixdown(wasm, cut, media)
  expect(left).toEqual(right)
  expect(left.subarray(65)).toEqual(media.get('source')![0].subarray(48))
  const mixer = new Mixer(wasm, voices(cut, media))
  const out = new Float32Array(end(cut))
  for (let i = 0; i < out.length; i += 127) {
    const part = out.subarray(i, i + 127)
    mixer.render(i, part, new Float32Array(part.length))
  }
  expect(out).toEqual(left)
})

it('uses the correct channel extrema after a trim', () => {
  const { clip } = fixture()
  const sound = [Float32Array.of(-1, 0.5, 0, -0.5), Float32Array.of(1, 0.25, -0.75, 0)]
  expect(peaks(sound, { ...clip, offset: 1, length: 2 }, 1)).toEqual(Float32Array.of(-0.75, 0.5))
})

it('schedules duplicated clips after the source and rejects overlap and overrun', () => {
  const { doc, clip, media } = fixture()
  const copy = edit(doc, clip.id, 'duplicate', 0)
  expect(copy.tracks[0].clips[1].start).toBe(end(doc))
  expect(() => validate(edit(copy, clip.id, 'move', end(doc)), media)).toThrow('overlaps')
  expect(() => validate(edit(doc, clip.id, 'move', FRAME_LIMIT), media)).toThrow('30 minutes')
  expect(() => validate(copy, new Map())).toThrow('Missing')
  expect(() => edit(doc, clip.id, 'split', clip.start)).toThrow('inside')
})

it('respects mute, solo and linear gain independently on stereo sources', () => {
  const { doc, media } = fixture()
  const stereo = addTake(doc, 'track2', 'Stereo', 23, 3)
  media.set('track2', [Float32Array.of(0.5, 0.75, 1), Float32Array.of(-1, -0.25, 0)])
  stereo.tracks[1].soloed = true
  stereo.tracks[1].volume = 0.5
  const [l, r] = mixdown(wasm, stereo, media)
  expect(l[23]).toBe(0.25)
  expect(r[23]).toBe(-0.5)
  expect(r[26]).toBe(0)
  stereo.tracks[1].muted = true
  expect(voices(stereo, media)).toHaveLength(0)
})

it('seals only complete recovered samples and encodes signed PCM16 in interleaved order', () => {
  const pcm = joinBlocks([Float32Array.of(-1.1), Float32Array.of(1, 0)])
  const result = new DataView(wav([pcm, Float32Array.of(0.5, -1, 0)]))
  expect(result.byteLength).toBe(56)
  expect(result.getUint32(40, true)).toBe(12)
  expect(result.getInt16(44, true)).toBe(-32768)
  expect(result.getInt16(46, true)).toBe(16384)
  expect(result.getInt16(48, true)).toBe(32767)
  expect(result.getInt16(50, true)).toBe(-32768)
})
