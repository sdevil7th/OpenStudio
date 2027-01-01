// One unit is one 48 kHz frame at 0.1 BPM. Integrating a segment means
// multiplying integers. A quarter note always has exactly 28,800,000 units.
// Never round to frames per beat, even when a change falls between clicks.
export const QUARTER = 48000 * 60 * 10
export const TEMPO_LIMIT = 256
export interface TempoMarker { id:string; frame:number; tempo:number }
export interface Segment { frame:number; units:number; rate:number; marker?:boolean }
export type TempoMap = readonly Segment[]

export const markerLimits = { min:10, max:300, step:.1 }
export function validMarkerTempo(value:number) {
  return typeof value==='number' && value>=markerLimits.min && value<=markerLimits.max && Number.isInteger(value*10)
}
export function checkTempoMarkers(markers:unknown, limit:number):asserts markers is TempoMarker[] {
  if (!Array.isArray(markers) || markers.length>TEMPO_LIMIT)
    throw Error('Use at most '+TEMPO_LIMIT+' tempo markers.')
  let last=-1
  const ids=new Set<string>()
  for (const marker of markers) {
    if (!marker || typeof marker!=='object' || Object.keys(marker).length!==3 ||
      typeof marker.id!=='string' || !/^[a-zA-Z0-9_-]{1,80}$/.test(marker.id) || ids.has(marker.id) ||
      !Number.isSafeInteger(marker.frame) || marker.frame<=last || marker.frame>=limit ||
      !validMarkerTempo(marker.tempo))
      throw Error('Invalid tempo marker. Use unique positions before 30 minutes and 10–300 BPM in steps of 0.1.')
    last=marker.frame
    ids.add(marker.id)
  }
}

// Plain records can be cloned once into a worklet. Neither lookup allocates.
export function tempoMap(tempo:number, markers:readonly TempoMarker[]=[]):TempoMap {
  const map:Segment[]=[{frame:0,units:0,rate:Math.round(tempo*10)}]
  for (const marker of markers) {
    const last=map[map.length-1]
    const units=last.units+(marker.frame-last.frame)*last.rate
    const change={frame:marker.frame,units,rate:Math.round(marker.tempo*10),marker:true}
    if (marker.frame===0) map[0]=change
    else map.push(change)
  }
  return map
}

function segment(map:TempoMap, field:'frame'|'units', at:number) {
  let lo=0,hi=map.length
  while (lo+1<hi) {
    const mid=(lo+hi)>>1
    if(map[mid][field]<=at) lo=mid
    else hi=mid
  }
  return map[lo]
}
export function mappedTempoActive(map:TempoMap,frame:number) {
  return !!segment(map,'frame',frame).marker
}
export function tempoAt(map:TempoMap,frame:number) {
  return segment(map,'frame',frame).rate/10
}
export function unitsAt(map:TempoMap,frame:number) {
  const part=segment(map,'frame',frame)
  return part.units+(frame-part.frame)*part.rate
}
export function frameAt(map:TempoMap,units:number) {
  const part=segment(map,'units',units)
  return part.frame+Math.round((units-part.units)/part.rate)
}
// Last boundary rounding to the current or an earlier frame. A half-frame
// tie belongs to the next frame. Marker positions are always whole frames.
export function stepAt(map:TempoMap,frame:number,interval:number) {
  return Math.ceil(unitsAt(map,frame+.5)/interval)-1
}

// Fixed-tempo pattern and transcription tools sample one rate at the source
// position. Preserve a previously printed pattern's own BPM when reopening.
export function tempoAtPosition(project:{tempo?:number;tempoMarkers?:TempoMarker[]},frame:number) {
  const base=project.tempo??120
  return project.tempoMarkers?.length ? tempoAt(tempoMap(base,project.tempoMarkers),frame) : base
}
