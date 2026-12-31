import { type Clip, type Track, type Session, type Sound, colors, addTake, uid, findClip, framesOf, readFrames, bounded, matchesPatternSource } from './session'
import { independent, locked, lockMessage } from './shell/clipPolicy'
import { resizeLevel, sliceClip } from './clipLevel'
import type { Snapshot } from './library'
import type { Pattern } from './instruments/pattern'

export function retain(doc: Session, source: Snapshot['media']): Snapshot {
  const used = new Set(doc.tracks.flatMap(t => t.clips.flatMap(c => c.processing ? [c.asset, c.processing.dry] : [c.asset])))
  return { doc, media: new Map([...source].filter(([id]) => used.has(id))) }
}

export async function region({ media }: Snapshot, c: Clip): Promise<Sound> {
  return readFrames(media.get(c.asset)!, c.offset, c.length)
}

// Replace one instance only. Other slices or repetitions still reference the same old PCM.
export function materialize(state: Snapshot, frame: number, name: string, audio: Sound, pattern?: Pattern, replaceId?: string) {
  const { doc, media } = state
  if (pattern && !matchesPatternSource(pattern,audio)) throw Error('Incomplete instrument audio.')
  const asset = uid(), next = new Map(media).set(asset, bounded(audio, media))
  if (!replaceId) {
    const result = addTake(doc, asset, name, frame, audio[0].length)
    const added = result.tracks.at(-1)!.clips[0]
    if (pattern) added.pattern = pattern
    return { ...retain(result, next), selected: added.id }
  }
  const previous = findClip(doc, replaceId)
  if (!previous || doc.desktop && doc.tracks[0].clips.includes(previous)) throw Error('Select an editable clip.')
  if (locked(previous)) throw Error(lockMessage)
  const whole = previous.offset === 0 && previous.length === framesOf(media.get(previous.asset)!)
  if (pattern && !whole && audio[0].length !== framesOf(media.get(previous.asset)!))
    throw Error('For a trimmed pattern, keep the original bars and tempo or add it as a new track.')
  const newClip: Clip = {
    ...(previous.groupId && { groupId:previous.groupId }), id: previous.id, start: previous.start, name, asset,
    offset: pattern ? previous.offset : 0, length: pattern && !whole ? previous.length : audio[0].length,
    ...(pattern ? { pattern } : {}),
  }
  if (previous.level) newClip.level=resizeLevel(previous,newClip.length)
  const tracks = doc.tracks.map(t => t.clips.includes(previous)
    ? { ...t, clips: t.clips.map(c => c === previous ? newClip : c) } : t)
  return { ...retain({ ...doc, tracks }, next), selected: previous.id }
}

// Build a new composite from the selected source range and an underlying take.
// Both originals stay intact and muted. The new track inherits the base mix.
export function comp(doc: Session, source: Clip, base: Track) {
  const from = doc.tracks.find(t => t.clips.includes(source))
  if (!from || !doc.tracks.includes(base) || from === base ||
      [from.id, base.id].includes(doc.desktop?.trackId ?? '')) throw Error('Choose two editable takes.')
  const start = source.start, stop = start + source.length
  const clips: Clip[] = [{ ...source, id: uid() }]
  for (const c of base.clips) {
    const end = c.start + c.length
    if (c.start < start) clips.push({ ...c, id: uid(), length: Math.min(end, start) - c.start })
    if (end > stop) {
      const at = Math.max(c.start, stop)
      clips.push({ ...sliceClip(c,at-c.start,end-at), id:uid() })
    }
  }
  const combined: Track = { ...base, takeGroup:undefined, id: uid(), name: ('Comp · ' + base.name).slice(0, 100),
    muted: false, soloed: from.soloed || base.soloed, color: colors[doc.tracks.length % colors.length],
    clips: clips.map(independent).sort((a, b) => a.start - b.start) }
  const tracks = doc.tracks.map(t => t === from || t === base ? { ...t, muted: true, soloed: false } : t)
  return { ...doc, tracks: [...tracks, combined] }
}
