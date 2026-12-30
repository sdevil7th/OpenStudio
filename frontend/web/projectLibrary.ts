import {channelsOf, clock, end, framesOf, sourceBytes, storageBytes, uid, validate, type Session, type Media} from './session'
import type {Snapshot} from './library'

export type Version = {
  id:string; name:string; saved:number; size:number; trashed?:number; template?:true
  project?:string; hiddenRecent?:true; note?:string; copy?:true; parent?:string
}
export type VersionChange = {pin?:Snapshot; id?:string; trash?:boolean; clearRecent?:boolean; template?:string; copy?:string; note?:string; parent?:string}
export const versionId=/^[a-f0-9]{8}-(?:[a-f0-9]{4}-){3}[a-f0-9]{12}$/
const timestamp=(n:number)=>Number.isSafeInteger(n)&&n>0&&n<=8640000000000000
const title=(s:unknown,max=32768)=>typeof s==='string'&&s.length<=max&&!s.includes('\0')
export const trashLife=30*86400000

// Never delete from an ambiguous index. An expired entry can alias a live
// entry even when both rows look individually valid.
export function healthyIndex(rows:unknown):rows is Version[] {
  if (!Array.isArray(rows)) return false
  const ids=new Set<string>()
  for (const v of rows) {
    if (!v||typeof v.id!=='string'||!versionId.test(v.id)||ids.has(v.id)||!title(v.name)||
      !timestamp(v.saved)||!Number.isSafeInteger(v.size)||v.size<0||
      (v.trashed!==undefined&&(!timestamp(v.trashed)||v.trashed<v.saved))||
      (v.hiddenRecent!==undefined&&v.hiddenRecent!==true)||(v.project!==undefined&&(!v.project||!title(v.project)))||(v.template!==undefined&&v.template!==true)||
      (v.note!==undefined&&!title(v.note,160))||(v.copy!==undefined&&v.copy!==true)||
      (v.parent!==undefined&&(typeof v.parent!=='string'||!versionId.test(v.parent)))) return false
    ids.add(v.id)
  }
  return true
}
export function expireVersions(rows:Version[], now:number) {
  if (!healthyIndex(rows)||!timestamp(now)||rows.some(v=>(v.trashed??v.saved)>now)) return []
  return rows.filter(v=>v.trashed!==undefined&&now-v.trashed>=trashLife)
}

export function assertStoredKey(value:unknown):asserts value is string {
  if(!value||!title(value)) throw Error('A stored media or project ID is invalid. Check local recovery copies.')
}
export function checkStored(doc:Session,media:Media) {
  assertStoredKey(doc?.id)
  if(!title(doc.name)||!(media instanceof Map)) throw Error('This saved copy has an invalid title or media index.')
  for(const id of media.keys()) assertStoredKey(id)
  for(const t of doc.tracks) {
    assertStoredKey(t.id)
    if(!title(t.name)) throw Error('A saved track has an invalid name.')
    for(const c of t.clips) {
      assertStoredKey(c.id)
      if(!title(c.name)) throw Error('A saved clip has an invalid name.')
    }
  }
  validate(doc,media)
}
export function checkVersion(v:Version,data:Snapshot) {
  if((v.project!==undefined&&v.project!==data.doc.id)||(!v.template&&v.name!==data.doc.name)||v.size!==storageBytes(data.media))
    throw Error('Version details do not match this copy. Your workspace stays open.')
  return data
}
export function prepareVersion(change:VersionChange & {pin:Snapshot},now:number) {
  const {doc,media}=change.pin
  const template=change.template!==undefined
  const copy=change.copy!==undefined
  const name=(template?change.template:change.copy)?.trim()
  if(template||copy) {
    if (template&&copy||!name||!title(name,80)) throw Error('Use a name of 1 to 80 characters.')
    if(doc.desktop) throw Error('Keep the desktop return link in its original project. Save a version here instead.')
  }
  const note=change.note?.trim()
  const data={doc:copy?{...doc,id:uid(),name:name!}:doc,media}
  checkStored(data.doc,media)
  const row:Version={id:uid(),name:name??doc.name,project:data.doc.id,size:storageBytes(media),saved:now,
    ...(copy&&{copy:true as const}),...(template&&{template:true as const}),...(note&&{note}),
    ...(change.parent&&{parent:change.parent})}
  if(!healthyIndex([row])) throw Error('Check the project name, system clock and version note (up to 160 characters).')
  return {data,row}
}

export function visibleVersions(rows:Version[],search:string,sort:string) {
  const query=search.trim().toLowerCase()
  return rows.filter(v=>!v.template&&!!v.trashed===(sort==='Trash')&&
    [v.name,v.note,v.project,v.id].some(s=>s?.toLowerCase().includes(query)))
    .sort((a,b)=>sort==='Name'?a.name.localeCompare(b.name):sort==='Largest'?b.size-a.size:b.saved-a.saved)
}

export function inventory({doc,media}:Snapshot) {
  const result=new Map([...media].map(([id,source])=>[id,{
    id,frames:framesOf(source),channels:channelsOf(source),bytes:sourceBytes(source),uses:[] as string[]
  }]))
  const assets=new Map<string,string>()
  const missing:string[]=[]
  const use=(id:string,where:string)=>{
    const source=result.get(id)
    if (source) source.uses.push(where)
    else missing.push(where)
  }
  for (const track of doc.tracks) for(const clip of track.clips) {
    const label=track.name+' / '+clip.name
    const flags=[track.id===doc.desktop?.trackId?'Desktop print':clip.processing?'Print':clip.pattern?'Instrument':'Audio',
      clip.warpSource&&'Warp original',track.takeGroup&&'Take',(track.muted||clip.level?.muted)&&'Muted',clip.locked&&'Locked',
      (clip.offset||clip.length!==result.get(clip.asset)?.frames)&&'Trimmed']
    use(clip.asset,label+' · '+flags.filter(Boolean).join(' · '))
    if(clip.processing) use(clip.processing.dry,label+' · Unprocessed original')
    assets.set(clip.id,clip.asset)
  }
  doc.pads?.forEach((pad,i)=>{
    if(!pad) return
    const id=assets.get(pad.id)
    if(id) use(id,'Pad '+(i+1))
    else missing.push('Pad '+(i+1))
  })
  return {entries:[...result.values()],missing}
}

// Compare document values without copying PCM, depending on property order or
// building a serialized copy of either project.
function same(a:unknown,b:unknown):boolean {
  if(a===b) return true
  if(!a||!b||typeof a!=='object'||typeof b!=='object'||Array.isArray(a)!==Array.isArray(b)) return false
  const left=a as Record<string,unknown>,right=b as Record<string,unknown>
  return Object.keys(left).every(k=>same(left[k],right[k]))&&
    Object.keys(right).every(k=>Object.prototype.hasOwnProperty.call(left,k)||right[k]===undefined)
}
const groups:Record<string,(keyof Session)[]>={
  'Tempo and meter':['tempo','tempoIntent','tempoMarkers','meterMarkers','key','chords'],
  'Guides and notes':['markers','notes','cues','metronome','countIn','click'],
  'Mix and outputs':['master','masterMuted','masterMono','tone','buses','snapshots'],
  'Sampler':['pads'],'Desktop reference':['desktop']
}
export function compareVersions(current:Snapshot,saved:Snapshot) {
  const from=current.doc, to=saved.doc
  const changes=Object.entries(groups).flatMap(([label,keys])=>keys.some(k=>!same(from[k],to[k]))?[label]:[])
  if(from.name!==to.name) changes.push('Project name')
  const old=new Map(from.tracks.map(t=>[t.id,t]))
  if(!same(from.tracks.map(t=>t.id),to.tracks.map(t=>t.id))) changes.push('Track list or order')
  for(const track of to.tracks){
    const before=old.get(track.id)
    if (!before) changes.push('Only in saved version · '+track.name)
    else {
      const {clips,...controls}=track
      const {clips:was,...prior}=before
      if(!same(clips,was)) changes.push('Clips or edits · '+track.name)
      if(!same(controls,prior)) changes.push('Track controls or properties · '+track.name)
    }
    old.delete(track.id)
  }
  for(const track of old.values()) changes.push('Only here · '+track.name)
  if(current.media.size!==saved.media.size||[...current.media].some(([id,source])=>{
    const target=saved.media.get(id)
    return !target||framesOf(source)!==framesOf(target)||channelsOf(source)!==channelsOf(target)
  })) changes.push('Source IDs, lengths or channels')
  return changes
}
export function summary({doc,media}:Snapshot) {
  return [doc.name,doc.id.slice(0,8),doc.tracks.length+' tracks',doc.tracks.reduce((n,t)=>n+t.clips.length,0)+' clips',
    clock(end(doc)),media.size+' sources',mib(storageBytes(media))].join(' · ')
}
export function mib(bytes:number) {
  return bytes<1048576?Math.ceil(bytes/1024)+' KiB':(bytes/1048576).toFixed(1)+' MiB'
}
