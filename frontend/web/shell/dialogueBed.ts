import {retain} from '../editing'
import {levelFor} from '../clipLevel'
import {BYTE_LIMIT,RATE,channelsOf,isDisk,ramBytes,readFrames,type DiskSound,type Media,type Session,type Sound} from '../session'
import {PageMixer} from '../stream/render'
import {reviewedClip,takeWindow,type Cue} from './cues'
import {previewLimit} from './dialogueReview'

export interface BackingJob {wasm:WebAssembly.Module;doc:Session;media:Media;cueId:string;clipId:string}
export interface BackingPreview {sound:Sound;other:Sound}

// Keep the full routing graph. On layered inserts an earlier overlapping
// pair can select the sum-before-insert path even outside this cue.
export function backingWindow(doc:Session,media:Media,cue:Cue){
  if(!doc.cues?.includes(cue)||cue.to-cue.from>previewLimit)throw Error('Review this approved cue again.')
  const start=Math.max(0,cue.from-2*RATE)
  const tracks=doc.tracks.map(t=>{
    if(t.id===doc.desktop?.trackId)return t
    const clips=t.clips.filter(c=>c.start<cue.to&&c.start+c.length>start)
    return t.layers&&t.inserts&&clips.length?t:{...t,clips}
  })
  return retain({...doc,tracks,cues:[cue]},media)
}

// Keep disk media as Blob handles. A structured clone of a Float32Array
// subarray can copy its entire underlying buffer, well beyond the visible PCM.
export async function backingSources(media:Media,signal:AbortSignal){
  if(ramBytes(media)>BYTE_LIMIT)throw Error('Too much resident audio to check this passage.')
  const cache=new Map<Sound,DiskSound>()
  const planes:Media=new Map()
  let copied=0
  for(const [id,source] of media){
    signal.throwIfAborted()
    if(isDisk(source))planes.set(id,source)
    else{
      let disk=cache.get(source)
      if(!disk){
        const channels:Blob[]=[]
        for(const channel of source){
          const parts:Blob[]=[]
          for(let at=0;at<channel.length;at+=262144){
            const part=channel.subarray(at,at+262144)
            parts.push(new Blob([part.buffer instanceof ArrayBuffer?part as Float32Array<ArrayBuffer>:part.slice()]))
            copied+=part.byteLength
            if(copied>=4*1024*1024){
              copied=0
              await new Promise<void>(resolve=>setTimeout(resolve,0))
              signal.throwIfAborted()
            }
          }
          channels.push(new Blob(parts))
        }
        disk={kind:'pcm-f32',frames:source[0].length,planes:channels}
        cache.set(source,disk)
      }
      planes.set(id,disk)
    }
  }
  signal.throwIfAborted()
  return planes
}

// The bed follows project automation, sends and mastering. Silence every
// occurrence of the reviewed asset before adding the raw overlap exactly once.
// No track allocation, mixer changes or recording playback outside the cue.
export async function renderBacking({wasm,doc,media,cueId,clipId}:BackingJob):Promise<BackingPreview>{
  const cue=doc.cues?.find(item=>item.id===cueId)
  const selected=cue&&reviewedClip(cue,doc)
  const voice=selected&&media.get(selected.asset)
  if(!cue||!selected||selected.id!==clipId||!voice||![1,2].includes(channelsOf(voice)))
    throw Error('Review the approved source again.')
  const length=cue.to-cue.from
  if(!Number.isSafeInteger(length)||length<1||length>previewLimit)throw Error('Choose a line up to 20 seconds.')
  if(doc.masterMuted)throw Error('Unmute the master before checking the backing.')
  const tracks=doc.tracks.map(track=>({...track,clips:track.clips.map(c=>
    c.asset===selected.asset||media.get(c.asset)===voice?{...c,level:{...levelFor(c),muted:true}}:c)}))
  const mixer=new PageMixer(wasm,{doc:{...doc,tracks},media})
  const other=[new Float32Array(length),new Float32Array(length)]
  let peak=0
  // Give time-dependent treatments the same two-second lead as master preview.
  for(let at=Math.max(0,cue.from-2*RATE);at<cue.to;){
    const {left,right}=await mixer.page(at,cue.to)
    const skip=Math.max(0,cue.from-at)
    if(skip<left.length){
      other[0].set(left.subarray(skip),at+skip-cue.from)
      other[1].set(right.subarray(skip),at+skip-cue.from)
      for(let i=skip;i<left.length;i++)peak=Math.max(peak,Math.abs(left[i]),Math.abs(right[i]))
    }
    at+=left.length
  }
  if(!peak)throw Error('No audible backing remains in this cue after removing copies of that recording.')
  const sound=other.map(channel=>channel.slice())
  const {start,from,to}=takeWindow(cue,selected)
  for(let at=from;at<to;){
    const count=Math.min(16384,to-at)
    const pcm=await readFrames(voice,start+(at-from),count)
    for(let ch=0;ch<2;ch++){
      const raw=pcm[ch]??pcm[0]
      if(raw.length!==count)throw Error('Incomplete voice recording.')
      for(let i=0;i<count;i++){
        const frame=at-cue.from+i
        sound[ch][frame]+=raw[i]
        peak=Math.max(peak,Math.abs(sound[ch][frame]))
      }
    }
    at+=count
  }
  if(!Number.isFinite(peak))throw Error('Invalid voice or backing samples.')
  const gain=.35/Math.max(1,peak)
  for(const channel of [...sound,...other])
    for(let i=0;i<length;i++)channel[i]*=gain
  return {sound,other}
}
