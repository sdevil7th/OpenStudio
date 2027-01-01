import { readFileSync } from 'node:fs'
import { expect, it } from 'vitest'
import { performed, tripletHits } from './drumTiming'
import { kitPresets, lanes } from './kit'
import { emptyPattern, kitDecayMs, pitchName, sampleRate, validatePattern, type Pattern } from './pattern'
import { pack, unpack } from './recipe'
import { VoiceBank } from './render'
import { isStudioKit, studioKitBanks, studioKitNames, studioKitPitches } from './studioKit'
import { transform } from './transform'

const starter='Acoustic kit'
const kit:Pattern={...emptyPattern(),voice:'drums',starter}
const hit=(pitch:number,step:number)=>({pitch,step,length:1,velocity:96})
const all=[22,26,...Array.from({length:47},(_,i)=>35+i)]

it('keeps Core in legacy order and names every extended sound exactly once',()=>{
  expect(isStudioKit(starter)).toBe(true)
  expect(studioKitBanks.map(b=>b.name)).toEqual(['Core','Shells','Cymbals','Hand drums','Percussion'])
  expect(studioKitBanks[0].pitches).toEqual(lanes)
  expect(studioKitBanks.every(b=>b.pitches.length>0 && b.pitches.length<=12)).toBe(true)
  expect(studioKitBanks.flatMap(b=>b.pitches)).toEqual(studioKitPitches)
  expect([...studioKitPitches].sort((a,b)=>a-b)).toEqual(all)
  expect(Object.keys(studioKitNames).map(Number)).toEqual(all)
  const labels=all.map(n=>pitchName(n,true))
  expect(labels.every(s=>s.trim().length>0 && s.length<=14)).toBe(true)
  expect(new Set(labels).size).toBe(all.length)
})

it('persists all 49 pads in compact and extended recipes without broadening classic or pitched inputs',()=>{
  const notes=all.map((pitch,i)=>hit(pitch,i%16))
  const compact=validatePattern({...kit,notes})
  const extended=validatePattern({...kit,bars:8,rhythm:{swing:84,seed:2},
    notes:notes.map(n=>({...n,step:n.step+112,hit:{chance:67,gate:82},delay:13}))})
  for(const p of [compact,extended])expect(unpack(JSON.parse(JSON.stringify(pack(p))))).toEqual(p)
  for(const pitch of [21,23,24,25,27,34,82,95,22.5])
    expect(()=>validatePattern({...kit,notes:[hit(pitch,0)]})).toThrow()
  for(const pitch of [22,23])expect(()=>validatePattern({...emptyPattern(),notes:[hit(pitch,0)]})).toThrow()
  for(const legacy of [{},...kitPresets.map(starter=>({starter}))]){
    for(const pitch of [22,26,35,81]){
      const data=pack({...emptyPattern(),voice:'drums',...legacy,notes:[hit(pitch,0)]})
      expect(()=>unpack(data)).toThrow()
    }
  }
})

it('copies, reverses and expands a closed-edge hit without widening pitched transposition',()=>{
  const p=validatePattern({...kit,notes:[hit(22,0),hit(81,1)]})
  const change={first:0,last:3,steps:0,semitones:0,velocity:0,copy:false}
  const reversed=transform(p,{...change,operation:'reverse'}).next
  expect(reversed.notes).toEqual([hit(81,2),hit(22,3)])
  const copy=transform(p,{...change,pitch:22,steps:4,copy:true}).next
  expect(copy.notes).toEqual([...p.notes,hit(22,4)])
  const triplets=tripletHits(p,new Set([p.notes[0]]))
  const edges=performed(validatePattern({...p,notes:triplets.notes})).filter(n=>n.pitch===22)
  expect(edges.map(n=>n.step)).toEqual([0,1+40/120,2+80/120])
  const keys={...emptyPattern(),notes:[hit(24,0)]}
  expect(()=>transform(keys,{...change,semitones:-2})).toThrow(/outside/)
})

it('retains swing and gates across all rows, the 64-step seam and the last cell',()=>{
  const notes=[0,63,64,127].flatMap(step=>all.map(pitch=>({...hit(pitch,step),
    hit:{chance:100,gate:50},delay:12})))
  const p=validatePattern({...kit,bars:8,rhythm:{swing:100,seed:2147483647},notes})
  const events=performed(p)
  expect(events).toHaveLength(notes.length)
  for(const [i,n] of events.entries()){
    const source=notes[i]
    const swung=source.step%2===1
    expect(n.pitch).toBe(source.pitch)
    expect(n.step).toBeCloseTo(source.step+(swung ? .49 : 0)+.1,9)
    expect(n.length).toBeCloseTo((swung ? .51 : 1.49)*.5-.1,9)
  }
})

it('keeps the original chance rolls and separates equal compiler rows in the two pages',()=>{
  const chance=(pitch:number,step:number)=>({...hit(pitch,step),hit:{chance:50,gate:0}})
  const core=[0,1,23,63,64,65,91,127].flatMap(step=>lanes.map(pitch=>chance(pitch,step)))
  const rhythm={seed:2147483647,swing:30}
  const legacy=validatePattern({...emptyPattern(),voice:'drums',bars:8,rhythm,notes:core})
  const expanded=validatePattern({...kit,bars:8,rhythm,notes:[...core,hit(81,0),hit(22,65)]})
  expect(performed(expanded).filter(n=>lanes.includes(n.pitch))).toEqual(performed(legacy))
  // Kick and high timbale use row zero on different pages.
  const notes=Array.from({length:128},(_,i)=>[chance(36,i),chance(65,i)]).flat()
  const pattern=validatePattern({...kit,bars:8,rhythm,notes})
  const hits=performed(pattern)
  expect(hits).toEqual(performed(unpack(pack(pattern))))
  const steps=(pitch:number)=>hits.filter(n=>n.pitch===pitch).map(n=>n.step)
  expect(steps(36)).not.toEqual(steps(65))
  for(const pitch of [36,65]){
    expect(steps(pitch).length).toBeGreaterThan(0)
    expect(steps(pitch).length).toBeLessThan(128)
  }
})

it('renders each stereo preview for its native lifetime, including the longest cymbals',()=>{
  const source=readFileSync(new URL('../../../Source/StudioPerformance.h',import.meta.url),'utf8')
  const body=source.match(/static int drumDuration\b[^]*?default:\s*return\s+(\d+);/)
  if(!body)throw Error('Review native drum lifetimes.')
  const duration=new Map<number,number>()
  for(const group of body[0].matchAll(/((?:case\s+\d+:\s*)+)return\s+(\d+);/g))
    for(const pitch of group[1].matchAll(/\d+/g))duration.set(Number(pitch[0]),Number(group[2]))
  const bank=new VoiceBank(new WebAssembly.Module(readFileSync(new URL('./voices.wasm',import.meta.url))))
  const attacks=new Set<string>()
  for(const pitch of all){
    const ms=duration.get(pitch)??Number(body[1])
    expect(kitDecayMs(pitch)).toBe(ms)
    const audio=bank.studioPreview(starter,pitch,105)
    expect(audio).toHaveLength(2)
    for(const plane of audio){
      expect(plane.length).toBe(Math.round(sampleRate*ms/1000))
      expect(plane.every(v=>Number.isFinite(v)&&Math.abs(v)<=1)).toBe(true)
      expect(plane.some(Boolean)).toBe(true)
      expect(Math.abs(plane.at(-1)!)).toBe(0)
    }
    attacks.add(audio[0].subarray(0,128).join())
  }
  expect(attacks.size).toBe(all.length)
})
