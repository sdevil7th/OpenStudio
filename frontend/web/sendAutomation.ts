import type { Point, Track } from './session'
import type { Lane } from './mixerAutomation'

// Automation follows a source and destination, independently of the order
// of sends or which routes are currently recalled by a mix snapshot.
export interface SendLines { bus:number; automation?:Point[]; panLine?:Point[] }
function check(value:unknown):asserts value {
  if(!value) throw Error('Invalid send automation.')
}
export function checkSendLines(lines:unknown,frameLimit:number):asserts lines is SendLines[] {
  check(Array.isArray(lines) && lines.length>=1 && lines.length<=4)
  const used=new Set<number>()
  for(const row of lines) {
    check(row && typeof row==='object' && !Array.isArray(row) && Number.isInteger(row.bus) &&
      row.bus>=0 && row.bus<4 && !used.has(row.bus) && (row.automation || row.panLine) &&
      Object.keys(row).every(k=>['bus','automation','panLine'].includes(k)))
    used.add(row.bus)
    for(const lane of ['automation','panLine'] as const) {
      const points=row[lane]
      if(points===undefined) continue
      check(Array.isArray(points) && points.length>0 && points.length<=128)
      let frame=-1
      for(const p of points) {
        check(p && Object.keys(p).length===2 && Number.isSafeInteger(p.frame) &&
          p.frame>frame && p.frame<=frameLimit && Number.isFinite(p.gain) && p.gain<=1 &&
          p.gain>=(lane==='panLine'?-1:0))
        frame=p.frame
      }
    }
  }
}

export function destinations(track:Track,includeInactive=false) {
  const ids=new Set(track.sends?.map(s=>s.bus))
  if(includeInactive) for(const bank of track.sendLines??[]) ids.add(bank.bus)
  return [...ids].sort().map(bus=>({
    bus,label:'Send '+(bus+1)+(track.sends?.some(s=>s.bus===bus)?'':' · inactive')
  }))
}

export function laneData(track:Track,lane:Lane,bus?:number) {
  return bus===undefined?track[lane]:track.sendLines?.find(row=>row.bus===bus)?.[lane]
}

export function editLane(track:Track,lane:Lane,points:Point[],bus?:number):Partial<Track> {
  if(bus===undefined) return {[lane]:points}
  const current=track.sendLines?.find(row=>row.bus===bus)
  const row:SendLines={...current,bus,[lane]:points.length?points:undefined}
  const lines=track.sendLines?.filter(row=>row.bus!==bus)??[]
  if(row.automation || row.panLine) lines.push(row)
  return {sendLines:lines.length ? lines.sort((a,b)=>a.bus-b.bus) : undefined}
}
