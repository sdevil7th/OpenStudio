import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'
import { atStep, emptyPattern, pads, patternFrames, sampleRate, validatePattern, type Pattern } from './pattern'
import { VoiceBank } from './render'

const note = { pitch: 60, velocity: 96, step: 3, length: 2 }
const fixture: Pattern = { ...emptyPattern(), tempo: 137, notes: [note] }
const module = new WebAssembly.Module(readFileSync(new URL('./voices.wasm', import.meta.url)))
const bank = new VoiceBank(module)

describe('portable instrument pattern', () => {
  it('rounds absolute step times, including a fractional final bar', () => {
    const pattern = validatePattern(JSON.parse(JSON.stringify(fixture)))
    expect(pattern).toEqual(fixture)
    expect(patternFrames(pattern)).toBe(Math.round(240 * sampleRate / pattern.tempo))
    expect(atStep(pattern.tempo, 16)).not.toBe(atStep(pattern.tempo, 1) * 16)
    const pcm = bank.renderPattern(pattern)
    expect(pcm.length).toBe(patternFrames(pattern))
    expect(pcm.slice(0, atStep(137, 3)).some(Boolean)).toBe(false)
    expect(pcm.slice(atStep(137, 5)).some(Boolean)).toBe(false)
    expect(pcm.some(Boolean)).toBe(true)
    expect(pattern.notes).toEqual([note])
  })

  it('rejects invalid, oversized and overlapping input before rendering', () => {
    for (const update of [
      { version: 2 }, { voice: 'url' }, { bars: 3 }, { tempo: 0 }, { tempo: Infinity }, { tempo: 300.1 }, { tempo: 199.99 },
      { voice: 'drums' }, { other: 'field' }, { notes: [note, { ...note, step: 4 }] }, { notes: Array(129).fill(note) },
    ]) expect(() => validatePattern({ ...fixture, ...update })).toThrow()
    for (const update of [
      { pitch: 23 }, { pitch: 96 }, { pitch: 54.5 }, { velocity: 128 }, { velocity: 0 },
      { step: 15 }, { step: -1 }, { length: NaN }, { length: 0 }, { length: 17 },
    ]) expect(() => validatePattern({ ...fixture, notes: [{ ...note, ...update }] })).toThrow()
    expect(() => bank.renderPattern(emptyPattern())).toThrow(/note/)
  })

  it('respects the slowest tempo and volume bounds even for simultaneous notes', () => {
    const pattern: Pattern = { ...fixture, bars: 4, tempo: 50,
      notes: Array.from({ length: 12 }, (_, i) => ({ ...note, pitch: 50 + i, velocity: 127, step: 0, length: 16 })) }
    const pcm = bank.renderPattern(pattern)
    expect(pcm.length).toBe(921600)
    expect(pcm.every(n => Number.isFinite(n) && Math.abs(n) < 0.941)).toBe(true)
    expect(pcm[pcm.length - 1]).toBe(0)
  })
})

describe('offline stock voices', () => {
  it('has no host imports and exercises every pad without state leaking between hits', () => {
    expect(WebAssembly.Module.imports(module)).toEqual([])
    for (const pitch of pads) {
      const pcm = bank.audition('drums', pitch, 110)
      expect(pcm.every(Number.isFinite)).toBe(true)
      expect(pcm.some(n => Math.abs(n) > 0.01)).toBe(true)
      expect(Buffer.from(pcm.buffer).equals(Buffer.from(bank.audition('drums', pitch, 110).buffer))).toBe(true)
      expect(Math.abs(pcm[pcm.length - 1])).toBe(0)
    }
  })
  it('plays distinct pitched timbres and respects velocity', () => {
    const responses = new Set<number>()
    for (const voice of ['keys', 'pluck', 'bass','bell','lead','organ','pad'] as const) {
      const magnitude = (velocity: number) => bank.audition(voice, 60, velocity)
        .reduce((peak, n) => Math.max(peak, Math.abs(n)), 0)
      const loud = magnitude(120)
      expect(loud).toBeGreaterThan(magnitude(50))
      responses.add(loud)
    }
    expect(responses.size).toBe(7)
  })
})
