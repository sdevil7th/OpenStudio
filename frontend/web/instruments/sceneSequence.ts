import { addTake, bounded, channelsOf, FRAME_LIMIT, PROJECT_LIMIT, RATE, storageBytes, TRACK_LIMIT, uid, validate, type Session } from '../session'
import { tempoMap } from '../metronome/tempoMap'
import { barCount, barStart, meterMap } from '../metronome/meterMap'
import type { Snapshot } from '../library'
import { checkBank, hits, samplePlan, type Pad, type PadBank } from './padBank'

export interface Launch {scene:number;bars:number}

export type Follow='repeat'|'next'|'previous'
// Expand follow actions to visible, editable launches. Changing a pad later
// cannot silently redirect an already queued performance to a different row.
export function followSteps(bank:PadBank,scene:number,bars:number,count:number,follow:Follow):Launch[]{
  const rows=[1,2,3,4].filter(n=>bank.slice((n-1)*4,n*4).some(Boolean))
  const index=rows.indexOf(scene)
  if(index<0||!Number.isInteger(count)||count<1||count>16)throw Error('Choose a populated scene and 1–16 steps.')
  const step=follow==='repeat'?0:follow==='next'?1:-1
  return Array.from({length:count},(_,i)=>({scene:rows[(index+step*i+16*rows.length)%rows.length],bars}))
}

// The first launch starts on or after the cursor. Changes of meter begin a
// fresh bar, including short pickups. Recompute from conductor units on
// every boundary so fractional tempo changes never accumulate grid drift.
export function sceneSteps(doc:Session,start:number,launches:Launch[]) {
  if (!Number.isSafeInteger(start) || start<0 || start>=FRAME_LIMIT || !launches.length || launches.length>16)
    throw Error('Queue 1 to 16 scenes within 30 minutes.')
  const clock=tempoMap(doc.tempo??120,doc.tempoMarkers)
  const meters=meterMap(clock,doc.metronome,doc.meterMarkers)
  let bar=barCount(clock,meters,start)+1
  return launches.map(({scene,bars})=>{
    if (!Number.isInteger(scene) || scene<0 || scene>4 || !Number.isInteger(bars) || bars<1 || bars>16)
      throw Error('Choose Scene 1–4 or Rest for 1–16 bars.')
    const from=barStart(clock,meters,bar)
    const to=barStart(clock,meters,bar+bars)
    if (to>FRAME_LIMIT || to<=from) throw Error('The sequence would exceed 30 minutes.')
    const step={scene,bars,bar,from,to,firstBarFrames:barStart(clock,meters,bar+1)-from}
    bar+=bars
    return step
  })
}

export function transitionFrames(bank:PadBank,scene:number,next:number,frames:number){
  return scene && next && bank.slice((scene-1)*4,scene*4).some(p=>p?.loop)
    ? Math.min(Math.floor(frames/2),RATE/50):0
}

interface Window {from:number;end:number;fadeIn:number;fadeOut:number}
interface Lane {pad:Pad;windows:Window[]}

// Build at most 16 × 4 launch windows, never a row per loop cycle. First
// passes include the attack. Only subsequent cycles start at a loop marker.
export function planSequence(state:Snapshot,bank:PadBank,start:number,launches:Launch[],crossfade=false) {
  checkBank(bank)
  const steps=sceneSteps(state.doc,start,launches)
  if (!steps.at(-1)?.scene) throw Error('End with a scene. Use rests between launches.')
  const fades=steps.map(({scene,firstBarFrames},i)=>crossfade?
    transitionFrames(bank,steps[i-1]?.scene??0,scene,firstBarFrames):0)
  const lanes=new Map<number,Lane>()
  for(const [s,{scene,from,to}] of steps.entries()) {
    if(!scene) continue
    const base=(scene-1)*4
    if(!bank.slice(base,base+4).some(Boolean)) throw Error('Assign a pad to scene '+scene+'.')
    for(let i=base;i<base+4;i++) {
      const pad=bank[i]
      if(!pad) continue
      let lane=lanes.get(i)
      if(!lane){
        lane={pad,windows:[]}
        lanes.set(i,lane)
      }
      const fadeOut=pad.loop?fades[s+1]??0:0
      lane.windows.push({from,end:to+fadeOut,fadeIn:fades[s],fadeOut})
    }
  }
  if(state.doc.tracks.length+lanes.size>TRACK_LIMIT) throw Error('Leave one free track for each sounding pad.')
  const rows=[...lanes.values()]
  const sounds=samplePlan(state,rows.map(r=>r.pad))
  let clips=0,bytes=0
  for(const [i,{length,loopStart,source}] of sounds.entries()){
    bytes+=length*channelsOf(source)*4
    const {pad,windows}=rows[i]
    for(const {from,end} of windows){
      clips+=1+(pad.loop?Math.ceil(Math.max(0,end-from-length)/(length-loopStart)):0)
    }
  }
  if(clips+state.doc.tracks.reduce((n,t)=>n+t.clips.length,0)>512)
    throw Error('Too many repeats for 512 clips. Shorten the sequence or use longer samples.')
  if(bytes+storageBytes(state.media)>PROJECT_LIMIT)
    throw Error('This sequence would exceed 1 GiB of audio. Free space in the project first.')
  return {steps,rows,clips,bytes}
}

export function sequenceSummary(state:Snapshot,bank:PadBank,start:number,launches:Launch[],crossfade:boolean){
  if(!launches.length) return {}
  try {
    const {rows,clips}=planSequence(state,bank,start,launches,crossfade)
    return {text:rows.length+' new track'+(rows.length===1?'':'s')+' · '+clips+' clip'+(clips===1?'':'s')}
  } catch(e) {return {error:e instanceof Error?e.message:'Check the queued bars.'}}
}

export async function insertSequence(state:Snapshot,bank:PadBank,start:number,launches:Launch[],signal:AbortSignal,crossfade=false) {
  signal.throwIfAborted()
  const {rows}=planSequence(state,bank,start,launches,crossfade)
  let doc:Session={...state.doc,pads:bank}
  const media=new Map(state.media)
  const ids:string[]=[]
  for(const {pad,windows} of rows){
    const [hit]=await hits(state,[pad],signal)
    signal.throwIfAborted()
    const length=hit.sound[0].length
    const asset=uid()
    media.set(asset,bounded(hit.sound,media))
    doc=addTake(doc,asset,hit.name,windows[0].from,length)
    const lane=doc.tracks.at(-1)!,first=lane.clips[0]
    ids.push(first.id)
    for(const {from,end,fadeIn,fadeOut} of windows){
      for(let at=from;at<end;) {
        const offset=at===from?0:hit.loopStart??0
        const size=Math.min(length-offset,end-at)
        const clip=first.start===at?first:{...first,id:uid(),start:at,offset}
        clip.length=size
        // Every repeated clip runs on the same launch envelope. Never
        // restart a ramp at a short loop boundary or inherit the first one.
        if(fadeIn||fadeOut) clip.level={gain:1,muted:false,fadeIn,fadeOut,skip:at-from,span:end-from}
        else delete clip.level
        if(clip!==first) lane.clips.push(clip)
        at+=size
        if (!pad.loop) break
      }
    }
    if(crossfade){
      lane.clips.sort((a,b)=>a.start-b.start)
      if(lane.clips.some((clip,i,all)=>i>0 && clip.start<all[i-1].start+all[i-1].length)) lane.layers=true
    }
  }
  validate(doc,media)
  return {doc,media,ids}
}
