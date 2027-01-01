import { expect, it } from 'vitest'
import { isNoteInScale, SCALE_DEFINITIONS } from '../../src/utils/pianoRollPitch'
import { RATE } from '../session'
import { analyze, correct } from './pitch'
import { correctPhrase, phraseBounds, relativeTarget, scaleTarget, snapTargets } from './targets'

it('matches desktop scale masks for all available scales, keys and octave crossings', () => {
  for (let key = 0; key < 12; ++key) {
    for (const scale of Object.keys(SCALE_DEFINITIONS)) {
      for (let midi = 30; midi <= 86; ++midi) {
        const target = scaleTarget(midi, key, scale)
        if (Math.abs(target - midi) > 2 || !isNoteInScale(target, key, scale))
          throw Error('Invalid target for ' + [key, scale, midi, target].join(' '))
      }
    }
  }
  expect(scaleTarget(61.1, 0, 'major')).toBe(60)
  expect(scaleTarget(59.94, 0, 'chromatic')).toBe(60)
  expect(scaleTarget(59.1, 0, 'pentatonic_major')).toBe(60)
})

it('snaps from detected pitches without accumulating changes and leaves other targets intact', () => {
  const notes = [
    { midi: 61.1, target: 64, start: 0, stop: 1200 },
    { midi: 63.7, target: 66, start: 1200, stop: 2400 },
  ]
  const selected = snapTargets(notes, 0, 'major', 0)
  expect(selected[0].target).toBe(60)
  expect(selected[1]).toBe(notes[1])
  expect(snapTargets(selected, 0, 'major')).toEqual(snapTargets(notes, 0, 'major'))
  expect(notes[0].target).toBe(64)
})

it('requests exact relative shifts from detection, preserves frame bounds and rejects invalid targets', () => {
  const input = Float32Array.from({ length: RATE / 2 }, (_, i) => 0.2 * Math.sin(i * 2 * Math.PI * 436 / RATE))
  const note = analyze([input])[0]
  for (const offset of [-600, -400, -1, 0, 1, 400, 600]) {
    const target = relativeTarget(note.midi, offset)
    expect(target - note.midi).toBeCloseTo(offset / 100, 10)
    const plane = input.slice()
    correct([plane], [{ ...note, target }], 100)
    expect(plane.every(Number.isFinite)).toBe(true)
    expect(plane.length).toBe(input.length)
    expect(plane[0]).toBe(input[0])
    expect(plane.at(-1)).toBe(input.at(-1))
    if (!offset) expect(plane).toEqual(input)
  }
  for (const offset of [601, -601, 4.5, NaN, Infinity])
    expect(() => relativeTarget(note.midi, offset)).toThrow()
  expect(() => correct([input], [{ ...note, target: note.midi + 7 }], 20)).toThrow()
  expect(() => scaleTarget(33, 12, 'major')).toThrow()
  expect(() => scaleTarget(33, 0, '__proto__')).toThrow()
})

it('selects whole notes in either direction while respecting silence and exact edges',()=>{
  const notes=[0,8,15].map(start=>({start,stop:start+5,midi:60,target:60}))
  expect(phraseBounds(notes,0,15)).toEqual({first:0,last:2})
  expect(phraseBounds(notes,15,0)).toEqual({first:0,last:2})
  expect(phraseBounds(notes,5,7)).toBeUndefined()
  expect(phraseBounds(notes,8,8)).toEqual({first:1,last:1})
  expect(phraseBounds(notes,8,13)).toEqual({first:1,last:1})
  expect(phraseBounds(notes,20,30)).toBeUndefined()
  expect(phraseBounds(notes,2,NaN)).toBeUndefined()
})

it('uses independent center and drift strengths, preserving attacks, unrelated notes and hand-drawn motion',()=>{
  const notes=[60.2,61.1,63.63,65.2].map((midi,i)=>({
    midi,target:midi+4,start:i*2880,stop:i*2880+2880,curve:[-15,20,-10],bend:[-10,0,10],
    bypass:i===0,drift:20,vibrato:65,blend:22,
  }))
  expect(snapTargets(notes,0,'major')[0]).toBe(notes[0])
  const next=correctPhrase(notes,0,2,0,'major',50,70)
  expect(next[0]).toBe(notes[0])
  expect(next[3]).toBe(notes[3])
  expect(next[1].target).toBeCloseTo(60.55,10)
  expect(next[2].target).toBeCloseTo(63.815,10)
  expect(next[2]).toMatchObject({drift:70,vibrato:65,blend:22,bend:notes[2].bend,curve:notes[2].curve})
  expect(next[1].curve).toBe(notes[1].curve)
  expect(correctPhrase(next,0,2,0,'major',50,70)).toBe(next)
  expect(correctPhrase(next,1,1,0,'major',0)[1]).toMatchObject({drift:70,target:notes[1].midi})
  expect(correctPhrase(notes,0,0,0,'major',40,10)).toBe(notes)
  expect(()=>correctPhrase(notes,0,4,0,'major',40)).toThrow()
  expect(()=>correctPhrase(notes,0,2,0,'major',101)).toThrow()
  expect(()=>correctPhrase(notes,0,2,0,'major',40,NaN)).toThrow()
})
