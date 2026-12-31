import {expect,it} from 'vitest'
import {neutral,type Zone} from './mpe'
import {emptyPattern} from './pattern'
import {MidiTake} from './take'

function record(zone:Zone) {
  const take=new MidiTake(emptyPattern())
  take.zone=zone
  const manager=zone==='lower'?0:15
  const send=(step:number,...bytes:number[])=>take.receive(Uint8Array.from(bytes),step*125)
  return {take,manager,send}
}

for (const zone of ['lower','upper'] as const) {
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
