import { cooperate, readBytes } from './longfiles/io'
import { forWorkspace, type Snapshot } from './library'
import { TRACK_LIMIT, channelsOf, PROJECT_LIMIT, RATE, colors, readFrames, storageBytes, uid, validate, type DiskSound, type Clip, type Track } from './session'
import { wav } from './wav'
import { levelFor, sliceClip } from './clipLevel'
import { locked } from './shell/clipPolicy'
import { pinnedTimeSources } from './shell/razor'

export const groups = ['vocals','drums','bass','guitar','piano','other']
export const deformerParts = ['vocals','drums','bass','piano','ac_guitar','e_guitar',
  'wind','pitched_perc','keys','sitar','sfx','strings']
const labels:Record<string,string> = {ac_guitar:'acoustic guitar',e_guitar:'electric guitar',
  pitched_perc:'pitched percussion',sfx:'sound effects'}
const utf8 = new TextDecoder('utf-8', { fatal: true })
const LEGACY = 25 * RATE
const MAX = 180 * RATE
const PAGE = 1024 * 1024
const HEADER = 64 * 1024

export interface Work {
  partial?: boolean
  expectedModel?: string
  signal?: AbortSignal
  progress?(fraction: number): void
  budget?: number
}

function check(condition: unknown): asserts condition {
  if (!condition) throw Error('Invalid stem file or different source selection. No tracks changed.')
}

// Keep the original snapshot untouched. The desktop and local workers see just
// this source slice through the existing excerpt and validation paths. A dry
// rack source has its own offset in addition to later trims of the print.
export function stemWindow(state:Snapshot,original:Clip,from:number,to:number,dry=false) {
  const track=state.doc.tracks.find(t=>t.clips.includes(original))
  if (!track || track.id===state.doc.desktop?.trackId) throw Error('Select an editable source clip.')
  if (!Number.isSafeInteger(from) || !Number.isSafeInteger(to) || from<0 || from>=to || to>original.length)
    throw Error('Enter a start and end inside the selected clip.')
  const clip=sliceClip(original,from,to-from)
  if (dry) {
    const rack=original.processing
    if (!rack || !state.media.has(rack.dry)) throw Error('The dry rack source is unavailable.')
    clip.asset=rack.dry
    clip.offset+=rack.offset
    delete clip.processing
    delete clip.pattern
  }
  // Trimming the first layer may place the excerpt after a later layer.
  const tracks=state.doc.tracks.map(t=>t===track
    ? {...t,clips:t.clips.map(c=>c===original ? clip : c).sort((a,b)=>a.start-b.start)} : t)
  return { current:{...state,doc:{...state.doc,tracks}},clip,original,dry }
}

export function stemRoom(state: Snapshot, clip: Clip, budget = PROJECT_LIMIT, count = groups.length,
  mute = true, channels = count * 2, selection = clip) {
  const tracks = state.doc.tracks
  const source = tracks.find(t => t.clips.includes(clip))
  const available = Math.min(PROJECT_LIMIT, budget) - storageBytes(state.media)
  const maxFrames = Math.max(0, Math.min(MAX, Math.floor(available / (channels * 4))))
  const clips = tracks.reduce((n,t) => n + t.clips.length, 0)
  const split = mute && selection.length<clip.length
  const edges = split ? Number(selection.start>clip.start)+Number(selection.start+selection.length<clip.start+clip.length) : 0
  let reason = ''
  if (!source || source.id === state.doc.desktop?.trackId) reason = 'Select an editable source clip.'
  else if (tracks.length + count + Number(mute && !split && source.clips.length > 1) > TRACK_LIMIT || clips + count + edges > 512)
    reason = 'Free enough tracks and clips for the chosen parts and the original.'
  else if (selection.length > maxFrames) reason = 'Shorten the selection or free space.'
  return { maxFrames, reason, bytes: selection.length * channels * 4 }
}

function preflight(state: Snapshot, clip: Clip, options: Work) {
  options.signal?.throwIfAborted()
  const room = options.partial ? stemRoom(state, clip, options.budget, 1, false, 1) : stemRoom(state, clip, options.budget)
  if (room.reason) throw Error(room.reason)
  validate(state.doc, state.media)
  return room
}

// Reuse Studio's exact PCM16 encoder including its clipping and rounding.
// Only the first page contributes a RIFF header, patched to span the selection.
export async function excerpt(state: Snapshot, clip: Clip, options: Work = {}) {
  preflight(state, clip, options)
  const source = state.media.get(clip.asset)!
  const bytes = clip.length * channelsOf(source) * 2
  const parts: Blob[] = []
  const pause = cooperate(options.signal)
  for (let at = 0; at < clip.length; at += 65536) {
    const count = Math.min(65536, clip.length - at)
    const sound = await readFrames(source, clip.offset + at, count)
    check(sound.every(plane => plane.every(Number.isFinite)))
    const block = wav(sound)
    if (!at) {
      const view = new DataView(block)
      view.setUint32(4, 36 + bytes, true)
      view.setUint32(40, bytes, true)
    }
    parts.push(new Blob([new Uint8Array(block, at ? 44 : 0)]))
    options.progress?.((at + count) / clip.length)
    await pause()
  }
  return new Blob(parts, { type: 'audio/wav' })
}

export async function fingerprint(bytes: Blob | ArrayBuffer) {
  check((bytes instanceof Blob ? bytes.size : bytes.byteLength) <= LEGACY * 4 + 44)
  const data = bytes instanceof Blob ? await bytes.arrayBuffer() : bytes
  return Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256', data)),
    x => x.toString(16).padStart(2, '0')).join('')
}

interface Stem { name: string; channels: number; pages?: string[] }
function hashes(value: unknown, count: number): asserts value is string[] {
  check(Array.isArray(value) && value.length === count &&
    value.every(hash => typeof hash === 'string' && /^[0-9a-f]{64}$/.test(hash)))
}

// Never trust paths, track IDs, placement or arbitrary names from the desktop result.
export interface StemReview {
  source: Clip
  original?: Clip
  dry?: boolean
  model: string
  parts: { name: string; audio: DiskSound }[]
}

export async function readStems(state: Snapshot, clip: Clip, file: Blob, noncommercial: boolean, options: Work = {}): Promise<StemReview> {
  preflight(state, clip, options)
  const bytes = clip.length * deformerParts.length * 2 * 4
  const { signal, progress } = options
  check(file.size > 12 && file.size <= bytes + HEADER + 12)
  const prefix = await readBytes(file, 0, 12, signal)
  const magic = utf8.decode(prefix.subarray(0, 8))
  const legacy = magic === 'OSSTEMS1'
  check(legacy ? clip.length <= LEGACY : magic === 'OSSTEMS2')
  const n = new DataView(prefix.buffer).getUint32(8, true)
  check(n > 0 && n <= (legacy ? 4096 : HEADER) && n + 12 < file.size)
  const manifest = JSON.parse(utf8.decode(await readBytes(file, 12, n, signal)))
  check(manifest && Object.keys(manifest).length === 5)
  const { version, model, source: hash, frames, stems } = manifest
  check(version === (legacy ? 1 : 2) && frames === clip.length && Array.isArray(stems))
  check(['bs-roformer-sw', 'deformer-s', 'deformer-m'].includes(model))
  if (options.expectedModel) check(model === options.expectedModel)
  const individual = model !== 'bs-roformer-sw' && stems.length === deformerParts.length
  const allowed = individual ? deformerParts : groups
  check(stems.length === allowed.length)
  if (model !== 'bs-roformer-sw' && !noncommercial)
    throw Error('Confirm noncommercial use for a DeFormer result.')

  let at = n + 12, total = at
  const seen = new Set<string>()
  for (const [index, stem] of (stems as Stem[]).entries()) {
    check(stem && Object.keys(stem).length === (legacy ? 2 : 3))
    check(allowed.includes(stem.name) && !seen.has(stem.name))
    seen.add(stem.name)
    check(stem.channels === 2 || (legacy && stem.channels === 1))
    if (individual) check(stem.channels === 2 && stem.name === allowed[index])
    if (!legacy) {
      check(stem.name === allowed[index])
      hashes(stem.pages, stem.channels * Math.ceil(frames * 4 / PAGE))
    }
    total += stem.channels * frames * 4
  }
  check(total === file.size)
  if (legacy) check(typeof hash === 'string' && /^[0-9a-f]{64}$/.test(hash))
  else hashes(hash, Math.ceil((44 + frames * 2 * channelsOf(state.media.get(clip.asset)!)) / PAGE))

  const selection = await excerpt(state, clip, { ...options, progress: p => progress?.(.1 * p) })
  if (legacy) check(hash === await fingerprint(selection))
  else for (let pos = 0; pos < selection.size; pos += PAGE) {
    signal?.throwIfAborted()
    check(hash[pos / PAGE] === await fingerprint(selection.slice(pos, pos + PAGE)))
  }

  const parts: StemReview['parts'] = []
  const pause = cooperate(signal)
  for (const { name, channels, pages } of stems as Stem[]) {
    const planes: Blob[] = []
    let page = 0
    for (let ch = 0; ch < channels; ++ch) {
      const parts: Blob[] = []
      for (let offset = 0; offset < frames * 4; offset += PAGE) {
        const bytes = await readBytes(file, at, Math.min(PAGE, frames * 4 - offset), signal)
        if (pages) check(pages[page++] === await fingerprint(bytes.buffer))
        const view = new DataView(bytes.buffer)
        const samples = new Float32Array(bytes.length / 4)
        for (let j = 0; j < samples.length; ++j) {
          const v = view.getFloat32(j * 4, true)
          check(Number.isFinite(v) && Math.abs(v) <= 16)
          samples[j] = v
        }
        parts.push(new Blob([samples]))
        at += bytes.length
        progress?.(.1 + .9 * (at / file.size))
        await pause()
      }
      planes.push(new Blob(parts))
    }
    parts.push({ name:labels[name] ?? name, audio: { kind:'pcm-f32', planes, frames } })
  }
  signal?.throwIfAborted()
  check(at === file.size)
  return { source:clip, model, parts }
}

// Only a partial mute would split the clip and give its ID to a different
// source window. A whole-clip mute keeps the original audio and its bounds.
export function stemMuteIssue({doc}:Snapshot,{source,original=source}:StemReview) {
  if(locked(original))return 'Unlock the source before muting or splitting this selection.'
  if(source.length!==original.length && pinnedTimeSources(doc).has(original.id))
    return 'A sample pad or reviewed dialogue take uses this clip. Keep the original intact or reassign it before splitting.'
  return ''
}

export function roomForSelection(state: Snapshot, result: StemReview, chosen: string[], mute: boolean, budget?: number) {
  const parts = result.parts.filter(p => chosen.includes(p.name))
  const channels = parts.reduce((n,p) => n + p.audio.planes.length, 0)
  if (!parts.length || parts.length !== chosen.length)
    return { bytes:0, maxFrames:0, reason:'Choose at least one part.' }
  const {source,original=source,dry} = result
  const issue=mute&&stemMuteIssue(state,result)
  if(issue)return {bytes:0,maxFrames:0,reason:issue}
  const from=source.start-original.start
  try {
    const expected=stemWindow(state,original,from,from+source.length,dry).clip
    if (expected.id!==source.id || expected.asset!==source.asset || expected.offset!==source.offset) throw Error()
  } catch {
    return {bytes:0,maxFrames:0,reason:'The source selection changed. Reopen the original clip and range.'}
  }
  return stemRoom(state,original,budget,parts.length,mute,channels,source)
}

export async function addSelection(state: Snapshot, result: StemReview, chosen: string[], mute: boolean, options: Work = {}) {
  const room = roomForSelection(state, result, chosen, mute, options.budget)
  if (room.reason) throw Error(room.reason)
  const { source:clip, original=clip, parts, model } = result
  const { doc } = state
  const source = doc.tracks.find(t => t.clips.includes(original))!
  const media = new Map(state.media)
  const additions: Track[] = []
  for (const [i,{name,audio}] of parts.entries()) {
    if (!chosen.includes(name)) continue
    options.signal?.throwIfAborted()
    check(audio.frames === clip.length)
    const asset = uid()
    media.set(asset, await forWorkspace(audio, media))
    const title = name[0].toUpperCase() + name.slice(1) + ' · ' + model
    const output: Clip = {id:uid(),asset,name:title,offset:0,length:clip.length,start:clip.start}
    if (clip.level) output.level = {...clip.level,muted:false}
    additions.push({ ...source, takeGroup:undefined, id: uid(), name: title, color: colors[i % colors.length], muted: false,
      clips: [output] })
  }
  options.signal?.throwIfAborted()
  const tracks = doc.tracks.flatMap(t => {
    if (!mute || t !== source) return [t]
    if (original.length!==clip.length) {
      // Silence only the selected interval. Its neighbours retain their rack,
      // take identity and continuous fade position on the same channel.
      const from=clip.start-original.start, to=from+clip.length
      const middle=sliceClip(original,from,clip.length)
      middle.level={...levelFor(middle),muted:true}
      const slices: Clip[]=[middle]
      if (from) slices.unshift({...sliceClip(original,0,from),id:uid()})
      if (to<original.length) slices.push({...sliceClip(original,to,original.length-to),id:uid()})
      return [{...t,clips:t.clips.flatMap(c=>c===original ? slices : [c]).sort((a,b)=>a.start-b.start)}]
    }
    const muted = { ...t, clips: [original], soloed: false, muted: true }
    if (t.clips.length === 1) return [muted]
    return [{ ...t, clips: t.clips.filter(c => c !== original) }, { ...muted, id: uid() }]
  })
  const next = { ...doc, tracks: [...tracks, ...additions] }
  validate(next, media)
  return { doc: next, media }
}

// The command-line regression harness imports every part in the verified layout.
export async function insertStems(state: Snapshot, clip: Clip, file: Blob, noncommercial: boolean, options: Work = {}) {
  const result=await readStems(state,clip,file,noncommercial,options)
  return addSelection(state,result,result.parts.map(p=>p.name),true,options)
}
