import {checkDuck,type Duck} from './ducking'
import { checkLayout } from './shell/trackFolders'
import { readWarp, type WarpSource } from './warp/recipe'
import { RATE } from './rate'
import {isTempoIntent,type TempoIntent} from '../src/utils/importTempo'
import {checkTone,type Tone} from './render/tone'
import {checkCues,type Cue} from './shell/cues'
import {checkBank,type PadBank} from './instruments/padSchema'
import type {ChordTrack} from '../src/utils/compositionHarmony'
import {chordMap} from './instruments/chordMap'
import { checkMeters,type MeterMarker } from './metronome/meterMap'
import { checkPlacement } from './clipLanes'
import { checkSendLines, type SendLines } from './sendAutomation'
import { checkGroups } from './groups'
import {checkAssistedMix,type AssistedMix} from '../src/utils/assistedStrip'
import { checkProcessing, type ChannelProcessing } from './channels'
import { checkEditFlags, locked, lockMessage, protectSource } from './shell/clipPolicy'
import { readLevel, sliceClip, type Level } from './clipLevel'
import { checkMarkers, type Marker } from './shell/markers'
import { checkSnapshots, type MixSnapshot } from './mixSnapshots'
import { processingMetadata, type Processing } from './process/preset'
import { checkTempoMarkers, type TempoMarker } from './metronome/tempoMap'
import { validTempo } from './metronome/tempo'
import { readClick, type ClickSettings } from './metronome/preferences'
import { patternFrames, stereoPattern, validatePattern, type Pattern } from './instruments/pattern'

export interface Point { frame: number; gain: number }
export const TRACK_LIMIT = 32
export { RATE }
export const FRAME_LIMIT = RATE * 1800
export const PROJECT_LIMIT = 1024 * 1024 * 1024
export const BYTE_LIMIT = 64 * 1024 * 1024
export const colors = ['#65bcff', '#bf9bff', '#47d7ba', '#f3b969', '#eb88ae', '#8ccc78']
export type Sound = Float32Array[]
// Blob planes are immutable structured-clone handles. Neither undo snapshots nor
// worker messages should force decoding a whole recording into the JS heap.
export interface DiskSound { kind: 'pcm-f32'; planes: Blob[]; frames: number }
export type Source = Sound | DiskSound
export type Media = Map<string, Source>
export const isDisk = (src: Source): src is DiskSound => !Array.isArray(src) && src.kind === 'pcm-f32'
export const framesOf = (src: Source) => isDisk(src) ? src.frames : src[0]?.length
export const channelsOf = (src: Source) => isDisk(src) ? src.planes.length : src.length
// A previous version could print any voice in mono. Keep those original
// samples, including the dry side of a printed rack, until an explicit edit.
export function matchesPatternSource(pattern: Pattern, src: Source) {
  const p = validatePattern(pattern)
  const frames = patternFrames(p), channels = channelsOf(src)
  if (channels !== 1 && !(channels === 2 && stereoPattern(p))) return false
  if (isDisk(src)) return src.frames === frames && src.planes.every(b => b.size === frames * 4)
  for (const plane of src) if (!(plane instanceof Float32Array) || plane.length !== frames) return false
  return true
}
export function sourceBytes(src: Source) {
  return isDisk(src) ? src.planes.reduce((n, b) => n + b.size, 0) :
    src.reduce((n, a) => n + a.byteLength, 0)
}
export function diskCopy(sound: Sound): DiskSound {
  return { kind: 'pcm-f32', frames: sound[0].length,
    planes: sound.map(a => new Blob([a.buffer instanceof ArrayBuffer ? a as Float32Array<ArrayBuffer> : a.slice()])) }
}
export async function readFrames(src: Source, start: number, count: number): Promise<Sound> {
  if (!Number.isSafeInteger(start) || !Number.isSafeInteger(count) || start < 0 || count < 0 ||
      start + count > framesOf(src) || count * channelsOf(src) * 4 > BYTE_LIMIT)
    throw Error('Requested audio range is invalid or too large.')
  if (!isDisk(src)) return src.map(plane => plane.slice(start, start + count))
  return Promise.all(src.planes.map(async plane => {
    const pcm = await plane.slice(start * 4, (start + count) * 4).arrayBuffer()
    if (pcm.byteLength !== count * 4) throw Error('Incomplete audio read.')
    return new Float32Array(pcm)
  }))
}
export interface Clip { warpSource?:WarpSource; locked?:boolean; groupId?:string; level?:Level; processing?: Processing; pattern?: Pattern;  id: string; asset: string; name: string; start: number; offset: number; length: number }
export interface Bus { output?: number; soloed?:boolean; name: string; gain: number; pan: number; muted: boolean }
export interface Track extends ChannelProcessing { duck?:Duck; folderPath?:string[]; spacer?:true; assistedMix?:AssistedMix; recordSafe?:true; soloSafe?:true; layers?:true; sendLines?:SendLines[]; takeGroup?:string; phase?:boolean; bypassAutomation?:boolean; panLine?:Point[]; bus?: number; pan?: number; automation?: Point[];  id: string; name: string; color: string; muted: boolean; soloed: boolean; volume: number; clips: Clip[] }
interface DesktopReference { version: 1; projectHash: string; trackId: string }
export interface ProjectKey {root:number; scale:'major'|'minor'}
export function checkKey(key:unknown):asserts key is ProjectKey{
  const value=key as ProjectKey
  if(!value||Object.keys(value).length!==2||!Number.isInteger(value.root)||value.root<0||value.root>11||
      !['major','minor'].includes(value.scale)) throw Error('Invalid project key.')
}
export interface Session { tempoIntent?:TempoIntent; key?:ProjectKey; countIn?:1|2; tone?:Tone; cues?:Cue[]; pads?:PadBank; chords?:ChordTrack; meterMarkers?:MeterMarker[]; tempoMarkers?:TempoMarker[]; notes?:string; markers?: Marker[]; masterMuted?:boolean; masterMono?:boolean; snapshots?:MixSnapshot[]; metronome?: ClickSettings; buses?: Bus[]; master?: number; tempo?: number; click?: boolean;  id: string; name: string; tracks: Track[]; desktop?: DesktopReference }
export type Edit = 'split' | 'trim-start' | 'trim-end' | 'delete' | 'duplicate' | 'move'
export const uid = () => crypto.randomUUID()
export const blank = (newProject=false): Session => ({ id: uid(), name: 'Untitled session', tracks: [], ...(newProject?{tempoIntent:'unset' as const}:{}) })
export const end = (doc: Session) => doc.tracks.reduce((max, track) =>
  track.clips.reduce((n, c) => Math.max(n, c.start + c.length), max), 0)
export const findClip = (doc: Session, id: string) =>
  doc.tracks.find(t => t.clips.some(c => c.id === id))?.clips.find(c => c.id === id)
export const storageBytes = (media: Media) => [...media.values()].reduce((n, sound) => n + sourceBytes(sound), 0)
export const ramBytes = (media: Media) => [...media.values()].reduce((n,s) => isDisk(s) ? n : n + sourceBytes(s), 0)
export const bounded = (s: Source, media: Media): Source =>
  !isDisk(s) && (sourceBytes(s) > 2 * 1024 * 1024 || ramBytes(media) + sourceBytes(s) > BYTE_LIMIT) ? diskCopy(s) : s

export function addTake(doc: Session, asset: string, name: string, start: number, length: number): Session {
  const track: Track = { id: uid(), name, color: colors[doc.tracks.length % colors.length],
    muted: false, soloed: false, volume: 1, clips: [{ id: uid(), asset, name, start, offset: 0, length }] }
  return { ...doc, tracks: [...doc.tracks, track] }
}

export function edit(doc: Session, id: string, action: Edit, frame: number): Session {
  const clip = findClip(doc, id)
  if (!clip) throw Error('Select a clip first.')
  if (doc.desktop && doc.tracks[0].clips.includes(clip)) throw Error('The desktop print is locked.')
  if (locked(clip)) throw Error(lockMessage)
  const delta = frame - clip.start
  let clips: Clip[]
  if (action === 'delete') { protectSource(doc,id); clips = [] }
  else if (action === 'move') clips = [{ ...clip, start: frame }]
  else if (action === 'duplicate') clips = [clip, { ...clip, id: uid(), start: clip.start + clip.length }]
  else {
    if (delta <= 0 || delta >= clip.length) throw Error('Place the playhead inside the clip.')
    protectSource(doc,id)
    const left = sliceClip(clip,0,delta)
    const right = sliceClip(clip,delta,clip.length-delta)
    clips = action === 'split' ? [left, { ...right, id: uid() }] : [action === 'trim-start' ? right : left]
  }
  return { ...doc, tracks: doc.tracks.map(t => t.clips.includes(clip)
    ? { ...t, clips: t.clips.flatMap(c => c === clip ? clips : c).sort((a, b) => a.start - b.start) }
    : t).filter((t,i)=>t.clips.length || !doc.tracks[i].clips.length) }
}

// Independent time, persistent payload and resident-array limits.
export function validate(doc: Session, media: Media) {
  if(doc.cues!==undefined) checkCues(doc.cues)
  if(doc.pads!==undefined) checkBank(doc.pads)
  if (doc.chords!==undefined) chordMap(doc.chords)
  if (doc.notes!==undefined && (typeof doc.notes!=='string' || doc.notes.length>4096 || doc.notes.includes('\0')))
    throw Error('Project notes must be plain text up to 4096 characters.')
  if (doc.tracks.length > TRACK_LIMIT || end(doc) > FRAME_LIMIT || storageBytes(media) > PROJECT_LIMIT)
    throw Error('Project limit reached. Use up to 32 tracks, 30 minutes and 1 GiB of audio.')
  if (ramBytes(media) > BYTE_LIMIT) throw Error('Too much in-memory audio. Reimport as WAV.')
  for (const source of media.values()) {
    if (isDisk(source) && (!Number.isSafeInteger(source.frames) || source.frames < 1 ||
      source.frames > FRAME_LIMIT || ![1, 2].includes(source.planes.length) ||
      source.planes.some(b => !(b instanceof Blob) || b.size !== source.frames * 4)))
      throw Error('Invalid stored audio. Original data retained.')
  }
  if (doc.desktop !== undefined) {
    const ref = doc.desktop, backing = doc.tracks[0], clip = backing?.clips[0]
    if (!ref || ref.version !== 1 || typeof ref.projectHash !== 'string' || !/^[a-f0-9]{64}$/.test(ref.projectHash) ||
        Object.keys(ref).length !== 3 || ref.trackId !== backing?.id || !clip || backing.clips.length !== 1 ||
        clip.start !== 0 || clip.offset !== 0 || !media.has(clip.asset) || framesOf(media.get(clip.asset)!) !== clip.length ||
        doc.tracks.slice(1).some(t => t.id === ref.trackId || t.clips.some(c => c.asset === clip.asset)))
      throw Error('The locked desktop print or its project reference is invalid.')
  }
  const inRange = (n: number, low: number, high: number) => Number.isFinite(n) && n >= low && n <= high
  if(doc.key!==undefined) checkKey(doc.key)
  if(doc.countIn!==undefined&&doc.countIn!==1&&doc.countIn!==2) throw Error('Choose one or two bars of count-in.')
  if (doc.tempoIntent!==undefined&&!isTempoIntent(doc.tempoIntent)) throw Error('Invalid tempo preference.')
  if (doc.tone!==undefined) checkTone(doc.tone)
  if (!inRange(doc.master ?? 1, 0, 1) || (doc.tempo !== undefined && !validTempo(doc.tempo)) ||
      (doc.click !== undefined && typeof doc.click !== 'boolean')) throw Error('Invalid master settings.')
  if (doc.masterMuted !== undefined && typeof doc.masterMuted !== 'boolean' ||
      doc.masterMono !== undefined && typeof doc.masterMono !== 'boolean') throw Error('Invalid master output.')
  if (doc.meterMarkers !== undefined) checkMeters(doc.meterMarkers,FRAME_LIMIT)
  if (doc.tempoMarkers !== undefined) checkTempoMarkers(doc.tempoMarkers,FRAME_LIMIT)
  if (doc.markers !== undefined) checkMarkers(doc.markers, FRAME_LIMIT)
  if (doc.snapshots !== undefined) checkSnapshots(doc.snapshots,doc.desktop?.trackId)
  if (doc.metronome !== undefined) readClick(doc.metronome)
  if (doc.buses !== undefined) checkGroups(doc.buses)
  const ids = new Set<string>()
  const tracks = new Set<string>()
  for (const track of doc.tracks) {
    checkLayout(track,track.id===doc.desktop?.trackId)
    if(track.recordSafe!==undefined && (track.recordSafe!==true || track.id===doc.desktop?.trackId))
      throw Error('Invalid record-safe setting.')
    if(track.soloSafe!==undefined && (track.soloSafe!==true || track.id===doc.desktop?.trackId))
      throw Error('Invalid solo-safe setting.')
    if(track.assistedMix!==undefined){
      if(track.id===doc.desktop?.trackId)throw Error('Cannot process the protected desktop reference.')
      checkAssistedMix(track.assistedMix)
    }
    checkProcessing(track,!!doc.buses)
    if(track.duck!==undefined){
      if(track.id===doc.desktop?.trackId)throw Error('The desktop reference cannot be ducked.')
      checkDuck(track.duck,track.id)
    }
    if(track.sendLines!==undefined) checkSendLines(track.sendLines,FRAME_LIMIT)
    if (track.takeGroup !== undefined && (track.id===doc.desktop?.trackId ||
        typeof track.takeGroup!=='string' || !/^[a-zA-Z0-9_-]{1,80}$/.test(track.takeGroup)))
      throw Error('Invalid alternate take group.')
    if (track.bus !== undefined && (!doc.buses || !Number.isInteger(track.bus) || track.bus < 0 || track.bus > 3))
      throw Error('Invalid mixer destination.')
    if (tracks.has(track.id) || !inRange(track.pan ?? 0, -1, 1)) throw Error('Invalid mixer channel.')
    tracks.add(track.id)
    if ((track.phase !== undefined && typeof track.phase !== 'boolean') ||
        (track.bypassAutomation !== undefined && typeof track.bypassAutomation !== 'boolean'))
      throw Error('Invalid channel controls.')
    if (track.panLine !== undefined && (!Array.isArray(track.panLine) || track.panLine.length > 128 ||
      track.panLine.some((p, i, list) => !p || !Number.isSafeInteger(p.frame) ||
        !inRange(p.frame, 0, FRAME_LIMIT) || !inRange(p.gain, -1, 1) || (i && list[i-1].frame >= p.frame))))
      throw Error('Invalid balance automation.')
    if (track.automation !== undefined && (!Array.isArray(track.automation) || track.automation.length > 128 ||
      track.automation.some((p, i, points) => !p || !Number.isSafeInteger(p.frame) ||
        !inRange(p.frame, 0, FRAME_LIMIT) || !inRange(p.gain, 0, 1) || (i > 0 && points[i-1].frame >= p.frame))))
      throw Error('Invalid gain automation. Use up to 128 points per track.')
    if (!Number.isFinite(track.volume) || track.volume < 0 || track.volume > 1) throw Error('Invalid track gain.')
    for (const clip of track.clips) {
      checkEditFlags(clip, track.id===doc.desktop?.trackId)
      const sound = media.get(clip.asset)
      if (!sound || ![1, 2].includes(channelsOf(sound)) || ids.has(clip.id) || clip.length <= 0 ||
          ![clip.start, clip.offset, clip.length].every(n => Number.isSafeInteger(n) && n >= 0) ||
          (isDisk(sound) ? clip.offset + clip.length > sound.frames : sound.some(plane => clip.offset + clip.length > plane.length)))
        throw Error('Missing or invalid source audio. The saved data was retained.')
      if (clip.warpSource!==undefined) {
        if (track.id===doc.desktop?.trackId) throw Error('The desktop print cannot own a warp source.')
        const warp=readWarp(clip.warpSource)
        if(warp.dryClock) {
          const original=clip.processing&&media.get(clip.processing.dry)
          if(!original||warp.offset+warp.map[warp.map.length-1].source>framesOf(original))
            throw Error('The saved warp requires the complete original audio of this rack.')
        }
      }
      if (clip.level !== undefined) {
        if (track.id===doc.desktop?.trackId) throw Error('The desktop print is locked.')
        readLevel(clip.level,clip.length,FRAME_LIMIT)
      }
      if (clip.processing !== undefined) {
        const { pattern, ...fields } = clip.processing
        const p = processingMetadata(fields)
        const dry = media.get(p.dry)
        if (!dry || clip.pattern || p.dry === clip.asset || channelsOf(dry) !== channelsOf(sound) ||
          p.offset + clip.offset + clip.length > framesOf(dry) ||
          (p.pitch !== undefined && p.pitch.frames !== framesOf(sound)) ||
          (doc.desktop && (track.id === doc.desktop.trackId || p.dry === doc.tracks[0].clips[0].asset)) ||
          (pattern !== undefined && !matchesPatternSource(pattern, dry)))
          throw Error('Invalid or missing original audio for a printed rack.')
      }
      if (clip.pattern !== undefined && !matchesPatternSource(clip.pattern, sound))
        throw Error('Instrument pattern does not match the source.')
      ids.add(clip.id)
    }
    checkPlacement(track,track.id===doc.desktop?.trackId)
  }
  if (ids.size > 512) throw Error('This preview supports up to 512 clips.')
}

export function peaks(sound: Sound, clip: Clip, bins: number) {
  const pairs = new Float32Array(bins * 2)
  for (let i = 0; i < bins; ++i) {
    const start = clip.offset + Math.floor(i * clip.length / bins)
    const stop = clip.offset + Math.ceil((i + 1) * clip.length / bins)
    let low = 0, high = 0
    for (const plane of sound) for (let p = start; p < stop; ++p) {
      low = Math.min(low, plane[p])
      high = Math.max(high, plane[p])
    }
    pairs[i * 2] = low
    pairs[i * 2 + 1] = high
  }
  return pairs
}

export function clock(frames: number) {
  const ms = Math.floor(frames * 1000 / RATE)
  const pair = (n: number) => String(n).padStart(2, '0')
  return pair(Math.floor(ms / 60000)) + ':' + pair(Math.floor(ms / 1000) % 60) + '.' + String(ms % 1000).padStart(3, '0')
}
