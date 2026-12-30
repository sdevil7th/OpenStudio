import {it,expect} from 'vitest'
import {addTake,blank} from '../session'
import {sceneSteps,insertSequence,followSteps} from './sceneSequence'
import {sampleKey,emptyBank,checkBank,hits,scene,insertScene} from './padBank'
it('isolates the trimmed source, pad gain, pitch, boundaries and loops',async()=>{
  const original=Float32Array.of(0,.25,.5,.75,1)
  const state={doc:addTake(blank(),'pcm','One',0,4),media:new Map([['pcm',[original]]])}
  const c=state.doc.tracks[0].clips[0]
  c.offset=1
  const bank=emptyBank()
  bank[2]={id:c.id,shift:12,gain:.5,loop:true}
  checkBank(bank)
  const ctrl=new AbortController()
  const parts=await hits(state,scene(bank,1),ctrl.signal)
  expect(Array.from(parts[0].sound[0])).toEqual([.125,.375])
  const next=insertScene(state,bank,parts,128,3)
  expect(next.doc.tracks[1].clips.map(c=>c.start)).toEqual([128,130,132])
  expect(next.media.size).toBe(2)
  expect(state.doc.tracks).toHaveLength(1)
  expect(original[1]).toBe(.25)
  expect(scene(bank,4)).toEqual([])
  bank[2].id='removed'
  await expect(hits(state,scene(bank,2),ctrl.signal)).rejects.toThrow(/missing/)
  bank[2].gain=NaN
  expect(()=>checkBank(bank)).toThrow()
  ctrl.abort()
  await expect(hits(state,scene(bank,1),ctrl.signal)).rejects.toThrow()
})

it('maps key and velocity splits at inclusive boundaries without duplicating voices',()=>{
  const bank=emptyBank()
  bank[0]={id:'soft',shift:1,gain:1,loop:false,keys:{root:60,low:48,high:72,soft:1,hard:80}}
  bank[1]={...bank[0],id:'hard',keys:{root:60,low:48,high:72,soft:81,hard:127}}
  expect(sampleKey(bank,48,80)?.pad).toMatchObject({id:'soft',shift:-11,gain:80/127})
  expect(sampleKey(bank,72,81)?.pad).toMatchObject({id:'hard',shift:13,gain:81/127})
  expect(sampleKey(bank,73,81)).toBeUndefined()
  bank[1].keys!.soft=80
  expect(()=>checkBank(bank)).toThrow(/overlap/)
  bank[1].keys!.low=47
  expect(()=>checkBank(bank)).toThrow(/octave/)
})

it('launches at bar boundaries through a pickup, meter and tempo changes without accumulating overlap',async()=>{
  const doc=addTake(blank(),'pcm','Source',0,24000)
  doc.tempo=120
  doc.meterMarkers=[{id:'pickup',frame:12000,numerator:3,denominator:4,accents:[true,false,false]}]
  doc.tempoMarkers=[{id:'tempo',frame:36000,tempo:60}]
  const bank=emptyBank()
  bank[0]={id:doc.tracks[0].clips[0].id,shift:0,gain:1,loop:true}
  const steps=[{scene:1,bars:1},{scene:0,bars:1},{scene:1,bars:1}]
  expect(sceneSteps(doc,1,steps).map(s=>[s.from,s.to])).toEqual([[12000,132000],[132000,276000],[276000,420000]])
  const state={doc,media:new Map([['pcm',[new Float32Array(24000)]]])}
  const next=await insertSequence(state,bank,1,steps,new AbortController().signal)
  expect(next.media.size).toBe(2)
  expect(next.doc.tracks[1].clips.map(c=>c.start)).toEqual([12000,36000,60000,84000,108000,276000,300000,324000,348000,372000,396000])
  expect(doc.tracks).toHaveLength(1)
  await expect(insertSequence(state,bank,0,steps,AbortSignal.abort())).rejects.toMatchObject({name:'AbortError'})
  const short=await insertSequence(state,bank,0,[steps[0],steps[0]],new AbortController().signal)
  expect(short.doc.tracks[1].clips.map(c=>c.length)).toEqual([12000,24000,24000,24000,24000,24000])
})

it('keeps the attack once per launch, scales loop points and shares repeat media after a pitched trim',async()=>{
  const source=Float32Array.from({length:50000},(_,i)=>i/50000)
  const state={doc:addTake(blank(),'pcm','One',0,48000),media:new Map([['pcm',[source]]])}
  const c=state.doc.tracks[0].clips[0]
  c.offset=1024
  const bank=emptyBank()
  bank[0]={id:c.id,shift:12,gain:1,loop:true,cycle:{from:12000,to:36000}}
  checkBank(bank)
  const signal=new AbortController().signal
  const parts=await hits(state,scene(bank,0),signal)
  expect(parts[0].loopStart).toBe(6000)
  expect(parts[0].sound[0]).toHaveLength(18000)
  expect(parts[0].sound[0][6000]).toBe(source[13024])
  const inserted=insertScene(state,bank,parts,0,3)
  expect(inserted.doc.tracks[1].clips.map(c=>[c.start,c.offset,c.length]))
    .toEqual([[0,0,18000],[18000,6000,12000],[30000,6000,12000]])
  const step={scene:1,bars:1}
  const next=await insertSequence(state,bank,0,[step,step],signal)
  const clips=next.doc.tracks[1].clips
  expect(clips.filter(c=>!c.offset).map(c=>c.start)).toEqual([0,96000])
  expect(clips.filter(c=>c.offset).every(c=>c.offset===6000 && c.length<=12000)).toBe(true)
  expect(clips.at(-1)!.start+clips.at(-1)!.length).toBe(192000)
  expect(next.media.size).toBe(2)
  expect(source[13024]).toBeCloseTo(13024/50000)
  c.length=30000
  await expect(hits(state,scene(bank,0),signal)).rejects.toThrow(/trimmed/)
  bank[0].loop=false
  expect((await hits(state,scene(bank,0),signal))[0].sound[0]).toHaveLength(15000)
  for(const cycle of [{from:-1,to:900},{from:20,to:67},{from:0,to:901.2},{from:0,to:1440001},{from:0,to:200,x:1}]){
    bank[0].cycle=cycle
    expect(()=>checkBank(bank)).toThrow(/markers/)
  }
})

it('captures whole bars, trims unheard launches and trailing rests, and crossfades a looping launch without moving the next downbeat',async()=>{
  const {capturedBars}=await import('./sceneCapture')
  const taps=[{scene:1,index:0},{scene:1,index:2},{scene:0,index:3},{scene:2,index:4}]
  expect(capturedBars(taps,0)).toEqual([])
  expect(capturedBars(taps,4)).toEqual([{scene:1,bars:2},{scene:1,bars:1}])
  expect(capturedBars(taps,5).slice(-2)).toEqual([{scene:0,bars:1},{scene:2,bars:1}])
  const state={doc:addTake(blank(),'pcm','One',0,48000),media:new Map([['pcm',[new Float32Array(48000)]]])}
  const bank=emptyBank()
  bank[0]={id:state.doc.tracks[0].clips[0].id,shift:0,gain:1,loop:true}
  const next=await insertSequence(state,bank,0,capturedBars(taps,4),new AbortController().signal,true)
  const clips=next.doc.tracks[1].clips
  expect(clips.map(c=>c.start)).toEqual([0,48000,96000,144000,192000,192000,240000])
  expect(next.doc.tracks[1].layers).toBe(true)
  expect(clips[4].length).toBe(960)
  expect(clips[4].level).toMatchObject({skip:192000,fadeOut:960,fadeIn:0,span:192960})
  expect(clips[5].level).toMatchObject({skip:0,fadeOut:0,fadeIn:960,span:96000})
  expect(clips[6].level).toMatchObject({skip:48000,fadeIn:960})
  expect(next.media.size).toBe(2)
})

it('expands follow actions across populated rows only with forward and reverse wrap',()=>{
  const pads=emptyBank()
  for(const i of [0,9,15])pads[i]={id:'clip',loop:false,gain:1,shift:0}
  expect(followSteps(pads,4,2,5,'next').map(s=>s.scene)).toEqual([4,1,3,4,1])
  expect(followSteps(pads,1,2,4,'previous').map(s=>s.scene)).toEqual([1,4,3,1])
  expect(followSteps(pads,3,2,16,'repeat')).toEqual(Array(16).fill({scene:3,bars:2}))
  expect(()=>followSteps(pads,2,1,1,'next')).toThrow()
})
