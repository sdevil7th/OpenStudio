import {expect,it} from 'vitest'
import {neutral,type Zone} from './mpe'
import {emptyPattern} from './pattern'
import {performed} from './drumTiming'
import {trimGesture} from './mpe'
import {readMidi,writeMidi} from './midi'
import {MidiTake,TakeFull} from './take'
import {starters} from './starters'

function record(zone:Zone,grand=false) {
  const take=new MidiTake({...emptyPattern(),...(grand&&{starter:'Concert grand'})})
  take.zone=zone
  const manager=zone==='lower'?0:15
  const send=(step:number,...bytes:number[])=>take.receive(Uint8Array.from(bytes),step*125)
  return {take,manager,send}
}

for (const zone of ['lower','upper'] as const) {
  it(zone+' holds both sources independently and releases them together on zone reset',()=>{
    const {take,manager,send}=record(zone,true)
    send(0,145,48,100)
    send(0,146,52,100)
    send(0,177,64,100)
    send(0,176|manager,64,72)
    send(1,129,48,0)
    send(1,130,52,0)
    send(2,178,121,0)
    expect(take.held).toEqual([48,52])
    send(3,176|manager,64,40)
    expect(take.held).toEqual([48])
    send(4,145,60,100)
    send(5,129,60,0)
    send(6,176|manager,121,0)
    expect(take.held).toEqual([])
    send(7,145,63,100)
    send(8,129,63,0)
    const result=take.finish(9*125)
    expect(result.notes.map(n=>n.length)).toEqual([6,3,2,1])
    expect(result.controls?.filter(p=>p.lane==='damper').map(p=>p.value)).toEqual([72,40,0])
  })
  it(zone+' overlapping sostenuto edges never recapture a later finger on a reused channel',()=>{
    const {take,manager,send}=record(zone,true)
    send(0,145,48,100)
    send(1,177,66,127)
    send(2,129,48,0)
    send(2,145,55,100)
    send(3,176|manager,66,64)
    send(3,177,121,0)
    send(4,129,55,0)
    expect(take.held).toEqual([48])
    send(5,177,64,90)
    send(6,176|manager,66,0)
    expect(take.held).toEqual([48])
    send(7,177,121,0)
    expect(take.held).toEqual([])
    expect(take.finish(8*125).notes.map(n=>n.length)).toEqual([7,2])
  })
  it(zone+' member panic stops its own notes once, then inherits the manager pedal again',()=>{
    const {take,manager,send}=record(zone,true)
    send(0,176|manager,64,110)
    send(0,145,52,100)
    send(0,146,59,100)
    send(1,129,52,0)
    send(1,130,59,0)
    send(2,177,123,0)
    expect(take.held).toEqual([59])
    send(3,145,55,100)
    send(4,129,55,0)
    expect(take.held).toEqual([59,55])
    send(6,176|manager,64,0)
    const result=take.finish(7*125)
    expect(result.notes.map(n=>n.length)).toEqual([2,6,3])
    expect(result.controls?.some(p=>p.lane==='damper'&&p.value>=64)).toBe(false)
  })
  it(zone+' keeps loose pedal lengths when a member changes pitch and recording stops mid-hold',()=>{
    const {take,manager,send}=record(zone,true)
    take.quantize=false
    send(0,145,48,100)
    send(1,176|manager,64,127)
    send(1.5,145,57,90) // an implicit note-off under sustain
    send(2,209,91)
    expect(take.held).toEqual([48,57])
    const result=take.finish(4.25*125)
    expect(performed(result).map(n=>n.step+n.length)).toEqual([4.25,4.25])
    expect(result.notes[0].mpe).toEqual([{at:0,...neutral}])
    expect(result.notes[1].mpe?.at(-1)?.pressure).toBe(91)
    expect(result.controls?.some(p=>p.lane==='damper'&&p.value>=64)).toBe(false)
  })
  it(zone+' softens individual strikes only once while preserving manager controls',()=>{
    const {take,manager,send}=record(zone,true)
    send(0,177,67,64)
    send(0,145,52,100)
    send(0,146,56,100)
    send(1,176|manager,67,127)
    send(2,145,54,100)
    send(3,177,121,0)
    send(3,176|manager,67,0)
    send(4,145,59,100)
    const result=take.finish(5*125)
    expect(result.notes.map(n=>n.velocity)).toEqual([68,100,100,100])
    expect(result.controls?.map(p=>p.value)).toEqual([127,0])
  })
  it(zone+' manager pedal sustains two members while one channel is reused with a fresh gesture',()=>{
    const {take,send,manager}=record(zone)
    send(0,176|manager,64,127)
    send(0,145,60,90)
    send(0,146,64,90)
    send(1,225,0,80)
    send(1,209,96)
    send(1,177,74,83)
    send(2,129,60,0)
    send(2,146,64,0)
    expect(take.held).toEqual([60,64])
    send(3,209,45) // pre-note pressure after key-up targets the new strike
    send(3,145,67,84)
    send(4,176|manager,64,0)
    expect(take.held).toEqual([67])
    send(5,129,67,0)
    send(6,145,69,88)
    const result=take.finish(8*125)
    expect(result.notes.map(n=>[n.pitch,n.step,n.length])).toEqual([
      [60,0,4],[64,0,4],[67,3,2],[69,6,2],
    ])
    expect(result.notes[0].mpe?.at(-1)).toEqual({at:4,bend:2048,pressure:96,slide:83})
    expect(result.notes[2].mpe).toEqual([{at:0,...neutral,pressure:45}])
    expect(result.notes[3].mpe).toEqual([{at:0,...neutral}])
  })
  for (const cc of [120,123]) it(zone+' manager CC'+cc+' ends all members, including sustained keys and pending gestures',()=>{
    const {take,send,manager}=record(zone)
    send(0,145,60,90)
    send(0,146,64,90)
    send(0,176|manager,64,127)
    send(1,129,60,0)
    send(1,225,127,127)
    send(2,176|manager,cc,0)
    expect(take.held).toEqual([])
    send(3,145,67,90)
    send(4,129,67,0)
    expect(take.held).toEqual([])
    const result=take.finish(6*125)
    expect(result.notes.map(n=>n.length)).toEqual([2,2,1])
    expect(result.notes[2].mpe).toEqual([{at:0,...neutral}])
  })
  it(zone+' manager reset clears pedal, active gestures and master lanes while preserving held keys',()=>{
    const {take,send,manager}=record(zone)
    send(0,145,60,90)
    send(0,146,64,90)
    send(0,224|manager,127,127)
    send(0,176|manager,11,47)
    send(0,176|manager,64,127)
    send(1,129,60,0)
    send(1,226,0,80)
    send(1,210,70)
    send(1,178,74,10)
    send(2,176|manager,121,0)
    expect(take.held).toEqual([64])
    const result=take.finish(4*125)
    expect(result.notes.map(n=>n.length)).toEqual([2,4])
    expect(result.notes[1].mpe?.at(-1)).toEqual({at:8,...neutral})
    expect(result.controls?.slice(-2)).toEqual([
      {lane:'bend',value:0,step:2},{lane:'expression',value:127,step:2},
    ])
  })
}

it('a member reset leaves other members and the master wheel intact',()=>{
  const {take,send}=record('lower')
  send(0,145,60,90)
  send(0,146,64,90)
  send(0,224,127,127)
  send(1,209,84)
  send(1,210,96)
  send(2,177,121,0)
  const result=take.finish(4*125)
  expect(result.controls).toEqual([{lane:'bend',value:8191,step:0}])
  expect(result.notes[0].mpe?.at(-1)).toEqual({at:8,...neutral})
  expect(result.notes[1].mpe?.at(-1)).toEqual({at:4,...neutral,pressure:96})
})

it('sostenuto keeps the original chord while later keys damp, including overlapping pedal changes',()=>{
  const take=new MidiTake({...emptyPattern(),starter:'Concert grand'})
  const send=(step:number,...bytes:number[])=>take.receive(Uint8Array.from(bytes),step*125)
  send(0,144,48,100)
  send(1,176,66,127)
  send(2,144,60,80)
  send(2,176,66,92)
  send(3,128,48,0)
  send(3,128,60,0)
  expect(take.held).toEqual([48])
  send(4,176,64,127)
  send(5,176,66,0)
  expect(take.held).toEqual([48])
  send(6,176,64,0)
  expect(take.held).toEqual([])
  expect(take.finish(8*125).notes.map(n=>[n.pitch,n.length])).toEqual([[48,6],[60,1]])
})

it('applies the on-screen grand pedals to split keyboard input',()=>{
  const take=new MidiTake({...emptyPattern(),starter:'Concert grand'})
  take.receive(Uint8Array.of(145,60,85),0)
  take.receive(Uint8Array.of(176,64,100),125)
  take.receive(Uint8Array.of(129,60,0),250)
  take.receive(Uint8Array.of(176,64,40),375)
  expect(take.finish(625).notes[0].length).toBe(3)
})

it('a loose MPE attack contributes its delay once to rendered and exported points',async()=>{
  const {take,send}=record('lower')
  take.quantize=false
  take.align(0)
  send(1.75,145,60,100)
  send(2,225,0,96)
  send(2.5,177,121,0)
  send(3,129,60,0)
  const pattern=take.finish(4*125)
  const [note]=performed(pattern)
  expect(note.step).toBe(1.75)
  expect(note.mpe?.map(p=>p.at)).toEqual([0,1,3])
  const file=await readMidi(writeMidi(pattern))
  const exported=file.parts[0].notes[0]
  expect(exported.start).toBe(210)
  expect(exported.mpe?.map(p=>[p.at,p.bend])).toEqual([[0,0],[1,4096],[3,0]])
  const short=trimGesture({...pattern.notes[0],releaseTrim:60})
  expect(short.mpe?.map(p=>p.at)).toEqual([0,1])
})

for (const end of ['finger','pedal','stop']) it('keeps a late bend and a loose '+end+' release',()=>{
  const {take,send}=record('lower')
  take.quantize=false
  take.align(0)
  send(1.75,145,60,100)
  send(2,225,0,96)
  if (end==='pedal') {
    send(2,176,64,127)
    send(2.1,129,60,0)
    send(2.4,176,64,0)
  }
  if (end==='finger') send(2.4,129,60,0)
  const pattern=take.finish(2.4*125)
  expect(pattern.notes[0]).toMatchObject({step:1,length:2,delay:90,releaseTrim:72})
  expect(pattern.notes[0].mpe?.map(p=>p.at)).toEqual([0,1])
  expect(performed(pattern)[0].length).toBeCloseTo(.65)
})

it('preserves the complete eight-bar motion and held key when a third lane exceeds capacity',()=>{
  const starter='Velvet horizon'
  const take=new MidiTake({...emptyPattern(),starter,voice:starters[starter].voice,bars:8})
  take.receive(Uint8Array.of(144,60,100),0)
  for(let i=0;i<128;i++){
    take.receive(Uint8Array.of(176,74,i),125*i)
    take.receive(Uint8Array.of(176,1,127-i),125*i)
  }
  take.receive(Uint8Array.of(176,1,9),15900)
  expect(()=>take.receive(Uint8Array.of(176,11,4),15950)).toThrow(TakeFull)
  const saved=take.finish(16000)
  expect(saved.notes[0]).toMatchObject({pitch:60,length:128})
  expect(saved.controls).toHaveLength(256)
  expect(saved.controls).toContainEqual({lane:'modulation',step:127,value:9})
  expect(saved.controls).toContainEqual({lane:'timbre',step:127,value:127})
})
