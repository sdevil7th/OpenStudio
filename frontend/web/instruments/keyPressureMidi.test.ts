import {it,expect} from 'vitest'
import {addTake,blank} from '../session'
import {excerptFor,midiPattern,readMidi,writeMidi} from './midi'
import {sessionMidi} from './sessionMidi'
import {emptyPattern,type Pattern} from './pattern'
import {neutral,usesMembers} from './mpe'
import {zoneSetup} from './zoneImport'

const touch=(at:number,pressure:number)=>({...neutral,at,pressure,keyPressure:true as const})
const pattern:Pattern={...emptyPattern(),tempo:120,bars:1,voice:'keys',notes:[
  {pitch:60,velocity:90,step:0,length:4,mpe:[touch(0,31),touch(4,49),touch(8,0)]},
  {pitch:65,velocity:70,step:0,length:4,mpe:[touch(3,109)]},
  {pitch:60,velocity:91,step:4,length:4,mpe:[touch(0,47)]},
]}
function project(p:Pattern){
  const doc=addTake(blank(),'test','Keys',0,96000)
  doc.tracks[0].clips[0].pattern=p
  return doc
}
function smf(...tracks:number[][]){
  const bytes=[77,84,104,100,0,0,0,6,0,tracks.length>1?1:0,0,tracks.length,1,224]
  for(const events of tracks){
    const data=[...events,0,255,47,0]
    bytes.push(77,84,114,107,0,0,data.length>>8,data.length&255,...data)
  }
  return new Blob([Uint8Array.from(bytes)])
}
it('uses ordinary aftertouch on pitched channels with no MPE setup for patterns or arrangements',async()=>{
  for(const file of [writeMidi(pattern),sessionMidi(project(pattern))]){
    const bytes=Buffer.from(await file.arrayBuffer())
    expect(bytes.includes(Buffer.from(zoneSetup))).toBe(false)
    expect(bytes.includes(Buffer.from([160,65,109]))).toBe(true)
    expect(bytes.includes(Buffer.from([160,60,0]))).toBe(true)
    expect(bytes.includes(Buffer.from([128,65,0,0,144,60,91,0,160,60,47]))).toBe(true)
    for(const mode of ['auto','standard'] as const){
      const song=await readMidi(file,mode)
      expect(song.parts).toHaveLength(1)
      expect(song.parts[0].zone).toBeUndefined()
      expect(song.sourceEvents?.pressure).toBe(5)
      const result=midiPattern(song,excerptFor(song,0)).pattern
      expect(result.notes.some(usesMembers)).toBe(false)
      expect(result.notes).toEqual(pattern.notes)
    }
  }
})
it('keeps individual pressure with articulation switches, and translates to member pressure within a true MPE part',async()=>{
  const trigger={number:24,value:100,type:'keyswitch' as const,step:0,pitch:60,leadMs:0,durationMs:20}
  const ordinary=Buffer.from(await writeMidi(pattern,[trigger]).arrayBuffer())
  expect(ordinary.includes(Buffer.from([160,60,31]))).toBe(true)
  const expressive:Pattern={...pattern,notes:[pattern.notes[0],{...pattern.notes[1],mpe:[{...neutral,at:0,bend:98}]}]}
  for(const file of [writeMidi(expressive),sessionMidi(project(expressive))]){
    const bytes=Buffer.from(await file.arrayBuffer())
    expect(bytes.includes(Buffer.from(zoneSetup))).toBe(true)
    expect(bytes.includes(Buffer.from([209,31]))).toBe(true)
    expect(bytes.includes(Buffer.from([209,49]))).toBe(true)
    const song=await readMidi(file)
    expect(song.parts[0].zone).toBe('lower')
    expect(song.parts[0].notes[0].mpe).toEqual([31,49,0].map((pressure,i)=>({...neutral,at:i*4,pressure})))
  }
})
it('chases the last pressure at a session trim after the new attack and drops events beyond its end',async()=>{
  const doc=project(pattern)
  const clip=doc.tracks[0].clips[0]
  clip.offset=7200
  clip.length=4800
  const song=await readMidi(sessionMidi(doc))
  expect(song.parts[0].notes.map(n=>n.mpe)).toEqual([[touch(0,49)],[touch(0,109)]])
})
it('keeps running key pressure and resets per logical port, ignoring early, late, unmatched and drum touches',async()=>{
  const input=smf(
    [0,160,60,5,0,144,60,91,0,144,62,74,120,128,60,0,0,128,62,0],
    [0,255,33,1,1,0,144,60,55,120,128,60,0],
    [30,160,60,90,1,60,50,0,61,12,0,62,10,0,161,60,1,29,176,121,0,60,160,60,20],
    [0,153,36,123,10,169,36,25,50,137,36,0])
  const song=await readMidi(input)
  expect(song.parts[0].notes.map(n=>n.mpe)).toEqual([[touch(1,50),touch(2,0)],[touch(1,10),touch(2,0)]])
  expect(song.parts[1].notes[0].mpe).toBeUndefined()
  expect(song.parts[2].notes[0].mpe).toBeUndefined()
})
it('never invents an owner for an ambiguous touch shared by two SMF tracks',async()=>{
  const key=[0,144,60,90,120,128,60,0]
  const song=await readMidi(smf(key,key,[30,160,60,82]))
  expect(song.parts.flatMap(p=>p.notes).every(n=>!n.mpe)).toBe(true)
})
it('a matching member touch follows timbre, without becoming the next voice’s default',async()=>{
  const song=await readMidi(smf([...zoneSetup,0,209,36,0,145,60,90,30,161,60,94,0,61,110,
    30,177,74,71,60,129,60,0,0,145,64,80,120,129,64,0]))
  expect(song.parts[0].notes.map(n=>n.mpe)).toEqual([
    [{...neutral,at:0,pressure:36},{...neutral,at:1,pressure:94},{...neutral,at:2,pressure:94,slide:71}],
    [{...neutral,at:0,pressure:36,slide:71}],
  ])
})

it.each([false,true])('bounds expanded expression across the whole file, member channels=%s',members=>{
  const dense:Pattern={...pattern,tempo:240,bars:8,notes:Array.from({length:16},(_,i)=>({
    pitch:60+i,step:(i>>1)*16,length:16,velocity:90,
    mpe:Array.from({length:64},(_,at)=>members?{...neutral,at,bend:at}:touch(at,at)),
  }))}
  const doc=project(dense),source=doc.tracks[0]
  doc.tracks=[0,1].map(track=>({...source,id:'track'+track,
    clips:Array.from({length:members?22:63},(_,i)=>({...source.clips[0],id:track+'-'+i,
      start:i*384000,length:384000})),
  }))
  expect(()=>sessionMidi(doc)).toThrow(/exceeds the import limits/)
})
