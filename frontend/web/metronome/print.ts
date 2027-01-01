import { retain } from '../editing'
import type { Snapshot } from '../library'
import { cooperate } from '../longfiles/io'
import { FRAME_LIMIT, TRACK_LIMIT, addTake, end, framesOf, storageBytes, uid, type Session } from '../session'
import { barStart } from './meterMap'
import { frameAt } from './tempoMap'
import { mixClicks } from './clock'
import { defaults } from './preferences'
import { prepareClick } from './sounds'

const label = 'Metronome'

// Never replace the desktop reference, an unrelated track with this name or
// a print the musician has since split, moved, trimmed or replaced with FX.
export function printed(state: Snapshot) {
  const ref = state.doc.metronome?.print
  if (!ref || ref.track === state.doc.desktop?.trackId) return
  const track = state.doc.tracks.find(t => t.id === ref.track)
  if (!track || track.clips.length !== 1 || track.name !== label) return
  const c = track.clips[0]
  const source = state.media.get(c.asset)
  if (c.name === label && !c.locked && !c.groupId && !c.level && !c.processing && !c.pattern && !c.start && !c.offset && c.asset === ref.asset &&
    c.length === ref.frames && source && framesOf(source) === ref.frames) return track
}

export function removePrint(state: Snapshot) {
  const current = printed(state)
  if (!current) throw Error('The earlier click track was edited. It has been kept.')
  const metronome = { ...state.doc.metronome! }
  delete metronome.print
  return retain({ ...state.doc, metronome, tracks: state.doc.tracks.filter(track => track !== current) }, state.media)
}

export async function printClick(state: Snapshot, budget: number, signal: AbortSignal): Promise<Snapshot> {
  const current = printed(state)
  const { doc, media } = current ? removePrint(state) : state
  if (doc.tracks.length >= TRACK_LIMIT || doc.tracks.reduce((n,t) => n+t.clips.length,0) >= 512)
    throw Error('Make room for one more track and clip.')
  const m = doc.metronome ?? defaults
  const plan = prepareClick(doc.tempo, m, doc.tempoMarkers, doc.meterMarkers)
  if (!plan.volume) throw Error('Raise the click volume before rendering.')
  const frames = end(doc) || (plan.changes?.meters ? barStart(plan.changes.map,plan.changes.meters,5) : plan.changes ? frameAt(plan.changes.map,4*m.numerator*plan.changes.interval)
    : Math.round(4 * m.numerator * 48000 * 2400 / Math.round(plan.beatsPerFourMinutes * 10)))
  if (frames > FRAME_LIMIT) throw Error('Four bars exceed 30 minutes. Add audio to define a shorter print length.')
  if (storageBytes(media) + frames * 4 > budget) throw Error('Not enough project space to render the click.')
  const parts: Blob[] = []
  const pause = cooperate(signal)
  for (let i = 0; i < frames; i += 65536) {
    signal.throwIfAborted()
    const plane = new Float32Array(Math.min(frames - i, 65536))
    mixClicks(plan, i, plane.length, plane)
    parts.push(new Blob([plane]))
    await pause()
  }
  signal.throwIfAborted()
  const asset = uid()
  const next: Session = addTake(doc, asset, label, 0, frames)
  const track = next.tracks.at(-1)!
  track.color = '#f59e0b'
  if (current) {
    // Preserve faders, group, mute, automation, order and selection during regeneration.
    const clip = { ...current.clips[0], length: frames, asset }
    track.id = current.id
    next.tracks = state.doc.tracks.map(t => t === current ? { ...current, clips: [clip] } : t)
  }
  next.metronome = { ...m, print: { track: track.id, asset, frames } }
  return { doc: next, media: new Map(media).set(asset, { kind: 'pcm-f32', planes: [new Blob(parts)], frames }) }
}
