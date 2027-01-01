import {expect,it,vi} from 'vitest'
import {archiveAsync,unpack} from '../archive'
import {materialize,region} from '../editing'
import {printRack,restoreDry} from '../process/editable'
import {rackDefaults} from '../process/rack'
import {blank,channelsOf,diskCopy,PROJECT_LIMIT,readFrames,storageBytes,validate,type Sound} from '../session'
import {materializeSequence,patternGroup,repeatPattern,type ArrangementContext} from './arrange'
import {emptyPattern,patternFrames,stereoPattern,type Pattern} from './pattern'
import {renderSequence} from './renderSequence'
import {starters} from './starters'

const note={pitch:60,step:0,length:2,velocity:84}
const grand:Pattern={...emptyPattern(),starter:'Concert grand',notes:[note],controls:[{lane:'expression',step:1,value:66}]}
const frames=patternFrames(grand)
const plane=(value:number)=>new Float32Array(frames).fill(value)
const pair=()=>[plane(.125),plane(-.25)]
const context=():ArrangementContext=>({state:{doc:blank(),media:new Map()},budget:PROJECT_LIMIT,frame:0,commit:vi.fn()})
const newSignal=()=>new AbortController().signal

it('budgets each shared stereo source once and preserves starter gestures',()=>{
  const c=context()
  for(const [starter,entry] of Object.entries(starters)){
    const stereo=[2,12,13,14,16,17,18].includes(entry.studio?.model??0)
    const pattern={...grand,voice:entry.voice,starter}
    if(pattern.voice==='drums'){
      delete pattern.controls
      pattern.notes=[{...note,pitch:36,length:1}]
    }
    expect(stereoPattern(pattern),starter).toBe(stereo)
    const plan=patternGroup(c,[pattern,pattern])
    expect(plan.sources.size).toBe(1)
    expect(plan.bytes).toBe(frames*(stereo?8:4))
    expect(plan.lanes[0].segments[0].pattern.controls).toEqual(pattern.controls)
  }
  expect(()=>repeatPattern({...c,budget:frames*8-1},grand,2)).toThrow(/space/)
  expect(repeatPattern({...c,budget:frames*8},grand,2).bytes).toBe(frames*8)
})

it('replaces one trimmed mono print with stereo and back without rewriting a sibling or dry rack',async()=>{
  const {state}=context()
  const prior=materialize(state,0,'Piano',[plane(.25)],grand)
  const track=prior.doc.tracks[0],clip=track.clips[0]
  clip.offset=9
  clip.length-=15
  track.clips.push({...clip,id:'sibling',start:frames})
  const stereo=materialize(prior,0,'Grand',pair(),grand,clip.id)
  const [part,other]=stereo.doc.tracks[0].clips
  expect(part).toMatchObject({offset:9,length:clip.length})
  expect(other.asset).toBe(clip.asset)
  expect(stereo.media.get(other.asset)).toBe(prior.media.get(clip.asset))
  const wet=printRack(stereo,part,pair().map(p=>p.slice(0,part.length)),{version:1,rack:{...rackDefaults,bass:4}})
  const reopened=await unpack(await archiveAsync(wet.doc,wet.media))
  const dry=restoreDry(reopened,reopened.doc.tracks[0].clips[0])
  const restored=dry.doc.tracks[0].clips[0]
  expect(restored.pattern).toEqual(grand)
  expect((await region(dry,restored)).map(p=>[p.length,p[0]])).toEqual([[clip.length,.125],[clip.length,-.25]])
  const keys={...emptyPattern(),notes:[note]}
  const mono=materialize(dry,0,'Keys',[plane(.375)],keys,restored.id)
  validate(mono.doc,mono.media)
  expect(mono.doc.tracks[0].clips[0]).toMatchObject({pattern:keys,offset:9,length:clip.length})
  expect([...mono.media.values()].map(channelsOf)).toEqual([1,1])
  expect(state.doc.tracks).toHaveLength(0)
})

it('rejects incomplete right planes even when a trimmed region still fits',async()=>{
  const c=context()
  const next=materialize(c.state,0,'Grand',pair(),grand)
  const clip=next.doc.tracks[0].clips[0]
  clip.length=5
  const short=[plane(.125),new Float32Array(frames-1)]
  for(const source of [short,diskCopy(short)]){
    next.media.set(clip.asset,source)
    expect(()=>validate(next.doc,next.media)).toThrow()
  }
  expect(()=>materialize(c.state,0,'Grand',short,grand)).toThrow(/Incomplete/)
  expect(()=>materialize(c.state,0,'Keys',pair(),emptyPattern())).toThrow(/Incomplete/)
  const plan=repeatPattern(c,grand,1)
  for(const sound of [short,[plane(0)],[],Array<Float32Array>(2)]){
    await expect(materializeSequence(c,plan,async()=>sound,newSignal(),vi.fn())).rejects.toThrow(/Incomplete/)
  }
  expect(c.state.media.size).toBe(0)
})

it('requests full-width repeats from the worker, preserves split kit channels and rejects stale mono replies',async()=>{
  const c=context()
  const kit:Pattern={...emptyPattern(),starter:'Acoustic kit',voice:'drums',
    notes:[36,46,42].map((pitch,step)=>({...note,pitch,step,length:1}))}
  const plan=repeatPattern(c,kit,3,true)
  expect(plan.bytes).toBe(frames*8*2)
  let respond:()=>Sound|Float32Array=pair
  const sent=vi.fn(),terminate=vi.fn()
  class StubWorker {
    onmessage?: (event:{data:Sound|Float32Array})=>void
    postMessage(job:unknown){sent(job);queueMicrotask(()=>this.onmessage?.({data:respond()}))}
    terminate=terminate
  }
  vi.stubGlobal('Worker',StubWorker)
  try{
    const {snapshot:{doc,media}}=await renderSequence(c,plan,newSignal(),vi.fn())
    expect(sent.mock.calls.map(([job])=>job)).toEqual([...plan.sources.values()].map(pattern=>({pattern,channels:true})))
    expect(storageBytes(media)).toBe(plan.bytes)
    expect(doc.tracks).toHaveLength(2)
    for(const track of doc.tracks){
      const ids=track.clips.map(clip=>clip.asset)
      expect(ids).toHaveLength(3)
      expect(new Set(ids).size).toBe(1)
      const planes=await readFrames(media.get(ids[0])!,frames-1,1)
      expect(planes.map(p=>p[0])).toEqual([.125,-.25])
    }
    respond=()=>plane(0)
    await expect(renderSequence(c,plan,newSignal(),vi.fn())).rejects.toThrow(/Incomplete/)
    expect(terminate).toHaveBeenCalledTimes(2)
  }finally{vi.unstubAllGlobals()}
})
