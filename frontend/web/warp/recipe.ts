import { validTimingGroove, type TimingGroove, validateWarpMap } from '../../src/utils/audioWarp'
import { RATE } from '../rate'

export interface Anchor { source: number; target: number }
export const maxFrames = RATE * 120
export const minSegment = RATE / 10
export const maxAnchors = 64

// The desktop validator takes seconds. The portable map keeps integral
// positions throughout, including the end-exclusive source and target.
export function checkMap(map: Anchor[], frames: number) {
  if (!Array.isArray(map) || map.length < 2 || map.length > maxAnchors + 2)
    throw Error('Use at most 64 interior anchors.')
  if (!Number.isSafeInteger(frames) || frames < minSegment || frames > maxFrames)
    throw Error('Select 0.1 to 120 seconds of audio.')
  const markers = map.map(({ source, target }, i) => {
    if (!Number.isSafeInteger(source) || !Number.isSafeInteger(target))
      throw Error('Enter each time in seconds or whole frames.')
    return { source: source / RATE, target: target / RATE, id: String(i) }
  })
  const problem = validateWarpMap(markers, frames / RATE, RATE)
  if (problem) throw Error(problem)
  const length = map[map.length - 1].target
  if (length > maxFrames) throw Error('Keep the stretched audio within 120 seconds.')
  for (let i = 1; i < map.length; i++) {
    const input = map[i].source - map[i-1].source
    const output = map[i].target - map[i-1].target
    if (Math.min(input, output) < minSegment)
      throw Error('Keep at least 100 ms between anchors and each edge.')
    if (output * 2 < input || output > input * 2)
      throw Error('Keep each segment between half and twice its original length.')
  }
  return length
}

// Shift pitch by reading faster/slower before WSOLA. Move *source* anchors
// onto that intermediate clock. Output coordinates always stay in project frames.
export function pitchMap(points: Anchor[], semitones: number) {
  if (!Number.isInteger(semitones) || semitones < -12 || semitones > 12)
    throw Error('Choose a pitch shift of −12 to +12 whole semitones.')
  if (!semitones) return points
  const ratio=2**(semitones/12)
  const map=points.map(p=>({source:Math.round(p.source/ratio),target:p.target}))
  try { checkMap(map,map[map.length-1].source) }
  catch { throw Error('Reduce pitch or stretch, or move the anchors farther apart. The intermediate audio also needs 100 ms–120 s and a 50–200% stretch per segment.') }
  return map
}

export interface WarpSource {
  // A trimmed rack print may expose only a small part of the original map.
  // Keep its full source anchor on the dry clock when rebasing would cut it.
  dryClock?:true
  offset:number
  semitones:number
  map:Anchor[]
  groove?:TimingGroove
}

export function readWarp(value:unknown): WarpSource {
  const v=value as WarpSource
  if (!v || !Number.isSafeInteger(v.offset) || v.offset<0 || v.offset>RATE*1800 ||
    !Array.isArray(v.map) || v.map.length<2 || v.map.length>maxAnchors+2 ||
    (v.dryClock!==undefined && v.dryClock!==true) ||
    Object.keys(v).some(k=>!['offset','semitones','map','groove','dryClock'].includes(k)) ||
    v.map.some(m=> !m || Object.keys(m).some(k=>k!=='source' && k!=='target')) ||
    (v.groove!==undefined && (!validTimingGroove(v.groove) ||
      Object.keys(v.groove).some(k=>!['id','name','gridBeats','offsets','velocities'].includes(k)))))
    throw Error('Invalid saved warp settings.')
  checkMap(v.map,v.map[v.map.length-1].source)
  pitchMap(v.map,v.semitones)
  return v
}

// Rack processing never changes length. Convert the anchor exactly once
// through the dry origin, keeping the legacy representation for full prints.
export function rebaseWarp(saved:WarpSource,previousOffset:number,next?:{offset:number;length:number}):WarpSource {
  const {dryClock,...base}=saved
  const absolute=base.offset+(dryClock?0:previousOffset)
  if(!next)return {...base,offset:absolute}
  const local=absolute-next.offset
  if(local>=0 && local+base.map[base.map.length-1].source<=next.length)return {...base,offset:local}
  return {...base,dryClock:true,offset:absolute}
}

// Keep the original map immutable so a later untrim can still recover it.
// Project both cut points on the saved clock before subtracting the origin.
// Rounding each retained segment instead can move the last anchor by frames.
export function recallWarp(saved:WarpSource,offset:number,length:number): WarpSource | undefined {
  const {map}=saved
  const end=map[map.length-1].source
  const from=offset-saved.offset
  const to=from+length
  if(!Number.isSafeInteger(from) || !Number.isSafeInteger(to) || from<0 || to>end || length<minSegment)
    return undefined
  if(from===0 && to===end)return saved
  function targetAt(frame:number) {
    const i=map.findIndex(point=>point.source>=frame)
    const b=map[i]
    if(b.source===frame)return b.target
    const a=map[i-1]
    return a.target+Math.round((frame-a.source)*(b.target-a.target)/(b.source-a.source))
  }
  const start=targetAt(from)
  const points:Anchor[]=[
    {source:0,target:0},
    ...map.filter(p=>p.source>from && p.source<to)
      .map(p=>({source:p.source-from,target:p.target-start})),
    {source:length,target:targetAt(to)-start},
  ]
  try {
    checkMap(points,length)
    pitchMap(points,saved.semitones)
  } catch {
    // Do not silently drop a short segment or change the saved pitch.
    return undefined
  }
  return {...saved,offset,map:points}
}
