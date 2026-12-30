import { readFileSync } from 'node:fs'
import { expect, it } from 'vitest'
import { addTake, blank, edit, validate } from './session'
import { mixdown, Mixer, voices } from './mix'
import { placeTake } from './library'
import { archive, unpack } from './archive'
import { emptyPattern, patternFrames } from './instruments/pattern'
import { comp, materialize } from './editing'

const wasm = new WebAssembly.Module(readFileSync(new URL('./mixer.wasm', import.meta.url)))

it('saves editable notes, automation, metronome and master and plays the same gain ramp after seeking', async () => {
  const pattern = emptyPattern()
  pattern.notes.push({ pitch: 60, length: 1, step: 0, velocity: 70 })
  const audio = [new Float32Array(patternFrames(pattern)).fill(.5)]
  const { doc, media } = materialize({ doc: blank(), media: new Map() }, 1, 'Keys', audio, pattern)
  Object.assign(doc, { click: true, master: .5, tempo: 101 })
  const t = doc.tracks[0]
  t.pan = .25
  t.automation = [{ frame: 1, gain: 0 }, { frame: 2001, gain: 1 }]
  const reopened = await unpack(archive(doc, media))
  expect(reopened.doc).toEqual(doc)
  const [l,r] = mixdown(wasm, reopened.doc, reopened.media)
  expect(l[1001]).toBe(.09375)
  expect(r[1001]).toBe(.125)
  expect(r[2100]).toBe(.25)
  const a = new Float32Array(128), b = new Float32Array(128)
  new Mixer(wasm, voices(doc, media)).render(999, a, b)
  expect(a).toEqual(l.slice(999, 1127))
  expect(b).toEqual(r.slice(999, 1127))
  t.automation.reverse()
  expect(() => validate(doc, media)).toThrow('automation')
})

it('compensates a take without discarding the source or losing a short interrupted take', () => {
  const draft = { asset: 'raw', name: 'Mic', start: 100, correction: 300 }
  expect(placeTake(blank(), draft, 800).tracks[0].clips[0]).toMatchObject({ start: 0, offset: 200, length: 600 })
  expect(placeTake(blank(), draft, 12).tracks[0].clips[0]).toMatchObject({ start: 100, offset: 0, length: 12 })
})

it('comps a slice without changing either source or replacing other slices during processing', async () => {
  const media = new Map([['a', [new Float32Array(10).fill(.2)]], ['b', [new Float32Array(3).fill(.4)]]])
  const doc = addTake(addTake(blank(), 'a', 'base', 0, 10), 'b', 'take', 3, 3)
  const composite = comp(doc, doc.tracks[1].clips[0], doc.tracks[0])
  expect(composite.tracks.map(t => t.muted)).toEqual([true,true,false])
  expect(doc.tracks[0].muted).toBe(false)
  expect(composite.tracks[2].clips.map(c => c.offset)).toEqual([0,0,6])
  const first = composite.tracks[2].clips[0]
  const printed = materialize({ doc: composite, media }, 0, 'Wet', [new Float32Array(3).fill(.6)], undefined, first.id)
  const restored = await unpack(archive(printed.doc, printed.media))
  expect(mixdown(wasm, restored.doc, restored.media)[0]).toEqual(Float32Array.from([.6,.6,.6,.4,.4,.4,.2,.2,.2,.2]))
  const removed = edit(composite, first.id, 'delete', 0)
  expect(removed.tracks[0].clips[0].length).toBe(10)
})
