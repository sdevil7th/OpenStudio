import { describe, expect, it } from 'vitest'
import { FRAME_LIMIT, RATE } from '../session'
import { bars, gridFrame, gridLines, nextGridFrame, type Grid } from './grid'

const grid: Grid = { tempo: 127, meter: { numerator: 7, denominator: 8 }, snap: true, musical: true, division: 'beat' }

describe('editor grid', () => {
  it('uses an absolute sample clock for 7/8 boundaries and adjacent steps at a fractional tempo', () => {
    const beat = (n: number) => Math.round(n * RATE * 30 / 127)
    for (const i of [1, 7, 281, 6350]) {
      expect(gridFrame(beat(i) - 230, grid)).toBe(beat(i))
      expect(nextGridFrame(beat(i), grid, 1, false)).toBe(beat(i + 1))
      expect(nextGridFrame(beat(i), grid, -1, false)).toBe(beat(i - 1))
      expect(bars(beat(i), grid)).toBe([1 + Math.floor(i / 7), 1 + i % 7, '00'].join('.'))
    }
    expect(nextGridFrame(beat(8), grid, -1, true)).toBe(beat(7))
    expect(nextGridFrame(beat(14), grid, 1, true)).toBe(beat(21))
  })
  it('snaps triplets and clamps cursor and keyboard moves to the valid project range', () => {
    expect(gridFrame(RATE * .2, { ...grid, tempo: 120, division: '1/8T' })).toBe(8000)
    expect(gridFrame(1000, { ...grid, snap: false })).toBe(1000)
    expect(gridFrame(-RATE, grid)).toBe(0)
    expect(nextGridFrame(0, grid, -1, false)).toBe(0)
    expect(nextGridFrame(FRAME_LIMIT, grid, 1, true)).toBe(FRAME_LIMIT)
  })
  it('keeps time labels and grid geometry bounded from full project Fit to close zoom', () => {
    for (const scale of [.04, .32, 4, 80, 640]) {
      const { major, minor } = gridLines(grid, scale)
      expect(major * scale).toBeGreaterThanOrEqual(52)
      expect(minor * scale).toBeGreaterThanOrEqual(14)
      expect(Number(bars(Math.round(RATE * major), grid).split('.')[1])).toBe(1)
    }
  })
})
