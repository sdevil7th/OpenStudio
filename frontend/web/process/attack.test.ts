import { expect, it } from 'vitest'
import { correct } from './pitch'
import { pitchHop, recallNotes, separateAttack, type Note } from './pitchRecipe'
import { relativeTarget } from './targets'

it.each([-400,400])('isolates a percussive lead from a relative %i cent edit, fixed and moving',cents=>{
  const midi=65.357,start=64,length=48000
  const attack=61*48,stop=start+length
  for(const moving of [true,false]){
    const note:Note={start,stop,midi,target:relativeTarget(midi,cents),
      curve:Array.from({length:50},(_,i)=>i*2-50)}
    if(moving) {
      note.bend=Array.from({length:50},(_,i)=>60-i)
      note.vibrato=150
      note.drift=50
    }
    const notes=separateAttack([note],0,attack)
    expect(notes[0].bypass).toBe(true)
    expect(notes[1].phase).toBe(attack%pitchHop)
    expect(notes[1].target-midi).toBeCloseTo(cents/100,10)
    expect(notes[1].bend).toEqual(note.bend?.slice(3))
    expect(note.bypass).toBeUndefined()
    const reopened=recallNotes({version:1,frames:stop,notes,root:0,scale:'major',strength:100},0,stop)
    expect(reopened).toEqual(notes)
    const dry=Float32Array.from({length:stop},(_,i)=>i===start+70?.87:.14*Math.sin(i*.0435))
    const sound=[dry.slice(),dry.map(v=>-v)]
    correct(sound,reopened,100)
    expect(sound[0].slice(0,start+attack)).toEqual(dry.slice(0,start+attack))
    expect(sound[0].some((v,i)=>i>start+attack && Math.abs(v-dry[i])>.02)).toBe(true)
    expect(sound[0].every((v,i)=>Number.isFinite(v) && v===-sound[1][i])).toBe(true)
  }
})

it('refuses short, bypassed or overlapping edits before altering the source',()=>{
  const note={midi:64,target:68,start:0,stop:4800}
  expect(()=>separateAttack([{...note,bypass:true}],0,1920)).toThrow(/enabled/)
  expect(()=>separateAttack([note],0,4800-1919)).toThrow('40 ms')
  const source=Float32Array.from({length:4800},(_,i)=>.1*Math.sin(i*.05))
  const before=source.slice()
  expect(()=>correct([source],[note,note],100)).toThrow()
  expect(source).toEqual(before)
})
