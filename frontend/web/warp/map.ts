import { validTimingGroove, type TimingGroove, grooveGridTarget, mapWarpTime } from '../../src/utils/audioWarp'
import { FRAME_LIMIT, type Session } from '../session'
import { meterAt, meterMap } from '../metronome/meterMap'
import { frameAt, QUARTER, tempoMap, unitsAt } from '../metronome/tempoMap'

import { checkMap, minSegment, type Anchor } from './recipe'
export { checkMap, maxAnchors, minSegment, maxFrames, type Anchor } from './recipe'

// A steady source spans exactly the entered number of quarter notes. Sample
// the integrated tempo clock at real changes, including off-grid clip starts.
export function fitBeats(doc:Pick<Session,'tempo'|'tempoMarkers'>,start:number,frames:number,beats:number):Anchor[] {
  if(!Number.isSafeInteger(start) || start<0 || !Number.isInteger(beats*4) || beats<.25 || beats>256)
    throw Error('Enter 0.25 to 256 quarter notes in steps of 0.25.')
  const timing=tempoMap(doc.tempo??120,doc.tempoMarkers)
  const from=unitsAt(timing,start)
  const span=beats*QUARTER
  const finish=frameAt(timing,from+span)
  if(finish>FRAME_LIMIT) throw Error('The result would extend beyond 30 minutes.')
  const map:Anchor[]=[{source:0,target:0}]
  for(let i=1;i<timing.length;i++) {
    const {frame,units,rate}=timing[i]
    if(frame<=start || rate===timing[i-1].rate) continue
    if(frame>=finish) break
    map.push({source:Math.round((units-from)/span*frames),target:frame-start})
  }
  map.push({source:frames,target:finish-start})
  checkMap(map,frames)
  return map
}

export function addAnchors(map: Anchor[], points?: number[]) {
  checkMap(map, map[map.length-1].source)
  const result = [map[0]]
  const markers = map.map((m,i) => ({...m, id:String(i)}))
  let widest = 0, midpoint = 0
  for (let i = 1; i < map.length; i++) {
    const space = Math.min(map[i].source - map[i-1].source, map[i].target - map[i-1].target)
    if (space > widest) {
      widest = space
      midpoint = Math.round((map[i].source + map[i-1].source) / 2)
    }
  }
  const candidates = points ?? [midpoint]
  for (const end of map.slice(1)) {
    for (const source of candidates) {
      const last = result[result.length-1]
      if (source - last.source < minSegment || end.source - source < minSegment) continue
      const target = Math.round(mapWarpTime(markers, source))
      if (Math.min(target - last.target, end.target - target) < minSegment) continue
      result.push({source, target})
    }
    result.push(end)
  }
  if (result.length === map.length)
    throw Error(points ? 'No new attacks fit between these anchors.' : 'Leave at least 200 ms for a new anchor.')
  checkMap(result, map[map.length-1].source)
  return result
}

// Match the desktop groove grid, including odd-step swing, but use the same
// exact frame clock as the portable metronome at project tempo transitions.
export function snapAnchors(doc: Session, start: number, points: Anchor[], step: number, strength: number, swing: number, groove?:TimingGroove) {
  if (groove && !validTimingGroove(groove)) throw Error('Invalid timing groove.')
  if (groove) step=groove.gridBeats
  const frames = points[points.length-1]?.source
  checkMap(points, frames)
  if (!Number.isSafeInteger(start) || start<0 || (!groove && ![1,0.5,0.25,1/3].includes(step)) ||
      ![strength,swing].every(n=>Number.isInteger(n) && n>=0 && n<=100))
    throw Error('Use a valid grid, strength and swing.')
  const timing = tempoMap(doc.tempo ?? 120, doc.tempoMarkers)
  const meters = meterMap(timing,doc.metronome,doc.meterMarkers)
  const spacing = Math.round(step*QUARTER)
  const next = points.map(({source,target},i)=>{
    if (!i || i===points.length-1 || !strength) return {source,target}
    const frame=start+target
    const section=meterAt(meters,frame)
    const u=unitsAt(timing,frame)-section.units
    const limit=unitsAt(timing,section.until)-section.units
    // A partial last slot ends at the new downbeat. Compare in the same
    // integer units as gridFrame so a triplet or a half-slot tie agrees.
    const before=Math.floor(u/spacing)*spacing
    const after=Math.min(before+spacing,limit)
    const nearest=u-before<after-u ? before : after
    // Swing restarts at each meter change and can never push past it.
    const targetBeat=grooveGridTarget(nearest/spacing*step,step,swing/100,groove).beat
    const swung=nearest===limit ? limit : Math.min(limit,Math.round(targetBeat*QUARTER))
    const snapped=frameAt(timing,section.units+swung)
    return {source,target:target+Math.round((snapped-frame)*strength/100)}
  })
  try { checkMap(next,frames) }
  catch { throw Error('Snapping would crowd the anchors. Reduce strength or use a finer grid.') }
  return next
}

// Capture the mean offset of each repeating slot, in quarter notes. Use
// the same meter-relative clock as snapAnchors, including tempo changes.
export function captureGroove(doc:Session,start:number,points:Anchor[],step:number,count:number):TimingGroove {
  checkMap(points,points.at(-1)?.source ?? 0)
  if(points.length<3 || !Number.isSafeInteger(start) || start<0 ||
      ![1,.5,.25,1/3].includes(step) || !Number.isInteger(count) || count<2 || count>64)
    throw Error('Choose an anchor, a grid and a length of 2–64 steps.')
  const timing=tempoMap(doc.tempo ?? 120,doc.tempoMarkers)
  const meters=meterMap(timing,doc.metronome,doc.meterMarkers)
  const offsets=Array<number>(count).fill(0), hits=Array<number>(count).fill(0)
  const spacing=Math.round(step*QUARTER)
  for (const {target} of points.slice(1,-1)) {
    const frame=start+target
    const section=meterAt(meters,frame)
    const units=unitsAt(timing,frame)-section.units
    const slot=Math.round(units/spacing), i=slot%count
    offsets[i]+=Math.max(-step*.49,Math.min(step*.49,(units-slot*spacing)/QUARTER))
    hits[i]++
  }
  return {id:crypto.randomUUID(),name:'Studio timing',gridBeats:step,
    offsets:offsets.map((offset,i)=>offset/(hits[i]||1))}
}
