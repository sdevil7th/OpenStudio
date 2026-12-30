import {FRAME_LIMIT,RATE} from '../session'

interface Trim {from:number;to:number}
export interface PictureSegment {at:number;trim:Trim}
interface Placement {at:number;trim?:Trim;segments?:PictureSegment[];fingerprint?:string}
export interface PictureLink extends Placement {file:File;length?:number}
export interface LocalPicture extends Placement {name:string;size:number;modified:number}

export function validSegments(rows:readonly PictureSegment[],length:number) {
  if(!Array.isArray(rows)||rows.length<1||rows.length>32||!Number.isSafeInteger(length)||length<=0)return false
  let last=-FRAME_LIMIT
  for(const cut of rows){
    if(!cut||Object.keys(cut).length!==2||!validTrim(cut.trim,length)||
      !Number.isSafeInteger(cut.at)||Math.abs(cut.at)>FRAME_LIMIT||cut.at<last)return false
    last=cut.at+(cut.trim.to-cut.trim.from)
    if(!Number.isSafeInteger(last))return false
  }
  return true
}

function validPlacement(value:Placement){
  return value.segments===undefined
    ? value.fingerprint===undefined&&(value.trim===undefined||validTrim(value.trim))
    : value.trim===undefined&&typeof value.fingerprint==='string'&&/^[a-f0-9]{64}$/.test(value.fingerprint)&&
      validSegments(value.segments,Number.MAX_SAFE_INTEGER)&&value.segments.length>=2&&value.segments[0].at===value.at
}

export function validTrim(value:Trim,length=Number.MAX_SAFE_INTEGER){
  return !!value&&typeof value==='object'&&Object.keys(value).length===2&&Number.isSafeInteger(value.from)&&Number.isSafeInteger(value.to)&&
    value.from>=0&&value.from<value.to&&value.to<=length
}
export function sourceTrim(from:string,to:string,length:number){
  const trim={from:Math.round(Number(from)*RATE),to:Math.round(Number(to)*RATE)}
  if(!from.trim()||!to.trim()||!Number.isSafeInteger(length)||!validTrim(trim,length))
    throw Error('Set source in before source out, within the video duration.')
  return trim.from===0&&trim.to===length?undefined:trim
}
export function linkMetadata(link:PictureLink):LocalPicture{
  const {name,size,lastModified:modified}=link.file
  if(!validPlacement(link))throw Error('Check the picture cuts.')
  return {name,size,modified,at:link.at,...(link.trim&&{trim:link.trim}),
    ...(link.segments&&{segments:link.segments,fingerprint:link.fingerprint})}
}

function key(project:string){return 'openstudio.reference.v1.'+project}
export function remember(project:string,link?:PictureLink,review?:{expected:LocalPicture|undefined}){
  // A file picker or fingerprint read can outlive the link the user saw.
  // Never recreate a forgotten link or overwrite a newer timing decision.
  if(review&&JSON.stringify(recall(project))!==JSON.stringify(review.expected))return false
  if(!link)localStorage.removeItem(key(project))
  else localStorage.setItem(key(project),JSON.stringify(linkMetadata(link)))
  return true
}
// Closing a session-only reference is a no-op for device storage. A newer
// cut or different remembered file belongs to a separate editing decision.
export function unlinkPicture(project:string,open:PictureLink){
  if(localStorage.getItem(key(project))===null)return true
  return remember(project,undefined,{expected:linkMetadata(open)})
}
export function recall(project:string):LocalPicture|undefined{
  try{
    const ref:LocalPicture=JSON.parse(localStorage.getItem(key(project))??'null')
    if(ref&&validPlacement(ref)&&Number.isSafeInteger(ref.at)&&Math.abs(ref.at)<=FRAME_LIMIT&&
        typeof ref.name==='string'&&ref.name.length<=512&&ref.name.length&&
        Number.isSafeInteger(ref.modified)&&Number.isSafeInteger(ref.size)&&ref.size>0)return ref
  }catch{ /* Session-only playback remains possible without storage. */ }
}
export function matches(file:File,hint:LocalPicture){
  return hint.name===file.name && hint.size===file.size && hint.modified===file.lastModified
}
export function pictureOffset(value:string){
  const frame=Math.round(Number(value)*RATE)
  return checkStart(value.trim()?frame:NaN)
}

// These are alignment grids for a device-local muted reference. They do not
// assert a decoded frame index (in particular on variable-rate media).
export const pictureGrids=[
  ['23.976',24000,1001],['24',24,1],['25',25,1],['29.97',30000,1001],
  ['30',30,1],['50',50,1],['59.94',60000,1001],['60',60,1],
] as const

function checkStart(at:number){
  if(!Number.isSafeInteger(at)||Math.abs(at)>FRAME_LIMIT)
    throw Error('Use a start time from −1800 to 1800 seconds.')
  return at
}

export function pictureStep(anchor:number,count:number,grid:string){
  checkStart(anchor)
  const rate=pictureGrids.find(r=>r[0]===grid)
  if(!rate||!Number.isSafeInteger(count)||Math.abs(count)>60*3600)
    throw Error('Check the timing grid and picture start.')
  // Round only the total offset from the last typed or aligned start.
  return checkStart(anchor+Math.round(count*RATE*rate[2]/rate[1]))
}

export function alignPicture(playhead:number,source:string,length:number,trim?:Trim){
  const point=Math.round(Number(source)*RATE)
  const section=trim??{from:0,to:length}
  if(!Number.isSafeInteger(playhead)||playhead<0||playhead>FRAME_LIMIT||
    !Number.isSafeInteger(length)||!validTrim(section,length)||
    !source.trim()||!Number.isSafeInteger(point)||point<section.from||point>=section.to)
    throw Error('Choose a source time at or after the in point and before the out point.')
  return checkStart(playhead-(point-section.from))
}

// Follow the audio clock. Never steer playback from a video event. Avoid
// continuous decoder seeks while the decoder and project remain in step.
export function picturePosition(frame:number,at:number,duration:number,current:number,speed:number,trim?:Trim){
  const start=trim?trim.from/RATE:0
  const end=trim?Math.min(duration,trim.to/RATE):duration
  const elapsed=frame-at
  const position=Math.max(start,Math.min(((trim?.from??0)+elapsed)/RATE,end))
  const play=speed>0&&elapsed>=0&&(trim?elapsed<trim.to-trim.from:elapsed/RATE<duration)
  return {position,play,seek:Math.abs(current-position)>(play?.08:.001)}
}

// Recent clock deltas, not decoder or hardware latency. Only sample while
// following visible playback. Gaps and seeks start a fresh observation.
export function clockWindow(previous:readonly number[],ms:number) {
  if(!Number.isFinite(ms))return []
  return [...previous.slice(-19),Math.round(ms)]
}
export function clockSummary(values:readonly number[]){
  if(!values.length)return ''
  const signed=(n:number)=>(n>0?'+':'')+n
  return 'Last '+values.length+' · '+signed(Math.min(...values))+' to '+signed(Math.max(...values))+' ms'
}
