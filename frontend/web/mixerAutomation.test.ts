import { readFileSync } from 'node:fs'
import { expect, it } from 'vitest'
import { archive, unpack } from './archive'
import { mixdown, valueAt } from './mix'
import { movePoint, POINT_LIMIT, trimLane } from './mixerAutomation'
import { addTake, blank, FRAME_LIMIT, validate } from './session'

const points = [{frame: 3, gain: .25}, {frame: 13, gain: .75}]

it('previews a bounded trim without modifying the source or changing unrelated samples', () => {
  for (const range of [{ from: 0, to: 3 }, { from: 6, to: 12 }, { from: 13, to: 14 }, { from: 12, to: 22 }]) {
    const result = trimLane(points, 'automation', 15, range)
    expect(result.overflow).toBe(false)
    for (let frame = 0; frame < 30; ++frame) {
      const delta = frame >= range.from && frame < range.to ? .15 : 0
      expect(valueAt(result.points, frame)).toBeCloseTo(valueAt(points, frame) + delta, 12)
    }
  }
  expect(points).toEqual([{frame: 3, gain: .25}, {frame: 13, gain: .75}])
})

it('protects lane capacity, frame bounds, no-ops and the separate gain and balance ranges', () => {
  const full = Array.from({length: POINT_LIMIT}, (_, i) => ({ frame: i * 10, gain: .5 }))
  const result = trimLane(full, 'automation', 10, {from: 1, to: 4})
  expect(result.overflow).toBe(true)
  expect(result.points).toBe(full)
  expect(trimLane(full, 'panLine', 10).points).toHaveLength(POINT_LIMIT)
  expect(trimLane(points, 'automation', -100)).toMatchObject({limited:true, points:[{gain:0}, {gain:0}]})
  expect(trimLane(points, 'panLine', -100)).toMatchObject({limited:false, points:[{gain:-.75}, {gain:-.25}]})
  expect(trimLane(points, 'panLine', -200).points.map(p => p.gain)).toEqual([-1,-1])
  expect(trimLane(points, 'automation', 100).points.map(p => p.gain)).toEqual([1,1])
  expect(trimLane(points, 'automation', 0).points).toBe(points)
  for (const range of [{from: -1, to: 1}, {from: 1, to: 0}, {from: 0, to: FRAME_LIMIT+1}])
    expect(trimLane(points, 'automation', 2, range).points).toBe(points)
})

it('moves and sorts a point but never overwrites a neighbor or an invalid frame', () => {
  for (const to of [-1, 3, 13, NaN, 5.5, FRAME_LIMIT+1]) expect(movePoint(points, 3, to)).toBe(points)
  expect(movePoint(points, 4, 5)).toBe(points)
  expect(movePoint(points, 3, 18)).toEqual([{frame: 13, gain: .75}, {frame: 18, gain: .25}])
  expect(points[0]).toEqual({frame:3,gain:.25})
})

it('preserves trimmed automation through project exchange and the WASM renderer', async () => {
  const wasm = new WebAssembly.Module(readFileSync(new URL('./mixer.wasm', import.meta.url)))
  const doc = addTake(blank(), 'a', 'Input', 0, 32)
  const media = new Map([['a', [new Float32Array(32).fill(.5)]]])
  const before = [{frame:0, gain:1}]
  doc.tracks[0].automation = trimLane(before,'automation',-50,{from:7, to:13}).points
  doc.tracks[0].panLine = trimLane(before,'panLine',-100).points
  validate(doc, media)
  const expected = new Float32Array(32).fill(.5).fill(.25,7,13)
  expect(mixdown(wasm,doc,media)).toEqual([expected,expected])
  const opened = await unpack(archive(doc,media))
  expect(mixdown(wasm,opened.doc,opened.media)).toEqual([expected,expected])
})
