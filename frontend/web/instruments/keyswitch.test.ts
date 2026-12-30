import {expect,it} from 'vitest'
import {emptyPattern} from './pattern'
import {guitarSwitches,initialSwitch,prepareSwitches,type Keyswitch} from './keyswitch'
import {readMidi,writeMidi} from './midi'

const first={step:0,pitch:60,length:1,velocity:91}
const second={...first,step:4,pitch:64}
const pattern={...emptyPattern(),notes:[first,second]}
const key:Keyswitch={step:4,pitch:64,number:25,value:100,leadMs:20,durationMs:10}
const atStart={...key,step:0,pitch:60,number:24,leadMs:0}

it('starts with an unoccupied guitar key and a lead appropriate to this note',()=>{
  expect(initialSwitch(pattern,0)).toEqual(atStart)
  expect(initialSwitch({...pattern,notes:[{...first,pitch:24},second]},1)).toEqual(key)
  const all=guitarSwitches.map((_,i)=>({...first,pitch:i+24}))
  expect(initialSwitch({...pattern,notes:[...all,second]},all.length).number).toBe(23)
})

it('exports channel 1 switch pairs at tempo-relative ticks and keeps normal MIDI identical',async()=>{
  const clean=await writeMidi(pattern).arrayBuffer()
  const edited=await readMidi(writeMidi(pattern,[key,atStart]))
  expect(edited.ppq).toBe(480)
  expect(edited.parts).toHaveLength(1)
  expect(edited.parts[0].channel).toBe(1)
  expect(edited.parts[0].notes).toHaveLength(4)
  expect(edited.parts[0].notes).toEqual(expect.arrayContaining([
    expect.objectContaining({pitch:25,start:461,end:471,velocity:100}),
    expect.objectContaining({pitch:24,start:0,end:10}),
    expect.objectContaining({pitch:60,start:0,end:120,velocity:91}),
    expect.objectContaining({pitch:64,start:480,end:600}),
  ]))
  expect(prepareSwitches({...pattern,tempo:60},[key])).toMatchObject([{start:470,end:475}])
  expect(guitarSwitches[key.number-24]).toBe('Palm mute')
  expect(await writeMidi(pattern).arrayBuffer()).toEqual(clean)
})

it('orders zero-lead attacks by PPQ tick even when fractional steps differ in floating point',async()=>{
  const p={...pattern,notes:[{...first,step:1,delay:19}]}
  const blob=writeMidi(p,[{...atStart,step:1}])
  const data=Buffer.from(await blob.arrayBuffer())
  expect(data.indexOf(Buffer.from([0x81,11,0x90,24,100,0,0x90,60,91]))).toBeGreaterThan(0)
  expect((await readMidi(blob)).parts[0].notes.map(n=>n.start)).toEqual([139,139])
})

it('refuses ambiguous triggers, occupied keys, missing notes and invalid ranges',()=>{
  expect(()=>writeMidi(pattern,[{...key,number:60}])).toThrow(/unused pitch/)
  expect(()=>writeMidi(pattern,[{...key,pitch:63}])).toThrow(/current pattern/)
  expect(()=>writeMidi(pattern,[{...atStart,leadMs:1}])).toThrow(/before the pattern/)
  expect(()=>writeMidi(pattern,[{...key,leadMs:500}])).toThrow(/crosses another/)
  expect(()=>writeMidi({...pattern,notes:[{...second,step:15}]},[{...key,step:15,durationMs:200}])).toThrow(/after the pattern/)
  const chord={...pattern,notes:[second,{...first,step:4}]}
  expect(()=>writeMidi(chord,[key,{...atStart,step:4}])).toThrow(/one switch per chord/)
  expect(()=>writeMidi(pattern,new Array(65).fill(key))).toThrow(/at most 64/)
  for(const input of [{number:128},{number:NaN},{durationMs:9},{durationMs:201},{value:0},{value:42.5},{leadMs:-1},{leadMs:501}]){
    expect(()=>writeMidi(pattern,[{...key,...input}])).toThrow(/integer/)
  }
})

it('blocks channel 1 setup on drums or expressive notes',()=>{
  expect(()=>writeMidi({...pattern,voice:'drums',notes:[{...first,pitch:36}]},[key])).toThrow(/pitched pattern/)
  expect(()=>writeMidi({...pattern,notes:[{...second,mpe:[{at:0,bend:2,slide:64,pressure:1}]}]},[key])).toThrow(/without MPE/)
})
