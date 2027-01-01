import { frameAt, QUARTER, unitsAt, type TempoMap } from './tempoMap'
import { defaults } from './preferences'

export interface Signature { numerator:number; denominator:number }
export interface Meter extends Signature { accents:boolean[] }
export interface MeterMarker extends Meter { id:string; frame:number }
export const METER_LIMIT=256

export function validSignature(m:Signature) {
  return Number.isInteger(m.numerator) && m.numerator>=1 && m.numerator<=32 &&
    [1,2,4,8,16,32].includes(m.denominator)
}

export function checkMeters(list:unknown,limit:number):asserts list is MeterMarker[] {
  if(!Array.isArray(list) || list.length>METER_LIMIT) throw Error('Use at most 256 time signature changes.')
  const ids=new Set<string>()
  let last=0
  for(const m of list) {
    if(!m || typeof m!=='object' || Array.isArray(m) || Object.keys(m).length!==5 ||
      typeof m.id!=='string' || !/^[a-zA-Z0-9_-]{1,80}$/.test(m.id) || ids.has(m.id) ||
      !Number.isSafeInteger(m.frame) || m.frame<=last || m.frame>=limit || !validSignature(m) ||
      !Array.isArray(m.accents) || m.accents.length!==m.numerator || m.accents[0]!==true ||
      !Array.from(m.accents).every(v=>typeof v==='boolean'))
      throw Error('Invalid time signature change. Use unique positions after the start and before 30 minutes.')
    ids.add(m.id)
    last=m.frame
  }
}

export function resizeMeter(meter:Meter,numerator:number,denominator:number):Meter {
  return {numerator,denominator,accents:Array.from({length:numerator},(_,i)=>!i || !!meter.accents[i])}
}

export interface Section extends Meter {
  frame:number; until:number; units:number; beat:number; bar:number
}
export type MeterMap=readonly Section[]

// Each change starts a bar, including the same signature after a pickup.
// Count only bar lines that actually rounded to a frame before the change.
// The marker and the preceding rounded boundary must never count twice.
export function sectionStep(map:TempoMap,s:Section,frame:number,spacing:number) {
  return Math.ceil((unitsAt(map,frame+.5)-s.units)/spacing)-1
}
export function meterMap(map:TempoMap,base:Meter=defaults,changes:MeterMarker[]=[]):MeterMap {
  const result:Section[]=[]
  function append(m:Meter,frame:number) {
    const prev=result[result.length-1]
    let bar=1
    if(prev) {
      prev.until=frame
      bar=prev.bar+sectionStep(map,prev,frame-1,prev.beat*prev.numerator)+1
    }
    const {numerator,denominator,accents}=m
    result.push({frame,until:Infinity,units:unitsAt(map,frame),beat:4*QUARTER/denominator,bar,numerator,denominator,accents})
  }
  append(base,0)
  for(const point of changes) append(point,point.frame)
  return result
}

// No allocation in this lookup or in sectionStep. Both run in the worklet.
export function meterAt(meters:MeterMap,frame:number) {
  let lo=0,hi=meters.length
  while(lo+1<hi) {
    const mid=(lo+hi)>>1
    if(meters[mid].frame<=frame) lo=mid
    else hi=mid
  }
  return meters[lo]
}
export function barCount(map:TempoMap,meters:MeterMap,frames:number) {
  const s=meterAt(meters,frames-1)
  return s.bar+sectionStep(map,s,frames-1,s.beat*s.numerator)
}
export function barStart(map:TempoMap,meters:MeterMap,bar:number) {
  let section=meters[0]
  for(const next of meters) {
    if(next.bar>bar) break
    section=next
  }
  return frameAt(map,section.units+(bar-section.bar)*section.beat*section.numerator)
}
