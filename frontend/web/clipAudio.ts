import {
  addTake, channelsOf, findClip, PROJECT_LIMIT, RATE, readFrames, storageBytes, TRACK_LIMIT,
  uid, type Clip, type DiskSound, type Source,
} from './session'
import { independent, protectSource } from './shell/clipPolicy'
import { levelFor, rampAt, setLevel, sliceClip } from './clipLevel'
import type { Snapshot } from './library'

export type ClipTask = { signal?: AbortSignal; progress?(percent:number):void }
const windowFrames = RATE * 4
const maxCuts = 256

function editable(state: Snapshot, id: string) {
  const { doc, media } = state
  const clip = findClip(doc,id)
  if (!clip) throw Error('Select an editable clip.')
  if (doc.desktop && doc.tracks[0].clips.includes(clip)) throw Error('The desktop print is locked.')
  if (clip.locked) throw Error('Unlock this clip before editing it.')
  const source = media.get(clip.asset)
  if (!source) throw Error('The clip audio is unavailable.')
  return { clip, source }
}

async function* windows(source:Source, clip:Clip, task:ClipTask, reverse=false) {
  for (let offset=0; offset<clip.length; offset+=windowFrames) {
    task.signal?.throwIfAborted()
    const length = Math.min(windowFrames,clip.length-offset)
    const from = reverse ? clip.length-offset-length : offset
    const pcm = await readFrames(source,clip.offset+from,length)
    task.signal?.throwIfAborted()
    yield { pcm, offset, length }
    task.progress?.(Math.round((offset+length)*100/clip.length))
    if (offset+length<clip.length) await new Promise(resolve=>setTimeout(resolve,0))
  }
  task.signal?.throwIfAborted()
}

// Print only the selected slice. Preserve the existing channel, routing and clip
// identity. The muted safety track carries the original slice, rack and pattern.
async function print(state:Snapshot,id:string,reverse:boolean,gain:number,budget:number,task:ClipTask):Promise<Snapshot> {
  const { clip, source } = editable(state,id)
  const { doc, media } = state
  if (doc.tracks.length>=TRACK_LIMIT) throw Error('Free one track to keep the original clip.')
  if (storageBytes(media)+clip.length*channelsOf(source)*4 > Math.min(budget,PROJECT_LIMIT))
    throw Error('Insufficient project space to keep both the original and the new audio.')
  const parts: Blob[][] = Array.from({length:channelsOf(source)},()=>[])
  for await (const { pcm } of windows(source,clip,task,reverse)) {
    pcm.forEach((samples,c)=>{
      if (reverse) samples.reverse()
      else for (let i=0;i<samples.length;i++) {
        samples[i]*=gain
        if (!Number.isFinite(samples[i])) throw Error('This target exceeds the audio range.')
      }
      // readFrames always returns a private copy, including for in-memory sources.
      parts[c].push(new Blob([samples as Float32Array<ArrayBuffer>]))
    })
  }
  const sound: DiskSound = {kind:'pcm-f32',frames:clip.length,planes:parts.map(p=>new Blob(p))}
  const asset = uid()
  const output:Clip = {...(clip.groupId && {groupId:clip.groupId}),id:clip.id,name:clip.name,start:clip.start,offset:0,length:clip.length,asset}
  if (clip.level) output.level = reverse ? clip.level : {...clip.level,gain:1}
  const tracks = doc.tracks.map(t=>t.clips.includes(clip)
    ? {...t,clips:t.clips.map(c=>c===clip ? output : c)} : t)
  const backup = addTake(doc,clip.asset,('Original · '+clip.name).slice(0,100),clip.start,clip.length).tracks.at(-1)!
  tracks.push({...backup, muted:true, clips:[{...independent(clip),id:uid()}]})
  return {doc:{...doc,tracks},media:new Map(media).set(asset,sound)}
}

export function reverseAudio(state:Snapshot,id:string,budget:number,task:ClipTask={}) {
  return print(state,id,true,1,budget,task)
}

// Measure the linked stereo sample peak through both fades, before channel
// gain, automation, mute and master. Use ordinary nondestructive clip gain
// whenever possible. An unusually quiet clip needs a separate float print.
export async function normalizeAudio(state:Snapshot,id:string,targetDb:number,budget:number,task:ClipTask={}):Promise<Snapshot> {
  if (!Number.isFinite(targetDb) || targetDb< -24 || targetDb>0) throw Error('Choose a target from −24 to 0 dBFS.')
  const {clip,source} = editable(state,id)
  const level = levelFor(clip)
  let peak = 0
  const scan = {...task, progress:(n:number)=>task.progress?.(Math.round(n/2))}
  for await (const {pcm,offset,length} of windows(source,clip,scan)) {
    for (let i=0;i<length;i++) {
      const sample = Math.max(Math.abs(pcm[0][i]),Math.abs(pcm[1]?.[i] ?? 0))
      peak = Math.max(peak,sample*rampAt(level,offset+i))
    }
  }
  if (!Number.isFinite(peak) || peak<=0) throw Error('No measurable audio peak. Check the clip and its fades.')
  const gain = (10**(targetDb/20))/peak
  if (gain<=2) {
    task.progress?.(100)
    return {...state, doc:setLevel(state.doc,clip,clip.name,{...level,gain})}
  }
  return print(state,id,false,gain,budget,{...task, progress:n=>task.progress?.(50+Math.round(n/2))})
}

// A 5 ms linked peak envelope follows the strongest channel, with a decaying
// release to suppress duplicate detections on sustained notes. Cuts are at
// sample crossings, not at the envelope or PCM window boundaries.
export async function detectTransients(
  state:Snapshot,id:string,thresholdDb:number,spacingMs:number,task:ClipTask={}
):Promise<number[]> {
  if (!Number.isFinite(thresholdDb) || thresholdDb < -72 || thresholdDb>0 ||
      !Number.isFinite(spacingMs) || spacingMs<10 || spacingMs>1000)
    throw Error('Use a threshold from −72 to 0 dBFS and spacing from 10 to 1000 ms.')
  const {clip,source} = editable(state,id)
  const threshold = 10**(thresholdDb/20)
  const spacing = Math.round(spacingMs*RATE/1000)
  const hop = RATE/200
  const cuts:number[] = []
  let envelope=0, last=-spacing
  for await (const {pcm,offset,length} of windows(source,clip,task)) {
    for (let pos=0;pos<length;pos+=hop) {
      const gate = Math.max(threshold,2.5*envelope)
      let peak=0, hit=-1
      const until = Math.min(length,pos+hop)
      for (let i=pos;i<until;i++) {
        const amp = Math.max(Math.abs(pcm[0][i]), Math.abs(pcm[1]?.[i] ?? 0))
        if (hit<0 && amp>=gate) hit=offset+i
        peak=Math.max(peak,amp)
      }
      envelope=Math.max(peak,envelope*0.8)
      if (hit<0 || hit-last<spacing) continue
      last=hit
      if (hit<hop || clip.length-hit<hop) continue
      cuts.push(hit)
      if (cuts.length>maxCuts) throw Error('More than 256 onsets. Increase the threshold or spacing, or shorten the clip.')
    }
  }
  return cuts
}

export function splitAtTransients(state:Snapshot,id:string,cuts:readonly number[]):Snapshot {
  const {clip} = editable(state,id)
  if (!cuts.length || cuts.length>maxCuts) throw Error('Find between 1 and 256 transients before splitting.')
  protectSource(state.doc,id)
  const slices: Clip[] = []
  let start=0
  for (const end of [...cuts,clip.length]) {
    if (!Number.isSafeInteger(end) || end<=start || end>clip.length) throw Error('Invalid transient position.')
    const slice = sliceClip(clip,start,end-start)
    if (start) slice.id=uid()
    slices.push(slice)
    start=end
  }
  const tracks=state.doc.tracks.map(t=>t.clips.includes(clip)
    ? {...t,clips:t.clips.flatMap(c=>c===clip ? slices : [c]).sort((a,b)=>a.start-b.start)} : t)
  return {...state, doc:{...state.doc,tracks}}
}
