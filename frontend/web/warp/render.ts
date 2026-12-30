import { checkPlacement } from '../clipLanes'
import { independent, locked, lockMessage } from '../shell/clipPolicy'
import {
  addTake, channelsOf, diskCopy, FRAME_LIMIT, PROJECT_LIMIT, readFrames, storageBytes, TRACK_LIMIT, uid, validate,
  type Clip, type Sound, type Source,
} from '../session'
import type { Snapshot } from '../library'
import type { ClipTask } from '../clipAudio'
import { checkMap, pitchMap, type Anchor, type WarpSource } from './recipe'
import type { Request, Response } from './warp.worker'

export interface Render {
  clip: Clip
  source: Source
  map: Anchor[]
  semitones?:number
  groove?:WarpSource['groove']
  sound: Sound
  before: Float32Array
  after: Float32Array
}

export function checkEdit({doc,media}: Snapshot, clip: Clip, map: Anchor[], budget: number, semitones=0) {
  const track = doc.tracks.find(t=>t.clips.includes(clip))
  if (!track) throw Error('Select the current clip again.')
  if (track.id === doc.desktop?.trackId) throw Error('The desktop print is locked.')
  if (locked(clip)) throw Error(lockMessage)
  const source = media.get(clip.asset)
  if (!source) throw Error('The clip audio is unavailable.')
  const length = checkMap(map, clip.length)
  pitchMap(map,semitones)
  if (!semitones && map.every(point=>point.source===point.target)) throw Error('Shift pitch, change the length or move a target anchor first.')
  if (clip.start + length > FRAME_LIMIT) throw Error('Keep the end within the 30-minute session.')
  checkPlacement({...track,clips:track.clips.map(c=>c===clip?{...c,length}:c)})
  if (doc.tracks.length >= TRACK_LIMIT || doc.tracks.reduce((n,t)=>n+t.clips.length,0) >= 512)
    throw Error('Free one track and one clip slot for the original audio.')
  if (!(storageBytes(media)+length*channelsOf(source)*4 <= Math.min(PROJECT_LIMIT,budget)))
    throw Error('Insufficient project space for the original and the stretched audio.')
  const level = clip.level
  if (level && clip.length !== length && (level.fadeIn || level.fadeOut)) {
    if (level.skip || level.span !== clip.length) throw Error('Reset the trimmed fades before changing length.')
    if (level.fadeIn + level.fadeOut > length) throw Error('Shorten the fades to fit the new duration.')
  }
  validate(doc, media)
  return { track, length, source }
}

export async function renderWarp(state: Snapshot, clip: Clip, map: Anchor[], budget: number, task: ClipTask, semitones=0, groove?:WarpSource['groove']): Promise<Render> {
  const { signal, progress } = task
  signal?.throwIfAborted()
  const { source } = checkEdit(state, clip, map, budget, semitones)
  const points = map.map(m=>({...m}))
  // readFrames returns independent, exact-size planes, even for trimmed
  // in-memory takes. Never transfer a project-owned buffer to the worker.
  const sound = await readFrames(source,clip.offset,clip.length)
  signal?.throwIfAborted()
  const worker = new Worker(new URL('./warp.worker.ts', import.meta.url), {type:'module'})
  let cancel: () => void
  try {
    const data = await new Promise<Extract<Response,{ sound:Sound }>>((resolve,reject)=>{
      cancel = ()=>reject(signal?.reason)
      signal?.addEventListener('abort',cancel,{once:true})
      worker.onerror = worker.onmessageerror = ()=>reject(Error('Time stretch failed. The original is unchanged.'))
      worker.onmessage = ({data}:MessageEvent<Response>)=>{
        if ('progress' in data) progress?.(data.progress)
        else if ('error' in data) reject(Error(data.error))
        else resolve(data)
      }
      worker.postMessage({sound,map:points,semitones} satisfies Request, sound.map(plane=>plane.buffer))
    })
    signal?.throwIfAborted()
    return {clip,source,map:points,semitones,groove,...data}
  } finally {
    signal?.removeEventListener('abort',cancel!)
    worker.terminate()
  }
}

export function installWarp(state: Snapshot, clip: Clip, rendered: Render, budget: number): Snapshot {
  const {doc,media} = state
  const {map, sound, semitones=0, groove} = rendered
  const {track, length, source} = checkEdit(state, clip, map, budget, semitones)
  if (rendered.clip !== clip || rendered.source !== source)
    throw Error('The source changed. Render this clip again.')
  if (sound.length !== channelsOf(source) ||
      sound.some(plane=>!(plane instanceof Float32Array) || plane.length !== length))
    throw Error('The stretched audio is incomplete.')
  const output: Clip = { id:clip.id, asset:uid(), name:clip.name, start:clip.start, offset:0, length,
    ...(clip.groupId && {groupId:clip.groupId}) }
  if (clip.level) output.level = length===clip.length ? clip.level : {...clip.level,skip:0,span:length}
  const tracks = doc.tracks.map(t=>t===track ? {...t,clips:t.clips.map(c=>c===clip ? output : c)} : t)
  const backup = addTake(doc,clip.asset,('Original · '+clip.name).slice(0,100),clip.start,clip.length).tracks.at(-1)!
  const warpSource:WarpSource={offset:clip.offset,semitones,map,...(groove && {groove})}
  tracks.push({...backup, muted:true, clips:[{...independent(clip), warpSource, id:uid()}]})
  const next = {doc:{...doc,tracks}, media:new Map(media).set(output.asset, diskCopy(sound))}
  validate(next.doc,next.media)
  return next
}
