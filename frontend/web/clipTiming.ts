import { FRAME_LIMIT, RATE, framesOf, validate, type Clip, type Media } from './session'
import type { Snapshot } from './library'
import { locked, lockMessage, members, pinnedTimeSources, protectSource } from './shell/clipPolicy'
import { computeSlipOffset } from '../src/utils/timelineClipGestures'
import { rangeSeconds } from './stream/range'

export type Units = 'seconds' | 'frames'
export type Timing = Pick<Clip, 'start' | 'offset' | 'length'>
export type Fields = Record<keyof Timing, string>

export function asFields({ start, offset, length }: Timing, unit: Units): Fields {
  const format = unit === 'frames' ? String : rangeSeconds
  return { start: format(start), offset: format(offset), length: format(length) }
}

export function parseTiming(fields: Fields, unit: Units): Timing {
  const asFrame = (field: string) => {
    const value = Number(field)
    const frame = unit === 'seconds' ? Math.round(value * RATE) : value
    if (!field.trim() || value < 0 || !Number.isSafeInteger(frame))
      throw Error(unit === 'frames' ? 'Enter nonnegative whole frames.' : 'Enter nonnegative times in seconds.')
    return frame
  }
  return { start: asFrame(fields.start), offset: asFrame(fields.offset), length: asFrame(fields.length) }
}

// For rack prints the offset is relative to the printed asset. Restoring dry
// adds processing.offset, so extending a print must fit both stored windows.
export function sourceLength(media: Media, clip: Clip) {
  const source = media.get(clip.asset)
  if (!source) throw Error('This clip is missing its source.')
  let available = framesOf(source)
  if (clip.processing) {
    const original = media.get(clip.processing.dry)
    if (!original) throw Error('This clip is missing its dry source.')
    available = Math.min(available, framesOf(original) - clip.processing.offset)
  }
  return available
}

// All selected clips move through their source files by exactly the same
// number of samples. Intersect available handles before preview or commit.
export function slipWindow({doc,media}:Snapshot, selected:ReadonlySet<string>, id:string, linked:boolean) {
  const requested=selected.has(id)?[...selected]:[id]
  const clips=members(doc,requested,linked)
  const ids=new Set(clips.map(c=>c.id))
  if(!ids.has(id)||requested.some(key=>!ids.has(key)))throw Error('Choose the current clips again.')
  if(doc.desktop&&doc.tracks[0].clips.some(c=>ids.has(c.id)))throw Error('The desktop print is locked.')
  if(clips.some(locked))throw Error(lockMessage)
  const pinned=pinnedTimeSources(doc)
  let min=-FRAME_LIMIT,max=FRAME_LIMIT
  for(const clip of clips){
    if(clip.pattern||clip.processing?.pattern)throw Error('Select audio clips only. Use Clip properties for an instrument slice.')
    protectSource(doc,clip.id,pinned)
    min=Math.max(min,0-clip.offset)
    max=Math.min(max,sourceLength(media,clip)-clip.length-clip.offset)
  }
  if(min>0||max<0) throw Error('The source audio changed. Reopen the project.')
  if(!min&&!max)throw Error('Trim one or both edges first. All selected clips need spare audio on the same side.')
  return {min,max,ids}
}

export function slipDragDelta(bounds:{min:number;max:number}, frames:number) {
  // Apply the desktop drag direction and clamp once for the whole group.
  return bounds.min+computeSlipOffset(-bounds.min,frames,bounds.max-bounds.min)
}

export function slipSources(state:Snapshot, selected:ReadonlySet<string>, id:string, linked:boolean, delta:number) {
  const {min,max,ids}=slipWindow(state,selected,id,linked)
  if(!Number.isSafeInteger(delta)||!delta||delta<min||delta>max)
    throw Error('Choose a different source position inside the available audio.')
  const tracks=state.doc.tracks.map(t=>!t.clips.some(c=>ids.has(c.id))?t:{...t,
    clips:t.clips.map(c=>ids.has(c.id)?{...c,offset:c.offset+delta}:c)})
  const doc={...state.doc,tracks}
  validate(doc,state.media)
  return {next:{doc,media:state.media},ids:[id,...[...ids].filter(key=>key!==id)]}
}

// No source copy or processing mutation. Trimmed ramp anchors follow the
// source slice. A slip without resizing keeps envelopes in clip coordinates.
function retimeLevel(clip: Clip, timing: Timing, moveFades: boolean) {
  const level = clip.level
  if (!level) return
  if (moveFades || !(level.fadeIn || level.fadeOut)) {
    if (level.fadeIn + level.fadeOut > timing.length)
      throw Error('Shorten the fades before moving them to these edges.')
    return { ...level, skip: 0, span: timing.length }
  }
  if (timing.length === clip.length) return level
  const skip = level.skip + timing.offset - clip.offset
  if (skip < 0 || skip + timing.length > level.span)
    throw Error('This edit extends beyond the original fades. Move fades to the new edges or shorten the slice.')
  return { ...level, skip }
}

export function editTiming({ doc, media }: Snapshot, clip: Clip, timing: Timing, moveFades = false): Snapshot {
  const track = doc.tracks.find(t => t.clips.includes(clip))
  if (!track) throw Error('Select the current clip again.')
  if (track.id === doc.desktop?.trackId) throw Error('The desktop print is locked.')
  if (locked(clip)) throw Error(lockMessage)
  const { start, offset, length } = timing
  if (![start, offset, length].every(Number.isSafeInteger) || offset < 0 || start < 0 || length < 1)
    throw Error('Use nonnegative positions and a length of at least one frame.')
  if (start + length > FRAME_LIMIT) throw Error('The clip must end within the 30-minute session.')
  if (offset + length > sourceLength(media, clip))
    throw Error('Source offset plus length exceeds the available audio.')
  const level = retimeLevel(clip, timing, moveFades)
  const next = { ...clip, start, offset, length, ...(level && { level }) }
  const clips = track.clips.map(c => c === clip ? next : c).sort((a, b) => a.start - b.start)
  const changed = { ...doc, tracks: doc.tracks.map(t => t === track ? { ...t, clips } : t) }
  validate(changed, media)
  return { doc: changed, media }
}
