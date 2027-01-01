import {readFileSync} from 'node:fs'
import {expect,it} from 'vitest'
import {compact,level,sliceControls} from './expression'
import {controlLanes,defaults} from './controllerLanes'
import {emptyPattern,validatePattern,type Control} from './pattern'
import {excerptFor,midiPattern,readMidi,writeMidi} from './midi'
import {pack,unpack} from './recipe'
import {MidiTake} from './take'
import {VoiceBank} from './render'
import {prepareSwitches} from './keyswitch'
import {starters} from './starters'

const original={...emptyPattern(),starter:'Concert grand',tempo:120}
const note={step:0,length:2,pitch:48,velocity:100}
const bank=new VoiceBank(new WebAssembly.Module(readFileSync(new URL('./voices.wasm',import.meta.url))))
const magnitude=(a:Float32Array)=>a.reduce((sum,x)=>sum+Math.abs(x),0)

it('captures independent channel lanes at a shared step and carries them through archive and MIDI',async()=>{
  const take=new MidiTake(original)
  const send=(step:number,...data:number[])=>take.receive(Uint8Array.from(data),step*125)
  send(0,144,48,100)
  send(1,224,0,80)
  send(1,176,1,87)
  send(1,176,11,114)
  send(1,176,64,40)
  send(1,176,67,127)
  send(1,208,60)
  send(1,176,74,104)
  send(1,208,72)
  send(2,128,48,0)
  send(4,176,64,0)
  const pattern=take.finish(1000)
  expect(pattern.controls?.map(p=>[p.lane,p.value])).toEqual([
    ['bend',2048],['damper',40],['expression',114],['modulation',87],['pressure',72],
    ['soft',127],['timbre',104],['damper',0],
  ])
  expect(unpack(pack(pattern))).toEqual(pattern)
  const song=await readMidi(writeMidi(pattern))
  const replay=midiPattern(song,excerptFor(song,0)).pattern
  expect(replay.controls).toEqual(pattern.controls)
  expect(replay.notes).toEqual(pattern.notes)
  const restored=bank.renderPattern({...replay,starter:pattern.starter})
  expect(restored).toEqual(bank.renderPattern(pattern))
  expect(()=>prepareSwitches(pattern,[{type:'cc',step:0,pitch:48,number:1,value:99,durationMs:10,leadMs:0}])).toThrow(/already controls/)
})

it('keeps pedal depth through CC121, partial damp, catch, release, and silence',()=>{
  const take=new MidiTake(original)
  take.receive(Uint8Array.of(144,48,100),0)
  take.receive(Uint8Array.of(176,64,40),125)
  take.receive(Uint8Array.of(128,48,0),250)
  take.receive(Uint8Array.of(176,64,127),375)
  take.receive(Uint8Array.of(176,121,0),1125)
  const p=take.finish(1300)
  expect(p.controls?.filter(c=>c.lane==='damper').map(c=>c.value)).toEqual([40,127,0])
  const played=bank.renderPattern(p)
  const dry=bank.renderPattern({...original,notes:[note]})
  expect(magnitude(played.subarray(41000,47000))).toBeGreaterThan(.1)
  expect(magnitude(dry.subarray(41000,47000))).toBe(0)
  expect(magnitude(played.subarray(90000))).toBe(0)
})

it('chases every held lane except neutral values and rejects unknown or duplicate tags',()=>{
  const p=compact(controlLanes.flatMap(lane=>[{lane,step:1,value:40},{lane,step:1,value:32}]))
  const points=sliceControls(p,2,8)
  expect(points).toEqual(controlLanes.map(lane=>({lane,step:0,value:32})))
  for(const lane of controlLanes){
    expect(level([],lane,0)).toBe(defaults[lane])
    expect(level(points,lane,1)).toBe(32)
  }
  const pitched=points.filter(p=>p.lane!=='hat')
  expect(()=>validatePattern({...original,controls:[...pitched,pitched.at(-1)]})).toThrow(/duplicate/)
  const encoded=pack({...original,notes:[note],controls:pitched})
  if(!('events' in encoded))throw Error('missing packed events')
  const data=atob(encoded.events!)
  // The second point is the damper. A channel mode byte cannot become a controller.
  expect(()=>unpack({...encoded,events:btoa(data.slice(0,8)+String.fromCharCode(120)+data.slice(9))})).toThrow()
})

it.each([
  ['Concert flute','pressure',85],['Solo violin','modulation',122],
  ['Fingerstyle bass','timbre',14],['Concert grand','soft',127],
  ['Velvet horizon','modulation',118],
] as const)('renders %s · %s and resets between renders',(starter,lane,value)=>{
  const pattern={...original,voice:starters[starter].voice,starter,notes:[{...note,pitch:60,length:12}]}
  const controls:Control[]=[{step:0,lane,value}]
  const dry=bank.renderPattern(pattern)
  const wet=bank.renderPattern({...pattern,controls})
  expect(wet.some((x,i)=>Math.abs(x-dry[i])>1e-4)).toBe(true)
  expect(bank.renderPattern(pattern)).toEqual(dry)
})
