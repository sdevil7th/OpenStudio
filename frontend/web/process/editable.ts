import { rebaseWarp } from '../warp/recipe'
import { retain } from '../editing'
import type { Snapshot } from '../library'
import { bounded, readFrames, uid, type Clip, type Session, type Sound } from '../session'
import { readPitch, type PitchRecipe } from './pitchRecipe'
import { readPreset, type Preset, type Processing } from './preset'

export async function drySound({ media }: Snapshot, clip: Clip) {
  const source = clip.processing
  if (!source) throw Error('This clip does not have a saved rack.')
  const pcm = media.get(source.dry)
  if (!pcm) throw Error('The original source is missing. The printed sound is unchanged.')
  return readFrames(pcm, source.offset + clip.offset, clip.length)
}

function replace(doc: Session, clip: Clip, next: Clip) {
  const track = doc.tracks.find(t => t.clips.includes(clip))
  if (!track || clip.locked || track.id === doc.desktop?.trackId) throw Error('Select an editable clip.')
  return { ...doc, tracks: doc.tracks.map(t => t === track ? { ...t, clips: t.clips.map(c => c === clip ? next : c) } : t) }
}

function printLabel({ name, preset, pitch }: Processing) {
  return name.slice(0,64) + (preset.amp ? ' · NAM' : pitch ? ' · Pitch' : ' · FX')
}

// Compare the complete generated label. A name edited after printing belongs
// to this clip, even when the user happened to end it with an effect suffix.
function userLabel(clip: Clip) {
  return clip.processing && clip.name !== printLabel(clip.processing) ? clip.name : undefined
}

export function restoreDry({ doc, media }: Snapshot, clip: Clip) {
  const p = clip.processing
  if (!p) throw Error('This clip does not have a saved rack.')
  const next = { ...clip, asset: p.dry, offset: p.offset + clip.offset, name: userLabel(clip) ?? p.name, ...(p.pattern && { pattern:p.pattern }) }
  if(clip.warpSource)next.warpSource=rebaseWarp(clip.warpSource,p.offset)
  delete next.processing
  return retain(replace(doc,clip,next), media)
}

export function printRack({ doc, media }: Snapshot, clip: Clip, audio: Sound, preset: Preset, pitch?: PitchRecipe) {
  if (pitch!==undefined && readPitch(pitch).frames!==clip.length) throw Error('The pitch source length changed.')
  if (audio.some(channel => channel.length !== clip.length)) throw Error('The render changed the clip duration.')
  const previous = clip.processing
  const custom = userLabel(clip)
  const pattern = previous?.pattern ?? clip.pattern
  const processing: Processing = {
    ...(pitch && {pitch}), dry: previous?.dry ?? clip.asset, offset: (previous?.offset ?? 0) + clip.offset,
    name: (custom ?? previous?.name ?? clip.name).slice(0,128), preset: readPreset(preset), ...(pattern && { pattern }),
  }
  const asset = uid()
  const name = custom ?? printLabel(processing)
  const next: Clip = { ...(clip.groupId && {groupId:clip.groupId}), ...(clip.level && {level:clip.level}), id:clip.id, start:clip.start, offset:0, length:clip.length, processing, asset, name }
  if(clip.warpSource)next.warpSource=rebaseWarp(clip.warpSource,previous?.offset??0,{offset:processing.offset,length:clip.length})
  return retain(replace(doc,clip,next), new Map(media).set(asset,bounded(audio,media)))
}
