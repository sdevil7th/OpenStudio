import { it, expect, vi } from 'vitest'
import { archiveAsync, unpack } from '../archive'
import { addTake, blank, readFrames } from '../session'
import { defaultChain, isDefault, moveInsert, readChain, setBypass, visibleInserts, type Chain } from './chain'
import { drySound, printRack, restoreDry } from './editable'
import { editRacks, rackKey, readRacks } from './library'
import { readPreset, type Preset } from './preset'
import { processRack, rackDefaults } from './rack'

const reordered: Chain = {
  order: ['output', 'eq', 'delay', 'compressor', 'cabinet', 'amp', 'room'], bypassed: ['room', 'delay'],
}
const preset: Preset = { version: 1, rack: { ...rackDefaults, output: -6 }, chain: reordered,
  cabinet: { hash: '2'.repeat(64), mix: 70 }, amp: { hash: 'a'.repeat(64), drive: -1, trim: -10 } }

it('reads the original fixed order, allows each insert once and rejects forged control data', () => {
  const old = { version: 1, rack: rackDefaults }
  expect(readPreset(old)).toEqual(old)
  expect(readPreset(JSON.parse(JSON.stringify(preset)))).toEqual(preset)
  for (const chain of [
    { ...reordered, order: [...reordered.order, 'eq'] },
    { ...reordered, order: reordered.order.slice(1) },
    { ...reordered, order: ['other', ...reordered.order.slice(1)] },
    { ...reordered, order: ['delay', ...reordered.order.slice(1)] },
    { ...reordered, bypassed: ['eq', 'eq'] },
    { ...reordered, bypassed: ['__proto__'] },
    { ...reordered, path: '/unknown' }, null, [], true,
  ]) expect(() => readPreset({ ...preset, chain })).toThrow()
})

it('reorders only visible slots without disturbing hidden capture positions or bypass state', () => {
  const visible = visibleInserts(reordered, false, false)
  expect(visible).toEqual(['output', 'eq', 'delay', 'compressor', 'room'])
  expect(moveInsert(reordered, 'output', -1, visible)).toBe(reordered)
  expect(moveInsert(reordered, 'amp', 1, visible)).toBe(reordered)
  const moved = moveInsert(reordered, 'room', -1, visible)
  expect(moved.order).toEqual(['output', 'eq', 'delay', 'room', 'cabinet', 'amp', 'compressor'])
  expect(setBypass(moved, 'room', false).bypassed).toEqual(['delay'])
  expect(moved.bypassed).toEqual(['room', 'delay'])
  expect(isDefault(defaultChain)).toBe(true)
  expect(isDefault(moved)).toBe(false)
})

it('bypasses every stage exactly and executes file stages at the selected positions', () => {
  const dry = Float32Array.from({ length: 5000 }, (_, i) => i / 6000)
  const copy = dry.slice()
  const amp = vi.fn(), cabinet = vi.fn()
  processRack([copy], { ...rackDefaults, output: 6, room: 10, delay: 15, threshold: -20, treble: 6 },
    { ...reordered, bypassed: reordered.order }, { amp, cabinet })
  expect(copy).toEqual(dry)
  expect(amp).not.toHaveBeenCalled()
  expect(cabinet).not.toHaveBeenCalled()
  const input = Float32Array.of(0.25)
  processRack([input], preset.rack, reordered, {
    amp: () => { input[0] *= 2 },
    cabinet: () => { input[0] += 0.125 },
  })
  expect(input[0]).toBeCloseTo((0.25 * 10 ** (-6 / 20) + 0.125) * 2, 6)
})

it('preserves old rack behavior and alters linked compression when trim comes first', () => {
  const render = (chain?: Chain) => {
    const x = new Float32Array(12000).fill(0.5)
    processRack([x], { ...rackDefaults, threshold: -24, output: -12 }, chain)
    return x
  }
  expect(render()).toEqual(render(defaultChain))
  expect(render(reordered).at(-1)!).toBeGreaterThan(2 * render(defaultChain).at(-1)!)
})

it('retains a reordered print and its original across compatible project archives', async () => {
  const samples = Float32Array.of(-0.25, 0, 0.25)
  const doc = addTake(blank(), 'recording', 'Guitar', 13, 3)
  const state = { doc, media: new Map([['recording', [samples]]]) }
  const printed = printRack(state, doc.tracks[0].clips[0], [Float32Array.of(-0.125, 0, 0.125)], preset)
  const loaded = await unpack(await archiveAsync(printed.doc, printed.media))
  const clip = loaded.doc.tracks[0].clips[0]
  expect(clip.processing?.preset.chain).toEqual(reordered)
  expect((await readFrames(loaded.media.get(clip.asset)!, 0, 3))[0][0]).toBe(-0.125)
  expect((await drySound(loaded, clip))[0]).toEqual(samples)
  expect(restoreDry(loaded, clip).doc.tracks[0].clips[0]).toEqual(doc.tracks[0].clips[0])
  expect(doc.tracks[0].clips[0].processing).toBeUndefined()
})

it('validates device library changes, stale writes, quota errors and corrupted entries', () => {
  const data = new Map<string, string>()
  const storage = { getItem: (key: string) => data.get(key) ?? null, setItem: (key: string, value: string) => { data.set(key, value) } }
  const empty = readRacks(storage)
  const next = editRacks(storage, empty, 'add', 'Mix', preset)
  expect(readRacks(storage).entries[0].preset).toEqual(preset)
  expect(() => editRacks(storage, empty, 'delete', 'Mix', preset)).toThrow('changed')
  expect(() => editRacks(storage, next, 'add', 'mix', preset)).toThrow('exists')
  const updated = editRacks(storage, next, 'replace', 'mix', { ...preset, chain: readChain(defaultChain) })
  expect(() => editRacks({ ...storage, setItem: () => { throw Error('quota') } }, updated, 'delete', 'mix', preset)).toThrow('quota')
  expect(editRacks(storage, updated, 'delete', 'mix', preset).entries).toEqual([])
  const invalid = JSON.stringify({ version: 1, entries: [{ name: 'x', preset: { ...preset, weights: [] } }] })
  data.set(rackKey, invalid)
  expect(() => editRacks(storage, empty, 'add', 'Mix', preset)).toThrow('unchanged')
  expect(storage.getItem(rackKey)).toBe(invalid)
})
