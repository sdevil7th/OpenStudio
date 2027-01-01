import { expect, it, vi } from 'vitest'
import { archiveAsync, unpack } from '../archive'
import { addTake, blank, edit, framesOf, PROJECT_LIMIT, readFrames, validate } from '../session'
import { restoreSettings } from '../settings'
import { mixClicks, type ClickPlan } from './clock'
import { defaults, setMeter } from './preferences'
import { prepareClick, prepareSample } from './sounds'
import { printed, printClick, removePrint } from './print'

function plan(tempo: number, denominator: number): ClickPlan {
  return { accents: [true, false, true], volume: .5, beatsPerFourMinutes: tempo * denominator,
    regular: new Float32Array([.5]), accent: new Float32Array([1]) }
}

it('aligns 3/8 accents to absolute samples at a late seek, block split and loop wrap', () => {
  const recipe = plan(137, 8)
  const beat = (i: number) => Math.round(i * 48000 * 60 * 4 / (137 * 8))
  const from = beat(8000) - 1, to = beat(8003)
  const left = new Float32Array((to - from) * 2), right = left.slice()
  for (let i = 0; i < left.length; i += 128)
    mixClicks(recipe, from + i, Math.min(128, left.length - i), left.subarray(i), right.subarray(i), { from, to })
  const expected = left.slice().fill(0)
  for (let i = 8000; i < 8003; ++i) {
    const at = beat(i) - from
    expected[at] = expected[at + to - from] = i % 3 === 1 ? .25 : .5
  }
  expect(Buffer.from(left.buffer).equals(Buffer.from(expected.buffer))).toBe(true)
  expect(Buffer.from(right.buffer).equals(Buffer.from(left.buffer))).toBe(true)
})

it('keeps exact nearest-sample boundaries, handles all meter divisions and preserves the mix at zero volume', () => {
  for (const d of [1,2,4,8,16,32]) {
    const r = plan(191,d)
    const at = Math.round(48000 * 60 * 4 * 13 / (191 * d))
    const samples = new Float32Array([.5,.875,.5])
    mixClicks(r, at - 1, 3, samples)
    expect([...samples]).toEqual([.5, 1, .5])
    mixClicks({ ...r, volume: 0 }, at - 2, 3, samples)
    expect([...samples]).toEqual([.5, 1, .5])
  }
})

it('uses the desktop sound palette and preserves opposite phase custom hits', () => {
  for (const name of ['','builtin:woodblock','builtin:cowbell','builtin:mechanical'] as const) {
    const p = prepareClick(120,{ ...defaults, regular: name, accent: name })
    expect(p.regular.every(Number.isFinite)).toBe(true)
    expect(p.accent.some(x => x > .1)).toBe(true)
    expect(Math.abs(p.regular.at(-1)!)).toBe(0)
    expect(Buffer.from(p.regular.buffer).equals(Buffer.from(p.accent.buffer))).toBe(false)
  }
  const sample = new Float32Array(6000)
  sample[300] = .5
  const hit = prepareSample([sample, sample.map(x => -x)])
  const { accent } = prepareClick(120, { ...defaults, accent: hit })
  expect(accent.length).toBe(4800)
  expect(accent[48]).toBeCloseTo(.8,4)
  expect(accent.at(-1)).toBe(0)
  expect(sample[300]).toBe(.5)
  sample[2000] = .6
  expect(() => prepareSample([sample])).toThrow(/Multiple hits/)
  expect(() => prepareSample([sample.fill(0)])).toThrow(/silent/)
  expect(() => prepareSample([sample.fill(1)])).toThrow(/clipped/)
  expect(() => prepareSample([sample.fill(NaN)])).toThrow(/Invalid/)
})

it('rejects invalid click settings before changing any channels or tempo', () => {
  const doc = blank()
  for (const invalid of [{ numerator: 3 }, { denominator: 3 }, { volume: NaN }, { volume: -1 },
      { regular: 'file:///secret' }, { accent: { pcm: 'AAAA' } }, { accents: [false,false,false,false] },
      { print: { track: 'track', asset: 'asset', frames: -2 } }, { unused: true }]) {
    const bad = { version: 2, tracks: [], bank: [], click: true, tempo: 91, metronome: { ...defaults, ...invalid } }
    expect(() => restoreSettings(doc, bad)).toThrow()
    expect(doc.tempo).toBeUndefined()
  }
  restoreSettings(doc, { version: 1, tracks: [], click: true })
  expect(prepareClick(doc.tempo,doc.metronome).accents).toEqual([true,false,false,false])
})

it('prints one reusable track, round-trips settings with WAV audio and never replaces an edited clip', async () => {
  const source = new Float32Array(120000)
  source[600] = .75
  const metronome = { ...setMeter(defaults, 3, 8), regular: prepareSample([source]), accent: 'builtin:mechanical' as const }
  const doc = { ...addTake(blank(),'source','Recording',0,source.length), click: true, tempo: 177, metronome }
  const state = { doc, media: new Map([['source', [source]]]) }
  const signal = new AbortController().signal
  await expect(printClick(state, 8, signal)).rejects.toThrow(/space/)
  await expect(printClick(state, PROJECT_LIMIT, AbortSignal.abort())).rejects.toThrow()
  const first = await printClick(state, PROJECT_LIMIT, signal)
  validate(first.doc, first.media)
  const restored = await unpack(await archiveAsync(first.doc, first.media))
  expect(restored.doc.metronome).toEqual(first.doc.metronome)
  const t = printed(restored)!
  const pcm = restored.media.get(t.clips[0].asset)!
  expect(framesOf(pcm)).toEqual(source.length)
  const expected = new Float32Array(source.length)
  mixClicks(prepareClick(doc.tempo, doc.metronome), 0, source.length, expected)
  const [actual] = await readFrames(pcm, 0, source.length)
  expect(Buffer.from(actual.buffer).equals(Buffer.from(expected.buffer))).toBe(true)
  t.volume = .125
  const regenerated = await printClick(restored, PROJECT_LIMIT, signal)
  expect(printed(regenerated)?.volume).toBe(.125)
  expect(printed(regenerated)?.id).toBe(t.id)
  expect(regenerated.media.size).toBe(2)
  expect(removePrint(regenerated).media.size).toBe(1)
  const changed = { ...restored, doc: edit(restored.doc,t.clips[0].id,'split',512) }
  expect(printed(changed)).toBeUndefined()
  expect(() => removePrint(changed)).toThrow(/edited/)
  expect(doc.tracks.length).toBe(1)
})

it('keeps practice time in audio frames, pauses exactly and stops mid-quantum', async () => {
  const postMessage = vi.fn()
  type Node = { port: { onmessage(e: { data: unknown }): void }; process(i: never[],o: Float32Array[][]): boolean }
  let node!: Node
  vi.stubGlobal('AudioWorkletProcessor', class { port = { postMessage } })
  vi.stubGlobal('registerProcessor', (_: string, ctor: new (options: object) => Node) => {
    node = new ctor({ processorOptions: { plan: plan(135,4), frames: 135 } })
  })
  try {
    await import('./practice.worklet')
    const out = [[new Float32Array(128)]]
    expect(node.process([],out)).toBe(true)
    expect(out[0][0][0]).toBe(.5)
    node.port.onmessage({ data: { type: 'pause', value: true } })
    for (let i = 0; i < 8; ++i) expect(node.process([],out)).toBe(true)
    node.port.onmessage({ data: { type: 'pause', value: false } })
    expect(postMessage).toHaveBeenLastCalledWith({ paused: false, elapsed: 128 })
    expect(node.process([],out)).toBe(false)
    expect(postMessage).toHaveBeenLastCalledWith({ elapsed: 135, finished: true })
  } finally { vi.unstubAllGlobals() }
})
