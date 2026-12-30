import { addCues, sendTimeline, timingConflict, validTimeline, type TimelineChoice } from './exchangeTimeline'
import { validatePattern } from '../instruments/pattern'
import type { Snapshot } from '../library'
import { archiveAsync, unpack } from '../archive'
import { importCode, ledgerHash, seal, unseal } from '../sync/private'
import { bounded, channelsOf, framesOf, isDisk, storageBytes, uid, validate, type Clip, type Media,
  type Session, type Track, type Source } from '../session'

type Remix={scope:'private-return';title:string;credit:string}
type ExchangeChoice=TimelineChoice & {patternTracks?:string[];remix?:Remix}
type Names={from:string;to:string;note:string}
interface Header extends Names {
  format:'OpenStudio exchange 1'|'OpenStudio exchange 2'|'OpenStudio exchange 3'|'OpenStudio exchange 4'
  remix?:Remix
  kind:'invitation'|'proposal'
  id:string
  invitation:string
  project:string
  base:string
}
export interface Package {info:Header;snapshot:Snapshot}
export type Review={status:'invitation'|'reply'|'match'|'conflict';detail:string;duplicates:string[]}

const frameLimit=128*1048576
export const packageLimit=frameLimit+4*1048576
const uuid=/^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/
const fingerprint=/^[0-9a-f]{64}$/
const magic='OSCOLLAB'
const encoder=new TextEncoder()
function check(ok:unknown,reason='Invalid collaboration file. Keep the original session.'):asserts ok {
  if(!ok) throw Error(reason)
}
export function remixCredit(h:Header){
  if(!h.remix) return ''
  const owner=h.kind==='invitation'?h.from:h.to
  const recipient=h.kind==='invitation'?h.to:h.from
  return ['Private remix · '+h.remix.title,'Credit · '+h.remix.credit,
    owner+' invites '+recipient+' to remix the selected material privately and return it to '+owner+'.',
    'No permission to publish, distribute or share onward.',
    'Invitation · '+h.invitation,'Source revision · '+h.base].join('\n')
}
function validateHeader(h:Header) {
  const remix=h?.format==='OpenStudio exchange 4'
  if(remix){
    const r=h.remix
    check(r && typeof r==='object' && Object.keys(r).length===3 && r.scope==='private-return' &&
      [r.title,r.credit].every(s=>typeof s==='string' && !!s.trim() && s.length<=120 && !/[\x00-\x1f\x7f\u202a-\u202e\u2066-\u2069]/.test(s)),
      'Add a source title and credit of up to 120 characters each.')
  } else check(!Object.hasOwn(h??{},'remix'))
  check((h?.format==='OpenStudio exchange 1' || h?.format==='OpenStudio exchange 2' || h?.format==='OpenStudio exchange 3'||remix) && Object.keys(h).length===(remix?10:9) &&
    (h.kind==='invitation' || h.kind==='proposal') &&
    (h.kind==='invitation')===(h.id===h.invitation) &&
    [h.id,h.invitation].every(id=>typeof id==='string' && uuid.test(id)) &&
    [h.base,h.project].every(hash=>typeof hash==='string' && fingerprint.test(hash)))
  check([h.from,h.to].every(n=>typeof n==='string' && n.trim() && n.length<=64 && !/[\x00-\x1f\x7f]/.test(n)) &&
    typeof h.note==='string' && h.note.length<=1200 && !/[\x00-\x08\x0b-\x1f\x7f]/.test(h.note),
    'Provide names up to 64 characters and a note up to 1,200 characters.')
}
async function hash(text:string) {
  const digest=await crypto.subtle.digest('SHA-256',encoder.encode(text))
  return Array.from(new Uint8Array(digest),b=>b.toString(16).padStart(2,'0')).join('')
}
async function revision({doc,media}:Snapshot,signal?:AbortSignal) {
  // Includes mix settings, reads trimmed sources and dry audio locally. Only
  // this digest and the selected audible spans enter the encrypted exchange.
  const digest=await ledgerHash(await archiveAsync(doc,media,signal))
  signal?.throwIfAborted()
  return hash(digest)
}
function excerpt(source:Source,start:number,length:number):Source {
  const planes=isDisk(source)?source.planes.map(p=>p.slice(start*4,(start+length)*4)):
    source.map(p=>new Blob([p.slice(start,start+length)]))
  return {kind:'pcm-f32',planes,frames:length}
}
function selection(tracks:Track[],ids:string[]) {
  const wanted=new Set(ids)
  const result=tracks.filter(t=>wanted.has(t.id))
  check(result.length && result.length===ids.length && wanted.size===ids.length,'Choose available tracks to share or accept.')
  return result
}
// Splitting or trimming can hide notes outside the shared PCM span even
// when the original pattern is still editable locally.
export function editablePattern(clip:Clip,media:Media) {
  const sound=media.get(clip.asset)
  return !!(clip.pattern && sound && !clip.processing && clip.offset===0 && clip.length===framesOf(sound))
}
function subset({doc,media}:Snapshot,ids:string[],info:Header,choice:ExchangeChoice):Snapshot {
  const cuesOnly=info.kind==='proposal' && !ids.length && !!choice.markers?.length
  const selected=cuesOnly?[]:selection(doc.tracks,ids)
  const patterns=new Set(choice.patternTracks)
  if(choice.patternTracks?.length) {
    for(const track of selection(selected,choice.patternTracks))
      check(track.clips.some(c=>editablePattern(c,media)),'Choose a track with a complete instrument pattern.')
  }
  const used:Media=new Map()
  let bytes=0
  const tracks=selected.map((track):Track=>{
    const clips=track.clips.map(clip=>{
      const source=media.get(clip.asset)!
      bytes+=clip.length*channelsOf(source)*4
      check(bytes<=frameLimit,'Select fewer tracks. A single exchange supports up to 128 MiB of clip audio.')
      const asset=uid()
      used.set(asset,excerpt(source,clip.offset,clip.length))
      const recipe=patterns.has(track.id) && editablePattern(clip,media)
      return {id:uid(),name:clip.name,asset,start:clip.start,length:clip.length,offset:0,
        ...(recipe && {pattern:validatePattern(clip.pattern)}),...(clip.level && {level:clip.level})}
    })
    return {id:uid(),name:track.name,color:track.color,volume:track.volume,
      pan:track.pan ?? 0,muted:track.muted,soloed:false,...(track.layers && {layers:true}),clips}
  })
  const copy:Session={id:info.id,name:'Session with '+info.from,tracks,tempo:doc.tempo??120,...sendTimeline(doc,choice)}
  if(choice.timing || choice.markers?.length) check(validTimeline(copy),'Check shared markers for unsupported text.')
  validate(copy,used)
  return {doc:copy,media:used}
}

export async function compose(current:Snapshot,ids:string[],names:Names,code:string,reply?:Package,signal?:AbortSignal,choice:ExchangeChoice={}) {
  const key=await importCode(code.trim())
  validate(current.doc,current.media)
  const id=uid()
  if(reply) check(reply.info.kind==='invitation' && reply.info.id===current.doc.id,
    'Open this invitation’s editable copy before preparing a reply.')
  check(!reply || !choice.remix,'A reply cannot change the remix permission.')
  if(reply?.info.remix) check(names.from.trim()===reply.info.to && names.to.trim()===reply.info.from,
    'Reply to the original remix invitation using the invited names.')
  const remix=reply?.info.remix??choice.remix
  const format=remix?'OpenStudio exchange 4':choice.patternTracks?.length?'OpenStudio exchange 3':choice.timing || choice.markers?.length?'OpenStudio exchange 2':'OpenStudio exchange 1'
  const info:Header={format,...(remix && {remix}),kind:reply?'proposal':'invitation',id,
    from:names.from.trim(),to:names.to.trim(),note:names.note.trim(),
    invitation:reply?.info.id??id,project:reply?.info.project??await hash(current.doc.id),
    base:reply?.info.base??await revision(current,signal)}
  validateHeader(info)
  const {doc,media}=subset(current,ids,info,choice)
  const zip=await archiveAsync(doc,media,signal)
  const header=encoder.encode(JSON.stringify(info))
  const prefix=new Uint8Array(12)
  prefix.set(encoder.encode(magic))
  new DataView(prefix.buffer).setUint32(8,header.length)
  check(header.length<=8192 && zip.size+header.length+12<packageLimit-4096)
  signal?.throwIfAborted()
  return seal(new Blob([prefix,header,zip]),key)
}

export async function readPackage(file:Blob,code:string,signal?:AbortSignal):Promise<Package> {
  check(file.size<=packageLimit && file.size>48,'Choose a collaboration file up to 132 MiB.')
  const data=await unseal(file,await importCode(code.trim()))
  signal?.throwIfAborted()
  check(data.size>12 && await data.slice(0,8).text()===magic,'Choose a Studio invitation or proposed takes file.')
  const n=new DataView(await data.slice(8,12).arrayBuffer()).getUint32(0)
  check(n>0 && n<=8192 && 12+n<data.size)
  const info=JSON.parse(await data.slice(12,12+n).text()) as Header
  validateHeader(info)
  const snapshot=await unpack(data.slice(12+n),signal)
  const {doc,media}=snapshot
  const fields=['id','name','tempo','tracks']
  const editable=info.format==='OpenStudio exchange 3'||!!info.remix
  if(info.format==='OpenStudio exchange 3') check(doc.tracks.some(t=>t.clips.some(c=>editablePattern(c,media))))
  if(info.format==='OpenStudio exchange 2' || (editable && (doc.metronome || doc.markers))) {
    check(validTimeline(doc))
    fields.push('markers','metronome','tempoMarkers','meterMarkers')
  }
  const cuesOnly=info.kind==='proposal' && !!doc.markers?.length && !media.size
  check(doc.id===info.id && (doc.tracks.length>0 || cuesOnly) && storageBytes(media)<=frameLimit &&
    Object.keys(doc).every(k=>fields.includes(k)))
  const seen=new Set<string>()
  for (const t of doc.tracks) {
    check(uuid.test(t.id) && !t.soloed && t.clips.length && Object.keys(t).every(k=>
      ['id','name','color','volume','pan','muted','soloed','clips','layers'].includes(k)))
    for (const c of t.clips) {
      check(uuid.test(c.id) && uuid.test(c.asset) && !seen.has(c.asset) && !c.processing && (!c.pattern || (editable && editablePattern(c,media))) &&
        c.offset===0 && c.length===framesOf(media.get(c.asset)!))
      seen.add(c.asset)
    }
  }
  check(seen.size===media.size)
  // Never pass through notes from a file. Derive this local record from
  // the reviewed header only after the shared document allowlist passes.
  if(info.remix) doc.notes=remixCredit(info)
  return {info,snapshot}
}

export async function examine(current:Snapshot,incoming:Package,signal?:AbortSignal):Promise<Review> {
  const {info,snapshot}=incoming
  if(info.kind==='invitation') return info.id===current.doc.id
    ? {status:'reply',detail:'This invitation belongs to your current copy. Choose your takes to return.',duplicates:[]}
    : {status:'invitation',detail:'Opening this copy switches projects. Keep the original invitation and code for your reply.',duplicates:[]}
  check(await hash(current.doc.id)===info.project,'Open the project that sent this invitation to review these takes.')
  const existing=new Set(current.doc.tracks.map(t=>t.id))
  const duplicates=snapshot.doc.tracks.filter(t=>existing.has(t.id)).map(t=>t.id)
  if(!snapshot.doc.tracks.length) return {status:'match',duplicates,
    detail:'Marker reply without audio. Review the times before adding markers. Your grid stays unchanged.'}
  if(timingConflict(current.doc,snapshot.doc)) return {status:'conflict',duplicates,
    detail:'The musical grid changed. Proposed takes will be muted at their original times. The project tempo and meter will stay unchanged.'}
  return info.base===await revision(current,signal)
    ? {status:'match',detail:'Base revision matches. Selected takes will be added on separate tracks in one Undo step.',duplicates}
    : {status:'conflict',detail:'This project changed after the invitation. Keep proposed takes as muted alternatives to compare without replacing your work.',duplicates}
}

export async function accept(current:Snapshot,incoming:Package,ids:string[],budget:number,signal?:AbortSignal,cues:string[]=[]) {
  check(incoming.info.kind==='proposal','Open an invitation as a separate project.')
  const review=await examine(current,incoming,signal)
  check(!ids.some(id=>review.duplicates.includes(id)),'Already added. Choose a different take.')
  const media=new Map(current.media)
  const additions=(cues.length && !ids.length ? [] : selection(incoming.snapshot.doc.tracks,ids)).map(track=>{
    for (const clip of track.clips) {
      check(!media.has(clip.asset),'A take is already present. Your tracks were kept.')
      media.set(clip.asset,bounded(incoming.snapshot.media.get(clip.asset)!,media))
    }
    if (review.status==='conflict')
      return {...track,name:('Alternate · '+track.name).slice(0,100),muted:true}
    return track
  })
  const doc=addCues({...current.doc,tracks:[...current.doc.tracks,...additions]},incoming.snapshot.doc,cues)
  if(incoming.info.remix && additions.length){
    const credit=remixCredit(incoming.info)
    if(!doc.notes?.includes(credit)){
      const notes=[doc.notes,credit].filter(Boolean).join('\n\n')
      check(notes.length<=4096,'Save a copy and shorten project notes before adding the remix credit.')
      doc.notes=notes
    }
  }
  check(storageBytes(media)<=budget,'These takes exceed available project space. Choose fewer tracks.')
  validate(doc,media)
  signal?.throwIfAborted()
  return {doc,media}
}
