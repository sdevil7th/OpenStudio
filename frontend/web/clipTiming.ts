import { FRAME_LIMIT, RATE, framesOf, validate, type Clip, type Media } from './session'
import type { Snapshot } from './library'
import { locked, lockMessage } from './shell/clipPolicy'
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
