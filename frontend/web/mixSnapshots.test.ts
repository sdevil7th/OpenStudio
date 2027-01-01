import { readFileSync } from 'node:fs'
import { expect, it } from 'vitest'
import {defaultTone} from './render/tone'
import {preset} from '../src/utils/masterFinish'
import { beforeBalance, captureMix, recallMix, checkSnapshots } from './mixSnapshots'
import { archive, unpack } from './archive'
import { addTake, blank, diskCopy, validate, type Media } from './session'
import { mixdown } from './mix'
import { PageMixer, renderWav } from './stream/render'
import { wav } from './wav'

const wasm = new WebAssembly.Module(readFileSync(new URL('./mixer.wasm', import.meta.url)))
function fixture() {
  const audio = [new Float32Array(16).fill(.5), new Float32Array(16).fill(.25)]
  const doc = addTake(blank(),'a','Input',0,16)
  doc.tracks[0].panLine = [{ frame:1,gain:-1 },{ frame:3,gain:1 }]
  return { doc, audio, media:new Map([['a',audio]]) }
}
it('mixes gain and balance envelopes, polarity, bypass, master mono and mute at absolute frames', () => {
  const {doc,media} = fixture()
  const track=doc.tracks[0]
  track.automation=[{frame:0,gain:.5}]
  const stereo = () => mixdown(wasm,doc,media).map(a=>[...a.slice(0,4)])
  expect(stereo()).toEqual([[.25,.25,.25,0],[0,0,.125,.125]])
  track.phase=true
  track.bypassAutomation=true
  expect(stereo()).toEqual([Array(4).fill(-.5),Array(4).fill(-.25)])
  doc.masterMono=true
  expect(stereo()).toEqual([Array(4).fill(-.375),Array(4).fill(-.375)])
  doc.masterMuted=true
  expect(stereo()).toEqual([Array(4).fill(0),Array(4).fill(0)])
})
it('renders identical samples across streaming seek, offline WAV and project reload', async () => {
  const { doc, audio,media }=fixture()
  const disk:Media=new Map([['a',diskCopy(audio)]])
  doc.masterMono = true
  doc.tracks[0].phase = true
  const next = captureMix(doc,'Vocal')
  const expected=mixdown(wasm,next,media)
  const page=await new PageMixer(wasm,{doc:next,media:disk}).page(1,12)
  expect(page.left).toEqual(expected[0].slice(1,12))
  expect(page.right).toEqual(expected[1].slice(1,12))
  const write=await renderWav(wasm,{doc:next,media:disk})
  expect(new Uint8Array(await write.arrayBuffer())).toEqual(new Uint8Array(wav(expected)))
  const opened=await unpack(archive(next,media))
  expect(opened.doc.snapshots).toEqual(next.snapshots)
  expect(mixdown(wasm,opened.doc,opened.media)).toEqual(expected)
})
it('recalls by ID after rearrangement, keeps edits and excludes deleted or new tracks', () => {
  const {doc}=fixture()
  const saved=captureMix(addTake(doc,'b','Bass',0,4),'A')
  const added=addTake(saved,'c','Guitar',0,8).tracks[2]
  const updated={...saved,tracks:[added,{...saved.tracks[0],volume:.2,muted:true,name:'Edited'}]}
  const next=recallMix(updated,saved.snapshots![0])
  expect(next.tracks).toHaveLength(2)
  expect(next.tracks[0]).toBe(added)
  expect(next.tracks[1]).toMatchObject({name:'Edited',volume:1,muted:false})
  expect(updated.tracks[1].volume).toBe(.2)
})
it('rejects malformed snapshots, invalid automation, duplicate names and overflowing banks', () => {
  const {doc,media}=fixture()
  const saved=captureMix(doc,'A')
  const first=saved.snapshots![0]
  expect(()=>checkSnapshots([{...first,tracks:[...first.tracks,...first.tracks]}])).toThrow()
  expect(()=>checkSnapshots([{...first,master:Infinity}])).toThrow()
  expect(()=>captureMix(saved,' A ')).toThrow()
  expect(()=>checkSnapshots(Array.from({length:9},(_,i)=>({...first,name:String(i)})))).toThrow()
  doc.tracks[0].panLine!.reverse()
  expect(()=>validate(doc,media)).toThrow(/balance/)
})

it('restores the previous finish with its faders after ZIP reload and never replaces a full shelf',async()=>{
  const {doc,media}=fixture()
  doc.tone={...defaultTone,finish:preset('Fire')}
  let saved=beforeBalance(captureMix(doc,'Before balance 1'))
  expect(saved.snapshots?.[1].name).toBe('Before balance 2')
  const reopened=(await unpack(archive(saved,media))).doc
  const updated={...reopened,tone:undefined,tracks:reopened.tracks.map(t=>({...t,volume:.1}))}
  const original=recallMix(updated,reopened.snapshots![1])
  expect(original.tone).toEqual(doc.tone)
  expect(original.tracks[0].volume).toBe(doc.tracks[0].volume)
  for(let i=0;i<6;i++) saved=beforeBalance(saved)
  expect(beforeBalance(saved)).toBe(saved)
})
