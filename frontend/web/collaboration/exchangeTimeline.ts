import { defaults } from '../metronome/preferences'
import { FRAME_LIMIT, uid, type Session } from '../session'
import { checkMarkers, type Marker } from '../shell/markers'

export type TimelineChoice = { timing?:boolean; markers?:string[] }

function select(doc:Session,ids:string[]) {
  const selected=new Set(ids)
  const rows=doc.markers?.filter(m=>selected.has(m.id))??[]
  if(ids.length!==selected.size || rows.length!==ids.length) throw Error('Choose available markers once.')
  return rows
}

// Build an allowlist. A saved click can include recorded PCM or point to a
// printed track. None of that, including the original IDs, belongs in an invite.
export function sendTimeline(doc:Session,choice:TimelineChoice) {
  const copy:Partial<Session>={}
  if (choice.timing) {
    const {numerator,denominator,accents}=doc.metronome??defaults
    copy.metronome={...defaults,numerator,denominator,accents:accents.slice()}
    if(doc.tempoMarkers?.length) copy.tempoMarkers=doc.tempoMarkers.map(({frame,tempo})=>({id:uid(),frame,tempo}))
    if(doc.meterMarkers?.length) copy.meterMarkers=doc.meterMarkers.map(m=>({
      id:uid(),frame:m.frame,numerator:m.numerator,denominator:m.denominator,accents:m.accents.slice(),
    }))
  }
  if (choice.markers?.length) copy.markers=select(doc,choice.markers).map(({name,color,from,to})=>
    ({id:uid(),name,color,from,...(to!==undefined && {to})}))
  return copy
}

export function validTimeline(doc:Session) {
  const m=doc.metronome
  if(m && (m.regular!==defaults.regular || m.accent!==defaults.accent || m.volume!==defaults.volume || 'print' in m))
    return false
  if(!m && (doc.meterMarkers || doc.tempoMarkers)) return false
  return !!(m || doc.markers?.length) &&
    !doc.markers?.some(marker=>/[\u202a-\u202e\u2066-\u2069]/.test(marker.name))
}

function beats(doc:Session) {
  const m=doc.metronome??defaults
  return JSON.stringify([doc.tempo??120,m.numerator,m.denominator,m.accents,
    doc.tempoMarkers?.map(c=>[c.frame,c.tempo])??[],
    doc.meterMarkers?.map(c=>[c.frame,c.numerator,c.denominator,c.accents])??[]])
}

export function timingConflict(original:Session,reply:Session) {
  return reply.metronome ? beats(original)!==beats(reply) : (original.tempo??120)!==(reply.tempo??120)
}

export function present(doc:Session,m:Marker) {
  return !!doc.markers?.some(r=>r.id===m.id || (r.from===m.from && r.to===m.to && r.name===m.name))
}

export function addCues(current:Session,incoming:Session,ids:string[]):Session {
  if(!ids.length) return current
  const rows=select(incoming,ids)
  if(rows.some(m=>present(current,m))) throw Error('A chosen marker is already present.')
  const markers=[...(current.markers??[]),...rows].sort((a,b)=>a.from-b.from)
  checkMarkers(markers,FRAME_LIMIT)
  return {...current,markers}
}
