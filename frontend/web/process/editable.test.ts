import { expect, it } from 'vitest'
import { archiveAsync, unpack } from '../archive'
import { edit, addTake, blank, validate } from '../session'
import { extras, restoreSettings } from '../settings'
import { levelFor, setLevel } from '../clipLevel'
import { retain } from '../editing'
import { emptyPattern, patternFrames } from '../instruments/pattern'
import { cabinet, checkIR } from './cabinet'
import { drySound, printRack, restoreDry } from './editable'
import { fileHash, readPreset, type Preset } from './preset'
import { rackDefaults } from './rack'

const preset: Preset = {
  version: 1, rack:{ ...rackDefaults, bass: 4, room: 12 },
  amp:{ hash:'a'.repeat(64), drive: 8, trim: -6 },
  cabinet: { hash:'b'.repeat(64), mix: 50 },
}

it('convolves partial final blocks and stereo impulses with no delay or circular wrap', () => {
  const ir = new Float32Array(419)
  ir[0] = .5
  ir[418] = -.75
  const original = Float32Array.from({ length: 1951 }, (_,i) => Math.cos(.07 * i))
  const left = original.slice(), right = original.slice()
  cabinet([left,right],[ir,ir.map(v => -v)],100)
  const expected = original.map((x,i) => .5 * x - .75 * (original[i-418] ?? 0))
  expect(left.every((x,i) => Math.abs(x - expected[i]) < 1e-6)).toBe(true)
  expect(right.every((x,i) => Math.abs(x + expected[i]) < 1e-6)).toBe(true)
  expect(ir[418]).toBe(-.75)
})

it('shares mono IR across stereo and respects dry/wet, bypass and file limits', () => {
  const sound = [new Float32Array(301), new Float32Array(301)]
  sound[0][255] = 1
  sound[1][255] = .25
  cabinet(sound,[Float32Array.of(0,1)],50)
  expect(sound[0][255]).toBeCloseTo(.5)
  expect(sound[0][256]).toBeCloseTo(.5)
  expect(sound[1][256]).toBeCloseTo(.125)
  const before = structuredClone(sound)
  cabinet(sound,[Float32Array.of(3,4)],0)
  expect(sound).toEqual(before)
  for (const invalid of [new Float32Array(0), new Float32Array(32), Float32Array.of(NaN), Float32Array.of(123), new Float32Array(24001).fill(1)])
    expect(() => checkIR([invalid])).toThrow()
})

it('saves fingerprints without asset data and rejects malformed or foreign presets', async () => {
  const bytes = Uint8Array.of(1,2,3).buffer
  expect(await fileHash(bytes)).not.toEqual(await fileHash(bytes.slice(0,2)))
  expect(readPreset(JSON.parse(JSON.stringify(preset)))).toEqual(preset)
  for (const change of [{ path: '/audio' }, { amp:{...preset.amp, hash:'../capture'} },
    { rack:{...rackDefaults, room:Infinity} }, { cabinet:{...preset.cabinet, mix:101} },
    { amp:{...preset.amp, weights:[]} }, { rack:{...rackDefaults, delay:1, time:-1} }])
    expect(() => readPreset({ ...preset,...change })).toThrow()
})

function fixture() {
  const pattern = emptyPattern()
  pattern.notes = [{ pitch:60, step:0, velocity:100, length:1 }]
  const dry = Float32Array.from({ length: patternFrames(pattern) }, (_,i) => (i % 100) / 128)
  const doc = addTake(blank(),'dry','Piano',30,1234)
  const clip = doc.tracks[0].clips[0]
  clip.pattern = pattern
  clip.offset = 543
  return { dry, clip, doc, media: new Map([['dry',[dry]]]) }
}

it('reopens the dry instrument, trims and reprints only the selected slice, then restores editable notes', async () => {
  const state = fixture()
  const first = printRack(state,state.clip,[new Float32Array(1234).fill(.3)],preset)
  const reopened = await unpack(await archiveAsync(first.doc,first.media))
  expect(reopened.media.size).toBe(2)
  const clip = reopened.doc.tracks[0].clips[0]
  expect(clip.processing?.preset).toEqual(preset)
  const clipped = retain(edit(reopened.doc,clip.id,'trim-start',clip.start+100),reopened.media)
  const slice = clipped.doc.tracks[0].clips[0]
  expect((await drySound(clipped,slice))[0]).toEqual(state.dry.slice(643,1777))
  const next = printRack(clipped,slice,[new Float32Array(1134)],preset)
  expect(next.media.size).toBe(2)
  const dry = restoreDry(next, next.doc.tracks[0].clips[0])
  validate(dry.doc,dry.media)
  expect(dry.doc.tracks[0].clips[0]).toEqual({ ...state.clip, start:130, offset:643, length:1134 })
  expect(dry.media.size).toBe(1)
  expect(state.clip.processing).toBeUndefined()
})

it('preserves shared dry sources across split and delete and fails closed on missing or malformed source links', () => {
  const state = fixture()
  const first = printRack(state,state.clip,[new Float32Array(1234)],preset)
  const split = edit(first.doc,state.clip.id,'split',130)
  const dry = restoreDry({ doc:split, media:first.media },split.tracks[0].clips[1])
  const retained = retain(edit(dry.doc,dry.doc.tracks[0].clips[0].id,'delete',0),dry.media)
  expect(retained.media.size).toBe(1)
  validate(retained.doc, retained.media)
  expect(retained.doc.tracks[0].clips[0].offset).toBe(643)
  const wrong = extras(first.doc)!
  wrong.tracks[0].processing![0]!.dry = '../other'
  expect(() => restoreSettings(state.doc,wrong)).toThrow()
  first.media.delete('dry')
  expect(() => validate(first.doc,first.media)).toThrow(/original audio/)
})

it('keeps a renamed print through ZIP, reprint and dry restore without renaming the previous snapshot', async () => {
  const state = fixture()
  const pcm = [new Float32Array(state.clip.length)]
  const printed = printRack(state, state.clip, pcm, preset)
  const original = printed.doc.tracks[0].clips[0]
  const name = 'Verse take · FX'
  const doc = setLevel(printed.doc, original, name, levelFor(original))
  const reopened = await unpack(await archiveAsync(doc, printed.media))
  const clip = reopened.doc.tracks[0].clips[0]
  expect(restoreDry(reopened, clip).doc.tracks[0].clips[0].name).toBe(name)
  const revised = printRack(reopened, clip, pcm, { version: 1, rack: rackDefaults })
  const next = revised.doc.tracks[0].clips[0]
  expect(next.name).toBe(name)
  expect(restoreDry(revised, next).doc.tracks[0].clips[0]).toEqual({ ...state.clip, name })
  expect(original.name).toBe('Piano · NAM')
  expect(restoreDry(printed, original).doc.tracks[0].clips[0]).toEqual(state.clip)
  const other = printRack(printed, original, pcm, { version: 1, rack: rackDefaults })
  expect(other.doc.tracks[0].clips[0].name).toBe('Piano · FX')
})
