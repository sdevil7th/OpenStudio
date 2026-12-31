import {readFileSync} from 'node:fs'
import {expect,it} from 'vitest'
import {archiveAsync,unpack} from '../archive'
import {blank,readFrames} from '../session'
import {materializeSequence} from './arrange'
import {stereoPattern} from './pattern'
import {VoiceBank} from './render'
import {planStarter,starterEntries} from './sessionStarters'
import {starters as stock} from './starters'

const bank=new VoiceBank(new WebAssembly.Module(readFileSync(new URL('./voices.wasm',import.meta.url))))
const context={state:{doc:blank(),media:new Map()},budget:67108864,frame:0,commit:async()=>{}}
it('matches all stock sound labels and three sessions',()=>{
  expect(starterEntries.filter(e=>e.kind==='session')).toHaveLength(3)
  expect(starterEntries.filter(e=>e.kind==='sound').map(e=>e.name)).toEqual(Object.keys(stock))
})
it.each(starterEntries)('renders, saves and reopens $name with the same notes and no original project changes',async entry=>{
  const plan=planStarter(context,entry)
  const {snapshot}=await materializeSequence(context,plan,async p=>bank.renderChannels(p),new AbortController().signal,()=>{})
  const {doc,media}=await unpack(await archiveAsync(snapshot.doc,snapshot.media))
  expect(doc.tempo).toBe(entry.tempo)
  expect(doc.tracks).toHaveLength(entry.sounds.length)
  for(const [index,track] of doc.tracks.entries()){
    const clip=track.clips[0]
    expect(clip.pattern).toEqual(plan.lanes[index].segments[0].pattern)
    expect(clip.pattern!.notes.length).toBeGreaterThan(0)
    expect(clip.pattern!.starter).toBe(track.name)
    expect(clip.start).toBe(0)
    expect(track.volume).toBeCloseTo(10**(-5/20))
    const pcm=await readFrames(media.get(clip.asset)!,0,clip.length)
    const before=await readFrames(snapshot.media.get(clip.asset)!,0,clip.length)
    expect(pcm).toHaveLength(stereoPattern(clip.pattern!)?2:1)
    for(const [channel,plane] of pcm.entries()){
      expect(plane.some(Boolean)&&plane.every(Number.isFinite)).toBe(true)
      expect(Buffer.from(plane.buffer).equals(Buffer.from(before[channel].buffer))).toBe(true)
    }
    if(pcm.length===2)expect(pcm[0].some((x,i)=>x!==pcm[1][i])).toBe(true)
  }
  expect(context.state.doc.tracks).toEqual([])
  expect(context.state.media.size).toBe(0)
})
it('preserves an existing tempo and rejects changes inside a part, missing space and cancelled renders',async()=>{
  const entry=starterEntries[0]
  const state={...context.state,doc:{...blank(),tempo:93}}
  const plan=planStarter({...context,state},entry)
  expect(plan.tempo).toBe(93)
  expect(()=>planStarter({...context,budget:1},entry)).toThrow(/space/)
  expect(()=>planStarter({...context,state:{...state,doc:{...state.doc,tempoMarkers:[{frame:48000,tempo:100,id:'X'}]}}},entry)).toThrow(/tempo/)
  const controller=new AbortController()
  controller.abort()
  await expect(materializeSequence(context,plan,async()=>{throw Error('must not render')},controller.signal,()=>{})).rejects.toHaveProperty('name','AbortError')
})
