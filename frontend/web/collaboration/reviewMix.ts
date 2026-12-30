import type { Session } from '../session'
import { feedsGroup, groups } from '../groups'
import { timelineId } from './review'

// This local signature is intentionally separate from the notes' timeline.
// Preserve compatibility of saved notes and let peers review timing even if
// they have changed the mixer. A route change invalidates every pending strip
// proposal, including a master or group fed by a different set of tracks.
export function mixTopology(doc:Session) {
  return JSON.stringify([
    doc.id,
    doc.tracks.map(t=>[t.id,t.bus,!!t.mainOff,!!t.phase,
      (t.sends??[]).map(s=>[s.bus,s.pre,s.muted,!!s.phase,...(s.preFx?[true]:[])]),
      ...(t.duck?[t.duck.key]:[]),...(t.soloSafe?[true]:[])]),
    groups(doc).map(b=>b.output),
  ])
}

// Only the digest is shared, and only in an explicitly approved proposal.
// Fader values, names, media, and automation do not belong in this check.
export async function routingId(topology:string) {
  const bytes=new TextEncoder().encode('OpenStudio mix routes 1\n'+topology)
  const digest=await crypto.subtle.digest('SHA-256',bytes)
  return Array.from(new Uint8Array(digest),b=>b.toString(16).padStart(2,'0')).join('')
}

export type Control='volume'|'pan'|'mute'|'solo'|'mono'
export type Change=readonly [strip:number,control:Control,before:number,after:number]
export const master=36, firstBus=32, maxChanges=8
const normal:Control[]=['volume','pan','mute','solo']
const main:Control[]=['volume','mute','mono']
export const controls=(strip:number)=>strip===master?main:normal
export const titles={volume:'Volume',pan:'Balance',mute:'Mute',solo:'Solo',mono:'Mono'}
export const key=([i,c]:Change)=>i+'/'+c
const level=(value:unknown,c:Control)=>typeof value==='number' && value<=1 && value>=(c==='pan'?-1:0)
  && (c==='volume'||c==='pan'||Number.isInteger(value))

export function checkChanges(input:unknown):asserts input is Change[] {
  if(!Array.isArray(input) || !input.length || input.length>maxChanges ||
    !Array.from(input).every(row=>{
      if(!Array.isArray(row) || row.length!==4) return false
      const [i,c,a,b]=row
      return Number.isInteger(i) && i>=0 && i<=master && controls(i).includes(c)
        && level(a,c) && level(b,c) && a!==b && Math.round(b*100)/100===b
    }) || new Set(input.map(key)).size!==input.length) throw Error('Invalid mix changes.')
}

export function stripNames(doc:Session) {
  const names=new Map(doc.tracks.map((t,i)=>[i,(i+1)+' · '+t.name]))
  doc.buses?.forEach((bus,i)=>{
    if(feedsGroup(doc,i)) names.set(firstBus+i,'Bus '+(i+1)+' · '+bus.name)
  })
  names.set(master,'Master')
  return names
}

export function readMix(doc:Session,i:number,c:Control):number|undefined {
  if(i===master) return c==='volume'?doc.master??1:c==='mute'?+!!doc.masterMuted:+!!doc.masterMono
  const strip=i<firstBus?doc.tracks[i]:doc.buses?.[i-firstBus]
  if(!strip || i>=firstBus && !feedsGroup(doc,i-firstBus)) return
  return c==='volume'?('volume' in strip?strip.volume:strip.gain):c==='pan'?strip.pan??0:
    c==='mute'?+strip.muted:+!!strip.soloed
}

export function changeMix(doc:Session,changes:Change[],strip:number,c:Control,after:number):Change[] {
  const next=changes.filter(([i,k])=>i!==strip || k!==c)
  const before=readMix(doc,strip,c)
  if(before===undefined) throw Error('The channel is unavailable.')
  if(before!==after) next.push([strip,c,before,after])
  if(next.length>maxChanges) throw Error('Keep up to eight controls per proposal.')
  if(next.length) checkChanges(next)
  return next
}

export const conflict=(doc:Session,[i,c,before]:Change)=>readMix(doc,i,c)!==before

export function applyMix(doc:Session,changes:Change[]) {
  checkChanges(changes)
  if(changes.some(change=>conflict(doc,change))) throw Error('Mixer values changed. Review a fresh proposal.')
  let next=doc
  for(const [strip,c,,after] of changes) {
    if(strip===master) {
      next=c==='volume'?{...next,master:after}:c==='mute'?{...next,masterMuted:!!after}:{...next,masterMono:!!after}
    } else {
      const patch=c==='pan'?{pan:after}:c==='mute'?{muted:!!after}:c==='solo'?{soloed:!!after}:
        strip<firstBus?{volume:after}:{gain:after}
      if(strip<firstBus) next={...next,tracks:next.tracks.map((t,i)=>i===strip?{...t,...patch}:t)}
      else next={...next,buses:next.buses?.map((b,i)=>i===strip-firstBus?{...b,...patch}:b)}
    }
  }
  return next
}

// Only immutable rows from the accepted offer may be applied. A different
// track order, changed timeline or changed local level never silently wins.
export async function acceptMix(doc:Session,timeline:string,routing:string,proposal:Change[],selection:Change[]) {
  checkChanges(proposal)
  if(!selection.every(row=>proposal.includes(row))) throw Error('Select the current proposal.')
  if(await timelineId(doc)!==timeline) throw Error('The timeline changed. Reopen the matching copy.')
  if(await routingId(mixTopology(doc))!==routing) throw Error('Mixer routing changed. Reopen the matching copy.')
  return applyMix(doc,selection)
}
