import {expect,it} from 'vitest'
import {emptyPattern,PatternWorkLimit,validatePattern,type Pattern} from './pattern'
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

function longPad(count:number) {
  const starter='Distant tide'
  const pattern:Pattern={...emptyPattern(),bars:8,tempo:80,starter,voice:starters[starter].voice,
    notes:[{step:0,pitch:72,length:4,velocity:110}],controls:[{lane:'timbre',step:0,value:64}]}
  const original=structuredClone(pattern)
  const take=new MidiTake(pattern)
  // At 80 BPM each step takes 187.5 ms. One held step plus this preset's
  // release costs 306,601 samples. 109 notes fit, 110 exceed the cap.
  for (let step=0;step<count;step++) {
    const start=step*187.5
    take.receive(Uint8Array.of(144,60,100),start)
    take.receive(Uint8Array.of(160,60,37),start+45)
    take.receive(Uint8Array.of(128,60,0),start+150)
  }
  take.receive(Uint8Array.of(176,74,21),120*187.5)
  const result=take.finish(121*187.5)
  expect(pattern).toEqual(original)
  return {take,result}
}

it('offers the longest renderable prefix with note expression and late controls, leaving the previous pattern intact',()=>{
  const {take,result}=longPad(116)
  expect(take.count).toBe(116)
  expect(take.retainedAfterLimit).toBe(109)
  expect(result.notes).toHaveLength(109)
  expect(result.notes.at(-1)).toMatchObject({step:108,length:1,mpe:[{keyPressure:true,pressure:37}]})
  expect(result.controls).toEqual([{lane:'timbre',step:120,value:21}])
  expect(validatePattern(result)).toEqual(result)
  const extra={...result.notes[0],step:109}
  expect(()=>validatePattern({...result,notes:[...result.notes,extra]})).toThrow(PatternWorkLimit)
})

it('does not offer a shortened take at the last valid note or conceal other validation failures',()=>{
  const {take,result}=longPad(109)
  expect(take.retainedAfterLimit).toBeUndefined()
  expect(result.notes).toHaveLength(109)
  const invalid=new MidiTake({...emptyPattern(),tempo:0})
  invalid.receive(Uint8Array.of(144,60,99),0)
  expect(()=>invalid.finish(100)).toThrow(/Unsupported instrument pattern/)
  expect(invalid.retainedAfterLimit).toBeUndefined()
})

it('counts individual drum strokes and never returns half of a roll',()=>{
  const take=new MidiTake({...emptyPattern(),tempo:80,bars:8,voice:'drums',starter:'Acoustic kit'})
  for(let step=0;step<25;step++)
    for(let hit=0;hit<8;hit++)take.receive(Uint8Array.of(144,49,88+hit),step*187.5+hit*10)
  const saved=take.finish(5000)
  expect(take.count).toBe(200)
  expect(take.retainedAfterLimit).toBe(176)
  expect(saved.notes).toHaveLength(22)
  expect(saved.notes.every(n=>n.roll?.length===7)).toBe(true)
  expect(validatePattern(saved)).toEqual(saved)
})

it('rejects a partial CC121 before touching pressure, pedals or the last controller lanes',()=>{
  const starter='Velvet horizon'
  const take=new MidiTake({...emptyPattern(),starter,voice:starters[starter].voice,bars:8})
  take.receive(Uint8Array.of(144,60,100),0)
  take.receive(Uint8Array.of(160,60,91),0)
  take.receive(Uint8Array.of(144,64,88),0)
  take.receive(Uint8Array.of(176,64,127),0)
  for(let i=0;i<127;i++){
    if(i===1)take.receive(Uint8Array.of(128,64,0),125)
    take.receive(Uint8Array.of(176,74,i),125*i)
    take.receive(Uint8Array.of(176,1,127-i),125*i)
  }
  // Two remaining slots cannot hold the four lanes of a full reset.
  expect(()=>take.receive(Uint8Array.of(176,121,0),15875)).toThrow(TakeFull)
  expect(take.held).toEqual([60,64])
  const saved=take.finish(16000)
  expect(saved.notes[0].mpe).toEqual([{at:0,bend:0,pressure:91,slide:64,keyPressure:true}])
  expect(saved.notes[1].length).toBe(128)
  expect(saved.controls).toHaveLength(254)
  expect(saved.controls?.at(-1)?.step).toBe(126)
})

it('admits a whole reset at capacity when both lanes are already present on that step',()=>{
  const take=new MidiTake({...emptyPattern(),bars:8})
  take.receive(Uint8Array.of(144,60,100),0)
  for(let i=0;i<128;i++){
    take.receive(Uint8Array.of(224,0,96),125*i)
    take.receive(Uint8Array.of(176,11,80),125*i)
  }
  take.receive(Uint8Array.of(176,121,0),15900)
  const saved=take.finish(16000)
  expect(saved.controls).toHaveLength(256)
  expect(saved.controls?.slice(-2)).toEqual([{lane:'bend',step:127,value:0},{lane:'expression',step:127,value:127}])
})
