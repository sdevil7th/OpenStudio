import { expect, it } from 'vitest'
import { archive, unpack } from './archive'
import { type Pattern, patternFrames } from './instruments/pattern'
import { addTake, blank, type Session, uid } from './session'
import { extras, restoreSettings } from './settings'

function dense(index: number): Pattern {
  return {
    version: 1, bars: 4, tempo: 120, voice: 'keys',
    notes: Array.from({ length: 128 }, (_, n) => ({
      step: Math.floor(n / 8) * 4, pitch: 88 + n % 8, length: 4,
      velocity: n === 0 ? 1 + index % 127 : n === 1 ? 1 + Math.floor(index / 127) : 127,
    })),
  }
}

function session(identical: boolean) {
  let doc = blank()
  for (let i = 0; i < 16; ++i) {
    doc = addTake(doc, 'shared', 'Keys', 0, 128)
    const t = doc.tracks[i]
    t.automation = Array.from({ length: 128 }, (_, n) => ({ frame: n * 100, gain: Math.PI / 10 }))
    t.clips = Array.from({ length: 32 }, (_, j) => ({
      ...t.clips[0], id: uid(), start: j * 128, offset: j * 128,
      pattern: dense(identical ? 0 : 32 * i + j),
    }))
  }
  return doc
}

it.each([true, false])('saves 512 clips with 128 notes each inside the settings budget (identical=%s)', async identical => {
  const doc = session(identical)
  const media = new Map([['shared', [new Float32Array(patternFrames(dense(0)))]]])
  const settings = extras(doc)!
  expect(settings.bank).toHaveLength(identical ? 1 : 512)
  expect(new TextEncoder().encode(JSON.stringify(settings)).length).toBeLessThan(1024 * 1024)
  const saved = archive(doc, media)
  const restored = await unpack(saved)
  expect(JSON.stringify(extras(restored.doc))).toEqual(JSON.stringify(settings))
  expect(restored.doc.tracks[15].clips[31].pattern).toEqual(dense(identical ? 0 : 511))
  const [a, b] = restored.doc.tracks[0].clips
  expect(a.pattern!.notes[0]).not.toBe(b.pattern!.notes[0])
})

function pair(): Session {
  const doc = addTake(blank(), 'source', 'Keys', 0, 1)
  const clips = doc.tracks[0].clips
  clips.push({ ...clips[0], id: uid(), start: 1 })
  return doc
}

it('reads legacy settings by clip ID and rejects duplicate clip assignments atomically', () => {
  const doc = pair()
  const track = doc.tracks[0]
  const legacy = { version: 1, click: true, tracks: [{ id: track.id, patterns: [
    { id: track.clips[1].id, pattern: dense(0) },
  ] }] }
  const invalid = structuredClone(legacy)
  invalid.tracks[0].patterns.push(legacy.tracks[0].patterns[0])
  expect(() => restoreSettings(doc, invalid)).toThrow()
  expect(doc.click).toBeUndefined()
  expect(track.clips[1].pattern).toBeUndefined()
  restoreSettings(doc, legacy)
  expect(doc.tracks[0].clips[0].pattern).toBeUndefined()
  expect(doc.tracks[0].clips[1].pattern).toEqual(dense(0))
})

it('keeps boundary values and plain audio when applying settings directly', () => {
  const doc = pair()
  const source = structuredClone(doc)
  source.tracks[0].clips[0].pattern = { ...dense(0), notes: [
    { pitch: 24, step: 0, length: 16, velocity: 1 },
    { pitch: 95, step: 63, length: 1, velocity: 127 },
  ] }
  source.click = false
  source.master = 0
  source.tracks[0].pan = 0
  restoreSettings(doc, extras(source))
  expect(doc).toEqual(source)
})

it('rejects duplicate tracks, duplicate or unused recipes, malformed notes and invalid indices', () => {
  const doc = addTake(pair(), 'other', 'Other', 0, 1)
  const track = { id: doc.tracks[0].id, patterns: [null, 0] }
  const packed = extras(session(true))!.bank[0]
  const valid = { version: 2, tracks: [track], bank: [packed] }
  for (const bad of [
    { tracks: [track, track] }, { bank: [packed, packed] }, { tracks: [] },
    { bank: [{ ...packed, notes: [0x1000000] }] }, { bank: [{ ...packed, notes: [0] }] },
    ...[[0], [0, 0, 0], [0, 1], [0, -1], [0, '0'], [0, 0.2]].map(patterns => ({ tracks: [{ ...track, patterns }] })),
  ]) expect(() => restoreSettings(doc, { ...valid, ...bad })).toThrow()
  restoreSettings(doc, valid)
  expect(doc.tracks[0].clips[0].pattern).toBeUndefined()
  expect(doc.tracks[0].clips[1].pattern).toEqual(dense(0))
})

function groups() {
  return Array.from({length:4},(_,i) => ({ name:'Group '+(i+1), gain:i/3, pan:Math.min(i-1, 1), muted:i === 2 }))
}

it('round trips 32 routed tracks with distinct dense recipes, fractional origins and automation', async () => {
  const doc = session(false)
  doc.buses = groups()
  doc.tracks = doc.tracks.flatMap((t,i) => [0,1].map(j => ({
    ...t, bus:(2*i+j)%4, id:uid(), clips:t.clips.slice(j*16,j*16+16),
  })))
  for (const t of doc.tracks) for (const c of t.clips) c.pattern!.origin = 65535
  const media = new Map([['shared', [new Float32Array(patternFrames(dense(0)))]]])
  const settings = extras(doc)!
  expect(new TextEncoder().encode(JSON.stringify(settings)).length).toBeLessThan(1024*1024)
  const restored = await unpack(archive(doc,media))
  expect(extras(restored.doc)).toEqual(settings)
})

it('rejects missing groups, invalid destinations and malformed or unknown bus settings atomically', () => {
  const doc = pair()
  const track = { id:doc.tracks[0].id, patterns:[null,null], bus:0 }
  const buses = groups()
  const input = { version:2, bank:[], tracks:[track], buses }
  for (const invalid of [
    { buses:undefined }, { buses:buses.slice(1) }, { buses:[...buses, buses[0]] },
    ...[4,-1,0.5,'0'].map(bus => ({ tracks:[{...track,bus}] })),
    ...[{name:'  '},{name:'Bad\n'},{name:'x'.repeat(81)},{pan:-1.1},{gain:1.1},
      {gain:NaN},{muted:1},{extra:0}].map(change=>({ buses:[...buses.slice(0,3),{...buses[3],...change}] })),
  ]) expect(() => restoreSettings(doc,{...input,...invalid})).toThrow()
  expect(doc.buses).toBeUndefined()
  expect(doc.tracks[0].bus).toBeUndefined()
  restoreSettings(doc,input)
  expect(doc.buses).toEqual(buses)
  expect(doc.tracks[0].bus).toBe(0)
})
