import {expect,it} from 'vitest'
import {emptyPattern,validatePattern} from './pattern'
import {MidiTake,overdub} from './take'
import {pack,unpack} from './recipe'
import {performed} from './drumTiming'

it('retains fractional attacks through archive encoding, playback scheduling and overdub',()=>{
  const original=validatePattern({...emptyPattern(),tempo:120,notes:[{step:0,pitch:48,length:2,velocity:80}]})
  const t=new MidiTake(original)
  t.quantize=false
  t.receive(Uint8Array.of(144,60,100),500)
  t.receive(Uint8Array.of(128,60,0),580)
  t.receive(Uint8Array.of(144,62,100),687.5)
  const result=t.finish(800)
  const combined=overdub(original,result)
  expect(original.notes).toHaveLength(1)
  expect(combined.notes).toHaveLength(3)
  const restored=unpack(pack(combined))
  expect(restored).toEqual(combined)
  const last=performed(restored).at(-1)!
  expect(last.step).toBe(1.5)
  expect(last.length).toBeCloseTo(.9)
  expect(()=>overdub(combined,result)).toThrow(/overlap/)
  expect(()=>unpack({...pack(combined),delays:btoa(String.fromCharCode(2,120))})).toThrow()
})
it('retains a free drum hit within its gate and refuses malformed delay data',()=>{
  const hit={pitch:36,velocity:80,length:1,step:1,delay:101,hit:{chance:100,gate:50}}
  const p=validatePattern({...emptyPattern(),voice:'drums',notes:[hit]})
  const played=performed(p)[0]
  expect(played.step).toBeGreaterThan(1)
  expect(played.step+played.length).toBeLessThanOrEqual(2)
  for(const delay of [0,-1,120,1.5,Infinity])expect(()=>validatePattern({...p,notes:[{...hit,delay}]})).toThrow()
})

it('ignores notes during the count and preserves silence after the scheduled start',()=>{
  const t=new MidiTake({...emptyPattern(),tempo:120})
  t.align(3000)
  expect(t.receive(Uint8Array.of(144,60,90),2900)).toBeUndefined()
  t.receive(Uint8Array.of(144,62,90),3375)
  const result=t.finish(3600)
  expect(result.notes.map(n=>n.step)).toEqual([3])
})
