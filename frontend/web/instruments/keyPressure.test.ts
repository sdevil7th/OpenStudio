import {expect,it} from 'vitest'
import {emptyPattern,validatePattern,type Pattern} from './pattern'
import {starters} from './starters'
import {neutral,usesMembers,type Zone} from './mpe'
import {MidiTake} from './take'
import {pack,unpack} from './recipe'

function begin(zone?:Zone) {
  const starter='Solo violin'
  const pattern:Pattern={...emptyPattern(),starter,voice:starters[starter].voice}
  const take=new MidiTake(pattern)
  take.zone=zone
  const send=(step:number,...bytes:number[])=>take.receive(Uint8Array.from(bytes),step*125)
  return {take,send}
}

it('retains poly pressure on its key and channel through pedal lift, reset, pack and reopen',()=>{
  const {take,send}=begin()
  send(0,161,60,100) // pre-attack, ignored
  send(0,145,60,100)
  send(0,145,68,80)
  send(.25,162,60,93) // other keyboard
  send(.5,161,60,83)
  send(.6,161,60,57) // latest on the same 64th
  send(1,161,68,60)
  send(2,177,121,0)
  send(3,177,64,127)
  send(4,129,60,0)
  send(5,161,60,80) // key up
  send(6,177,64,0)
  const pattern=take.finish(1000)
  const reset={...neutral,at:8,keyPressure:true as const}
  expect(pattern.notes.map(n=>n.mpe)).toEqual([
    [{...neutral,at:2,pressure:57,keyPressure:true},reset],
    [{...neutral,at:4,pressure:60,keyPressure:true},reset],
  ])
  expect(pattern.notes.some(usesMembers)).toBe(false)
  expect(unpack(pack(pattern))).toEqual(pattern)
  const invalid={...pattern,notes:[{...pattern.notes[0],mpe:[{...reset,bend:1}]}]}
  expect(()=>validatePattern(invalid)).toThrow(/cannot bend/)
  expect(()=>unpack(pack(invalid))).toThrow()
})

for (const zone of ['lower','upper'] as const)
  it('separates '+zone+' manager colour and pressure from member key touch',()=>{
    const {take,send}=begin(zone)
    const manager=zone==='lower'?0:15
    send(0,145,60,94)
    send(0,146,66,89)
    send(1,208+manager,47)
    send(1,176+manager,74,80)
    send(1,209,33)
    send(1.25,161,60,82)
    send(1.5,177,74,90)
    send(2,177,121,0)
    const result=take.finish(500)
    expect(result.controls).toEqual([{lane:'pressure',step:1,value:47},{lane:'timbre',step:1,value:80}])
    expect(result.notes[0].mpe).toEqual([{...neutral,at:0},{...neutral,pressure:33,at:4},
      {...neutral,pressure:82,at:5},{...neutral,pressure:82,slide:90,at:6},{...neutral,at:8}])
    expect(result.notes[1].mpe).toEqual([{...neutral,at:0}])
    expect(result.notes.every(usesMembers)).toBe(true)
    expect(unpack(pack(result))).toEqual(result)
  })

it('clears shared grand pedals without resetting aftertouch on a different split input',()=>{
  const take=new MidiTake({...emptyPattern(),starter:'Concert grand',voice:starters['Concert grand'].voice})
  take.receive(Uint8Array.of(145,60,110),0)
  take.receive(Uint8Array.of(145,67,112),0)
  take.receive(Uint8Array.of(161,60,91),125)
  take.receive(Uint8Array.of(176,64,127),125)
  take.receive(Uint8Array.of(129,67,0),250)
  take.receive(Uint8Array.of(176,121,0),375)
  const result=take.finish(500)
  expect(result.notes[0].mpe).toEqual([{...neutral,pressure:91,at:4,keyPressure:true}])
  expect(result.notes[1].length).toBe(3)
})
