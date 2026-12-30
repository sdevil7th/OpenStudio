import {end, FRAME_LIMIT, type Session} from '../session'
import type {Span} from '../stream/range'

export interface Marker {
  id: string
  name: string
  color: string
  from: number
  to?: number
}
export const MARKER_LIMIT = 256

export function checkMarkers(value: unknown, limit: number): asserts value is Marker[] {
  const seen = new Set<string>()
  if (!Array.isArray(value) || value.length > MARKER_LIMIT) throw Error('Use up to 256 markers and regions per project.')
  let previous = -1
  for (const item of value) {
    if (!item || typeof item !== 'object' || Array.isArray(item) ||
        !Object.keys(item).every(k => ['id','name','color','from','to'].includes(k)) ||
        typeof item.id !== 'string' || !/^[a-zA-Z0-9_-]{1,128}$/.test(item.id) || seen.has(item.id) ||
        typeof item.name !== 'string' || !item.name.trim() || item.name.length > 80 || /[\x00-\x1f\x7f]/.test(item.name) ||
        typeof item.color !== 'string' || !/^#[0-9a-f]{6}$/i.test(item.color) ||
        !Number.isSafeInteger(item.from) || item.from < 0 || item.from < previous || item.from > limit ||
        ('to' in item && (!Number.isSafeInteger(item.to) || item.to <= item.from || item.to > limit)))
      throw Error('Invalid marker name, color or position. Regions must end after they start.')
    previous = item.from
    seen.add(item.id)
  }
}

export function makeMarker(doc: Session, from: number, to?: number): Marker {
  const region = to !== undefined
  const count = (doc.markers ?? []).filter(m => (m.to !== undefined) === region).length
  return { id: crypto.randomUUID(), name: (region ? 'Region ' : 'Marker ') + (count + 1),
    from, ...(region && { to }), color: region ? '#47d7ba' : '#60a5fa' }
}

export function changeMarker(doc: Session, item: Marker, remove = false): Session {
  const markers = (doc.markers ?? []).filter(m => m.id !== item.id)
  if (!remove) markers.push(item)
  markers.sort((a, b) => a.from - b.from)
  return { ...doc, markers }
}

export function seekMarker(doc: Session, frame: number, direction: 1 | -1) {
  let next: number | undefined
  for (const m of doc.markers ?? []) {
    for (const point of [m.from, m.to]) {
      if (point !== undefined && (point - frame) * direction > 0 &&
          (next === undefined || (point - next) * direction < 0)) next = point
    }
  }
  return next
}

// A saved range is a named project region. Follow global ripple and project
// history like other regions, never persist a loop, punch arm or razor draft.
export function regionSpan(marker:Marker,duration:number):Span|undefined {
  const {from,to}=marker
  if(!Number.isSafeInteger(from) || from<0 || to===undefined || !Number.isSafeInteger(to) ||
      to<=from || to>duration || to>FRAME_LIMIT)return
  return {from,to}
}

export function saveEditRange(doc:Session,span:Span,name:string) {
  const marker={...makeMarker(doc,span.from,span.to),name:name.trim()}
  if(!regionSpan(marker,end(doc)))throw Error('Choose a range inside the current song.')
  if(doc.markers?.some(m=>m.from===span.from&&m.to===span.to&&m.name===marker.name))
    throw Error('This range already has that name. Choose the existing region or another name.')
  const next=changeMarker(doc,marker)
  checkMarkers(next.markers,FRAME_LIMIT)
  return {doc:next,id:marker.id}
}
