import { fadeCurve } from '../src/utils/fadeUtils'
import { FRAME_LIMIT, type Clip, type Session } from './session'

// Anchor both ramps to the original interval so a split inside a fade never
// restarts the ramp. A clip can move or change media without moving its ramps.
export const curveNames=['Linear','Equal power','S-curve','Logarithmic','Exponential'] as const
export interface Level {
  fadeInShape?:number
  fadeOutShape?:number
  gain: number
  muted: boolean
  fadeIn: number
  fadeOut: number
  skip: number
  span: number
}

export function readLevel(raw:unknown, length:number, maximum:number):Level {
  const bad = () => Error('Invalid clip level or fade length.')
  if (!raw || typeof raw !== 'object' || Array.isArray(raw) ||
    Object.keys(raw).some(key=>!['gain','muted','fadeIn','fadeOut','skip','span','fadeInShape','fadeOutShape'].includes(key))) throw bad()
  for(const key of ['fadeInShape','fadeOutShape'] as const) if(key in raw) {
    const n=(raw as Level)[key]
    if(typeof n!=='number' || !Number.isInteger(n) || n<0 || n>=curveNames.length) throw bad()
  }
  const { gain, muted, fadeIn, fadeOut, skip, span } = raw as Level
  if (!Number.isFinite(gain) || gain < 0 || gain > 2 || typeof muted !== 'boolean' ||
      ![fadeIn,fadeOut,skip,span].every(n=>Number.isSafeInteger(n) && n>=0 && n<=maximum) ||
      skip+length>span || fadeIn+fadeOut>span) throw bad()
  const {fadeInShape,fadeOutShape}=raw as Level
  return { gain, muted, fadeIn, fadeOut, skip, span,
    ...(fadeInShape && fadeIn ? {fadeInShape}:{}), ...(fadeOutShape && fadeOut ? {fadeOutShape}:{}) }
}

export function levelFor(c: Clip): Level {
  return c.level ?? { gain:1, muted:false, fadeIn:0, fadeOut:0, skip:0, span:c.length }
}

export function rampAt(level:Level, frame:number) {
  const at=level.skip+frame
  if (at<level.fadeIn) return fadeCurve(at/level.fadeIn,level.fadeInShape??0)
  const left=level.span-at-1
  return left<level.fadeOut ? fadeCurve(left/level.fadeOut,level.fadeOutShape??0) : 1
}

export function sliceClip(clip:Clip, delta:number, length:number):Clip {
  return { ...clip, start:clip.start+delta, offset:clip.offset+delta, length,
    ...(clip.level && { level:{...clip.level,skip:clip.level.skip+delta} }) }
}

export function resizeLevel(clip:Clip,length:number) {
  if (!clip.level || length===clip.length) return clip.level
  const {fadeIn,fadeOut}=clip.level
  return readLevel({...clip.level,fadeIn:Math.min(length,fadeIn),fadeOut:Math.min(Math.max(0,length-fadeIn),fadeOut),
    skip:0,span:length },length,FRAME_LIMIT)
}

// Offer an incoming clip wherever its leading edge overlaps the outgoing
// tail. Equal starts, full containment and one-sample seams have no pair.
export function partners(doc:Session, first:Clip) {
  const end=first.start+first.length
  return doc.tracks.filter(t=>t.id!==doc.desktop?.trackId && (t.layers || !t.clips.includes(first))).flatMap(t=>
    t.clips.filter(c=>!c.locked && c.start>first.start && c.start<end-1 && c.start+c.length>end)
      .map(clip=>({track:t,clip,overlap:end-clip.start})))
}

export function setLevel(doc:Session,clip:Clip,name:string,level:Level,partnerId='',incomingShape=level.fadeOutShape??0) {
  const track = doc.tracks.find(t => t.clips.includes(clip))
  if (!track) throw Error('Select an editable clip.')
  if (track.id===doc.desktop?.trackId) throw Error('The desktop print is locked.')
  if (clip.locked) throw Error('Unlock this clip before editing it.')
  name=name.trim()
  if (!name || name.length>100 || /[\u0000-\u001f\u007f]/.test(name)) throw Error('Choose a clip name up to 100 characters.')
  const changed = new Map<Clip,Clip>()
  if (partnerId) {
    const other=partners(doc,clip).find(p=>p.clip.id===partnerId)
    if (!other) throw Error('Choose a clip overlapping the end on this or another track.')
    const target=other.clip, previous=levelFor(target)
    const fade=other.overlap-1
    if (level.skip || level.span!==clip.length || previous.skip || previous.span!==target.length)
      throw Error('Reset the trimmed fades on both clips before crossfading.')
    if (level.fadeIn+fade>clip.length || previous.fadeOut+fade>target.length)
      throw Error('Shorten the existing fades before crossfading.')
    level={...level,fadeOut:fade}
    const incoming=readLevel({...previous,fadeIn:fade,fadeInShape:incomingShape},target.length,FRAME_LIMIT)
    changed.set(target,{...target,level:incoming})
  }
  const settings=readLevel(level,clip.length,FRAME_LIMIT)
  const result:Clip={...clip,name,level:settings}
  if (settings.gain===1 && !settings.muted && !settings.fadeIn && !settings.fadeOut) delete result.level
  changed.set(clip,result)
  return {...doc,tracks:doc.tracks.map(t=>t.clips.some(c=>changed.has(c)) ?
    {...t,clips:t.clips.map(c=>changed.get(c) ?? c)} : t)}
}
