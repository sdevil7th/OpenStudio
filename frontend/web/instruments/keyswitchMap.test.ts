import {expect,it} from 'vitest'
import {createGuitarArticulationMap,parseArticulationMap} from '../../src/utils/midiArticulations'
import {emptyPattern} from './pattern'
import {guitarSwitches,initialSwitch,type Keyswitch} from './keyswitch'
import {assignEntry,mapFile,readMap,rememberTrigger,type Assignments,type Library} from './keyswitchMap'
import {readMidi,writeMidi} from './midi'

const note={pitch:60,step:0,length:1,velocity:100}
const pattern={...emptyPattern(),notes:[note,{...note,pitch:64,step:4,delay:19},{...note,pitch:66,step:8}]}
const map:Library={id:'a',name:'String setup',entries:[]}
const cc:Keyswitch={...initialSwitch(pattern,1),type:'cc',number:3,value:28,leadMs:0,name:'Bow'}
const change:Keyswitch={...initialSwitch(pattern,2),type:'program',number:17,value:0,leadMs:0,name:'Flute'}
const draft:Assignments=new Map([[1,cc],[2,change]])
const asFile=(data:unknown)=>new Blob([JSON.stringify(data)])
const payload=async()=>JSON.parse(await mapFile(pattern,map,draft).text())

it('loads unmodified desktop definitions and preserves their trigger values',async()=>{
  const stock=createGuitarArticulationMap()
  expect(stock.entries.map(entry=>entry.name)).toEqual(guitarSwitches)
  const read=await readMap(asFile(stock),pattern)
  expect(read).toEqual({map:stock,count:0})
  const assigned=assignEntry(read.map.entries[1],pattern.notes[1])
  expect(assigned).toMatchObject({name:'Palm mute',step:4,pitch:64,value:100,number:25,leadMs:20})
  const file=mapFile(pattern,stock,new Map([[1,assigned]]))
  const serialized=JSON.parse(await file.text())
  expect(parseArticulationMap(serialized.map)).toEqual(stock)
  expect((await readMap(file,pattern)).draft?.get(1)).toEqual(assigned)
})

it('round trips independent named triggers without mutating the original map or notes',async()=>{
  const {map:library,id}=rememberTrigger(map,cc)
  expect(rememberTrigger(library,cc).id).toBe(id)
  const file=mapFile(pattern,library,draft)
  const reviewed=await readMap(file,pattern)
  expect(reviewed.map.entries).toHaveLength(2)
  expect(reviewed.draft).toEqual(draft)
  expect(library.entries).toHaveLength(1)
  expect(map.entries).toEqual([])
  expect((await file.text())).not.toContain('velocity')
  const retained=Array.from(reviewed.draft!.values())
  const midi=writeMidi(pattern,retained)
  const bytes=Buffer.from(await midi.arrayBuffer())
  // CC3 and Program 17 occur immediately before their target's note-on.
  expect(bytes.indexOf(Buffer.from([0xb0,3,28,0,0x90,64,100]))).toBeGreaterThan(0)
  expect(bytes.indexOf(Buffer.from([0xc0,17,0,0x90,66,100]))).toBeGreaterThan(0)
  expect((await readMidi(midi)).parts[0].notes.map(n=>n.start)).toEqual([0,499,960])
  const clean=Buffer.from(await writeMidi(pattern).arrayBuffer())
  expect(clean.includes(Buffer.from([0xb0,3,28]))).toBe(false)
  expect(clean.includes(Buffer.from([0xc0,17]))).toBe(false)
})

it('preserves definitions but declines changed placement, moved attacks and conflicting controls',async()=>{
  const file=mapFile(pattern,map,draft)
  for(const changed of [{...pattern,tempo:110},{...pattern,bars:2 as const},
      {...pattern,notes:pattern.notes.slice(0,2)},
      {...pattern,notes:pattern.notes.map(n=>({...n,delay:1}))}]){
    const read=await readMap(file,changed)
    expect(read.draft).toBeUndefined()
    expect(read.reason).toMatch(/target notes/)
    expect(read.map.entries).toHaveLength(2)
  }
  const expression=mapFile(pattern,map,new Map([[1,{...cc,number:11}]]))
  const collision=await readMap(expression,{...pattern,controls:[{step:0,lane:'expression',value:100}]})
  expect(collision.draft).toBeUndefined()
  expect(collision.reason).toMatch(/CC11/)
  expect(()=>mapFile(pattern,map,new Map([[0,cc]]))).toThrow(/assignments/)
})

it('rejects mistyped, hidden, duplicated, over-budget or unrecognized data and channel modes',async()=>{
  const body=await payload()
  const entry=body.map.entries[0],assignment=body.assignments[0]
  const invalid=[null,{}, {...body,version:2},{...body,url:'hidden'},
    {...body,assignments:[assignment,assignment]},
    {...body,assignments:[{...assignment,entry:'unknown'}]},
    {...body,assignments:[{...assignment,step:.5}]},
    {...body,assignments:[{...assignment,delay:120}]},
    {...body,assignments:new Array(65).fill(assignment)},
    {...body.map,name:'\u200b'}, {...body.map,entries:new Array(129).fill(entry)},
    {...body.map,entries:[entry,entry]}]
  for(const value of invalid)await expect(readMap(asFile(value),pattern)).rejects.toThrow()
  for(const patch of [{channel:2},{durationMs:2},{number:120},{number:64},{name:'\u202e'}, {type:'sysex'},
      {type:['cc']},{id:''},{url:'unknown'}]){
    await expect(readMap(asFile({...body.map,entries:[{...entry,...patch}]}),pattern)).rejects.toThrow()
  }
  await expect(readMap(new Blob([new Uint8Array(128*1024+1)]),pattern)).rejects.toThrow(/128 KiB/)
  await expect(readMap(new Blob([Uint8Array.of(0xff)]),pattern)).rejects.toThrow()
  for(const number of [64,66,69,120,127])expect(()=>writeMidi(pattern,[{...cc,number}])).toThrow()
})

it('uses the chosen initial program just once, before the first chord',async()=>{
  const chord={...pattern,voice:'bass' as const,notes:[note,{...note,pitch:64}]}
  for(const number of [0,17,33]){
    const trigger={...initialSwitch(chord,0),type:'program' as const,number,leadMs:0}
    const midi=writeMidi(chord,[trigger])
    const bytes=Buffer.from(await midi.arrayBuffer())
    expect((await readMidi(midi)).sourceEvents?.programs).toBe(1)
    expect(bytes.includes(Buffer.from([0xc0,number,0,0x90,60,100,0,0x90,64,100]))).toBe(true)
  }
})

it('uses the trigger tick when a program leads the first attack',async()=>{
  const delayed={...pattern,voice:'bass' as const,tempo:125,notes:[{...note,step:1}]}
  const trigger={...initialSwitch(delayed,0),type:'program' as const,number:0,leadMs:120}
  const start=writeMidi(delayed,[trigger])
  expect((await readMidi(start)).sourceEvents?.programs).toBe(1)
  expect(Buffer.from(await start.arrayBuffer()).includes(Buffer.from([0xc0,0,120,0x90,60,100]))).toBe(true)
  const after=writeMidi(delayed,[{...trigger,leadMs:119}])
  expect((await readMidi(after)).sourceEvents?.programs).toBe(2)
  expect(Buffer.from(await after.arrayBuffer()).includes(Buffer.from([0xc0,33,1,0xc0,0,119,0x90,60,100]))).toBe(true)
})

it('keeps the initial voice when a program comes later or only a controller is assigned',async()=>{
  const bass={...pattern,voice:'bass' as const}
  const later=writeMidi(bass,[change])
  expect((await readMidi(later)).sourceEvents?.programs).toBe(2)
  expect(Buffer.from(await later.arrayBuffer()).includes(Buffer.from([0xc0,33,0,0x90,60,100]))).toBe(true)
  const controller=writeMidi(bass,[{...cc,step:0,pitch:60}])
  expect((await readMidi(controller)).sourceEvents?.programs).toBe(1)
  expect(Buffer.from(await controller.arrayBuffer()).includes(Buffer.from([0xc0,33,0,0xb0,3,28]))).toBe(true)
})
