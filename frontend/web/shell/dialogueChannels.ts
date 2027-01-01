import {addTake,channelsOf,FRAME_LIMIT,framesOf,isDisk,PROJECT_LIMIT,RATE,storageBytes,TRACK_LIMIT,uid,validate,
  type Clip,type DiskSound,type Media,type Session,type Source} from '../session'
import {locked} from './clipPolicy'
import type {Cue} from './cues'

export interface StereoMapping {first:string;second:string;clip:string;anchor:number;channel:0|1}

export function partnerOf(first:Cue,other:Cue){
  return !!(first.line && other.line && first.id!==other.id && first.line.speaker!==other.line.speaker &&
    first.from<other.to && other.from<first.to)
}
function eligible(clip:Clip,source?:Source){
  return !!(source && channelsOf(source)===2 && !locked(clip) && !clip.pattern)
}
export function stereoSources(doc:Session,media:Media){
  return doc.tracks.flatMap(t=>t.id===doc.desktop?.trackId?[]:t.clips.filter(c=>eligible(c,media.get(c.asset))))
}

// Match the native dubbing tool's retained stereo window. A custom anchor
// realigns the retained clip start without exposing trimmed-away audio.
export function planStereo(doc:Session,media:Media,mapping:StereoMapping){
  const {clip:id,anchor,channel}=mapping
  const first=doc.cues?.find(c=>c.id===mapping.first)
  const second=doc.cues?.find(c=>c.id===mapping.second)
  if(!first||!second||!partnerOf(first,second))throw Error('Choose overlapping cues with two different speakers.')
  if(!Number.isSafeInteger(anchor)||anchor<0||anchor>=FRAME_LIMIT||!(channel===0||channel===1))
    throw Error('Check the stereo clip start and microphone assignment.')
  const clip=stereoSources(doc,media).find(c=>c.id===id)
  if(!clip)throw Error('Choose an unlocked stereo recording outside the desktop reference.')
  const source=media.get(clip.asset)!
  const rows=[first,second].map((cue,i)=>{
    const length=cue.to-cue.from, offset=clip.offset+cue.from-anchor
    if(length<RATE/2||length>RATE*20||offset<clip.offset||offset+length>clip.offset+clip.length||
      offset+length>framesOf(source))
      throw Error('Both full lines must fit the stereo clip. Check its start and use 0.5–20 seconds per cue.')
    const side=i?1-channel:channel
    const name=( (side?'R':'L')+' · '+(doc.cues!.indexOf(cue)+1)+' · '+cue.line!.speaker ).slice(0,80)
    return {cue,side,offset,length,name}
  })
  if(doc.tracks.length+rows.length>TRACK_LIMIT || doc.tracks.reduce((n,t)=>n+t.clips.length,0)+rows.length>512)
    throw Error('Leave room for two tracks and two clips.')
  if(storageBytes(media)+rows.reduce((n,row)=>n+row.length*4,0)>PROJECT_LIMIT)
    throw Error('These takes would exceed 1 GiB of project audio.')
  return {rows,doc,media,clip,source,mapping}
}
export type StereoPlan=ReturnType<typeof planStereo>

// Only slice the assigned microphone for the approved source interval.
// On Blob-backed sessions this reuses storage without reading the other side.
export function micSource(plan:StereoPlan,index:number):DiskSound{
  const {source,rows}=plan
  const {length,offset,side}=rows[index]
  const plane=isDisk(source)?source.planes[side].slice(4*offset,4*(offset+length)):
    new Blob([source[side].slice(offset,offset+length)])
  return {kind:'pcm-f32',frames:length,planes:[plane]}
}

// Audition only. Leave candidate PCM at the exact retained level.
export function micPreviewGain(audio:Float32Array){
  let peak=1
  for(let i=0;i<audio.length;i++)peak=Math.max(peak,Math.abs(audio[i]))
  if(!Number.isFinite(peak))throw Error('Invalid microphone audio.')
  return .35/peak
}

export function createStereoTakes(doc:Session,media:Media,plan:StereoPlan,confirmed:boolean){
  if(!confirmed)throw Error('Confirm each channel contains only its assigned speaker.')
  if(doc!==plan.doc || media!==plan.media || media.get(plan.clip.asset)!==plan.source)
    throw Error('The project or stereo source changed. Review both microphone assignments again.')
  const next=new Map(media),ids:string[]=[],groupId=uid()
  let result=doc
  for(const [i,row] of plan.rows.entries()){
    const asset=uid()
    next.set(asset,micSource(plan,i))
    result=addTake(result,asset,row.name,row.cue.from,row.length)
    const track=result.tracks[result.tracks.length-1]
    track.muted=true
    track.clips[0].groupId=groupId
    ids.push(track.clips[0].id)
  }
  validate(result,next)
  return {doc:result,media:next,ids}
}
