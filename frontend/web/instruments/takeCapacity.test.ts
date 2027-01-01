import {expect,it} from 'vitest'
import {emptyPattern} from './pattern'
import {starters} from './starters'
import {MidiTake,TakeFull} from './take'
import type {Zone} from './mpe'

// At 120 BPM the 64th-note gesture clock advances every 31.25 ms.
// Three held notes × 341 positions leave one spare point in the pattern.
function nearLimit(zone?:Zone) {
  const starter='Velvet horizon'
  const take=new MidiTake({...emptyPattern(),starter,voice:starters[starter].voice,bars:8})
  take.zone=zone
  const send=(tick:number,...data:number[])=>take.receive(Uint8Array.from(data),tick*31.25)
  const keys=[60,62,64]
  keys.forEach((key,i)=>send(0,144+(zone?i+1:0),key,90))
  for(let tick=0;tick<341;tick++){
    keys.forEach((key,i)=>{
      const value=(tick+i)%127
      if(zone)send(tick,177+i,74,value)
      else send(tick,160,key,value)
    })
  }
  return {take,send,keys}
}

it('keeps the last poly pressure sample when a further key or channel reset exceeds capacity',()=>{
  const {take,send,keys}=nearLimit()
  send(341,160,60,25)
  send(341,160,60,97)
  expect(()=>send(341,160,62,111)).toThrow(TakeFull)
  // A reset could replace the first key before running out of room on the next.
  expect(()=>send(341,176,121,0)).toThrow(TakeFull)
  expect(take.held).toEqual(keys)
  const saved=take.finish(10750)
  expect(saved.notes.map(note=>note.mpe?.length)).toEqual([342,341,341])
  expect(saved.notes[0].mpe?.at(-1)).toMatchObject({at:341,keyPressure:true,pressure:97})
  expect(saved.controls).toBeUndefined()
})

for (const zone of ['lower','upper'] as const) {
  it('preserves the entire '+zone+' MPE take on overflow, including the member a new key would replace',()=>{
    const {take,send,keys}=nearLimit(zone)
    send(341,177,74,89)
    send(341,225,64,66)
    send(341,209,98)
    expect(()=>send(341,178,74,115)).toThrow(TakeFull)
    expect(()=>send(341,145,66,99)).toThrow(TakeFull)
    expect(()=>send(341,zone==='lower'?176:191,121,0)).toThrow(TakeFull)
    expect(take.held).toEqual(keys)
    const saved=take.finish(10750)
    expect(saved.notes.map(note=>note.mpe?.length)).toEqual([342,341,341])
    expect(saved.notes[0].mpe?.at(-1)).toEqual({at:341,bend:320,pressure:98,slide:89})
  })
}

it('reclaims gestures trimmed by a snapped release without dropping points on the other keys',()=>{
  const {take,send}=nearLimit()
  send(341,160,60,110)
  send(341,128,60,0) // Snaps to tick 340. Both 340 and 341 are outside this gate.
  send(341,160,62,119)
  send(341,160,64,120)
  expect(()=>send(342,160,62,30)).toThrow(TakeFull)
  const saved=take.finish(10750)
  expect(saved.notes.map(note=>note.mpe?.length)).toEqual([340,342,342])
  expect(saved.notes[1].mpe?.at(-1)?.pressure).toBe(119)
  expect(saved.notes[2].mpe?.at(-1)?.pressure).toBe(120)
})
