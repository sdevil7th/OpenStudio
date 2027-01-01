import {readFileSync} from 'node:fs'
import {it,expect} from 'vitest'
import {addTake,blank,diskCopy,PROJECT_LIMIT,storageBytes,type Media} from '../session'
import {groups} from '../groups'
import {chooseTake,takePeers} from '../shell/takes'
import {PageMixer} from '../stream/render'
import {archiveAsync,unpack} from '../archive'
import {installTrackPrint,planTrackPrint,renderTrackPrint} from './freeze'

const wasm=new WebAssembly.Module(readFileSync(new URL('../mixer.wasm',import.meta.url)))
function session(){
  const doc=addTake(blank(),'source','Drums',1200,19700)
  const track=doc.tracks[0]
  const left=Float32Array.from({length:38000},(_,i)=>.25*Math.sin(i*.03))
  const media:Media=new Map([['source',diskCopy([left,left.map(x=>-.5*x)])]])
  const clip=track.clips[0]
  clip.offset=79
  clip.level={muted:false,gain:.6,fadeIn:200,fadeOut:200,skip:0,span:19700}
  track.layers=true
  track.clips.push({...clip,id:'layer',start:13500,offset:303},{...clip,id:'gap',start:38000})
  track.phase=true
  track.volume=.73
  track.pan=-.24
  track.inserts={width:1.22,drive:.18,bypass:false,mix:.65}
  track.automation=[{frame:2000,gain:.4},{frame:19000,gain:.74}]
  track.sends=[{bus:0,muted:false,pre:true,gain:.32,pan:.45}]
  doc.buses=groups(doc)
  doc.buses[0].gain=.55
  doc.master=.8
  return {doc,media,track}
}
for(const mode of ['freeze','consolidate'] as const) it(mode+' preserves routing and automation through ZIP recall and take switch',async()=>{
  const {doc,media,track}=session()
  const old=structuredClone(doc)
  const state={doc,media}
  const plan=planTrackPrint(state,track,mode,PROJECT_LIMIT)
  const progress:number[]=[]
  const pcm=await renderTrackPrint(wasm,plan,n=>progress.push(n))
  expect(progress.at(-1)).toBe(100)
  const saved=installTrackPrint(state,track,mode,PROJECT_LIMIT,pcm)
  expect(doc).toEqual(old)
  expect(saved.track.clips[0]).toMatchObject({start:1200,length:56500,offset:0})
  expect(saved.track.inserts).toEqual(mode==='freeze'?undefined:track.inserts)
  expect(saved.doc.tracks[0].muted).toBe(true)
  const opened=await unpack(await archiveAsync(saved.doc,saved.media))
  const active=opened.doc.tracks[1]
  const peers=takePeers(opened.doc,active)
  const returned=chooseTake(opened.doc,active,new Set(peers.map(t=>t.id)),peers[0])
  const mixer=new PageMixer(wasm,state)
  const printed=new PageMixer(wasm,opened)
  const restored=new PageMixer(wasm,{doc:returned,media:opened.media})
  let delta=0
  for(let first=0;first<57700;){
    const ref=await mixer.page(first,57700)
    const copy=await printed.page(first,57700)
    const prior=await restored.page(first,57700)
    for(const ch of ['left','right'] as const){
      expect(prior[ch].every((v,i)=>v===ref[ch][i])).toBe(true)
      for(let i=0;i<ref[ch].length;i++) delta=Math.max(delta,Math.abs(ref[ch][i]-copy[ch][i]))
    }
    first+=ref.left.length
  }
  expect(delta).toBeLessThan(1e-6)
})
it('stops before allocating a print with no room and refuses an incomplete result',()=>{
  const state=session()
  const {track,media}=state
  expect(()=>planTrackPrint(state,track,'freeze',storageBytes(media))).toThrow(/storage/)
  expect(()=>installTrackPrint(state,track,'freeze',PROJECT_LIMIT,diskCopy([new Float32Array(4)]))).toThrow(/Incomplete/)
  track.muted=true
  expect(()=>planTrackPrint(state,track,'freeze',PROJECT_LIMIT)).toThrow(/only active/)
})
