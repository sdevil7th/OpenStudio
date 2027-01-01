import { seal, unseal } from '../private'
import { Pause, type Entry } from './transport'

const uuid = /^[a-f0-9]{8}-(?:[a-f0-9]{4}-){3}[a-f0-9]{12}$/
const nonce = (id:unknown):id is string=>typeof id==='string' && uuid.test(id)
const safe = (ok:unknown):void=>{
  if (!ok) throw new Pause('Cannot verify managed history. Both copies kept.')
}
const day=86400000
const retireAfter=30*day
const maxReceipts=512
const batch=8
const trashBudget=12
// A saved revision stays usable when the provider cannot safely protect
// conditional cleanup. Other failures still follow the normal recovery path.
export class CleanupDeferred extends Error {
  constructor() { super('Drive cleanup paused. File protection could not be verified. Older files were kept and sync can continue.') }
}
export const managedFormat='OpenStudio Managed 1'
type Retired = Entry & {id:string;parent:string}
type Released = Entry & {id:string}
type Receipt = {
  format:'OpenStudio retire 1'
  space:string; project:string; writer:string; id:string; saved:number
  revisions:Retired[]; pages:Released[]
}
type Files = Map<string,Entry>
type History = {
  receipts:Receipt[]
  // An immutable replacement for each removed parent edge. A stale writer
  // can still submit a branch without depending on a discarded snapshot.
  parents:Map<string,string>
  released:Files
}
export interface ManagedDirectory {
  history:History
  confirmListing():Promise<void>
  entry(name:string):Entry | undefined
  trash(name:string,entry:Entry):Promise<void>
}

export const emptyHistory=():History=>({receipts:[],parents:new Map(),released:new Map()})
export function sameDriveBytes(a:Entry,b:Entry) {
  // Metadata versions may advance. No new Drive ID or SHA may stand in for
  // an expired file, even if the filename and size still match.
  const pin=/^([A-Za-z0-9_-]{1,190}):\d{1,20}:([0-9a-f]{64})$/
  const old=pin.exec(a.version), current=pin.exec(b.version)
  return !!old && !!current && a.size===b.size && old[1]===current[1] && old[2]===current[2]
}

export async function readHistory(rows:Files, read:(name:string)=>Promise<Blob>, key?:CryptoKey) {
  const history=emptyHistory()
  const names=[...rows.keys()].filter(name=>name.endsWith('.oscompact'))
  if (!names.length) return history
  if (!key || names.length>maxReceipts || !rows.has('OpenStudio.osmirror'))
    throw new Pause('Cannot verify the cleanup history for this project.')
  const decode=async(name:string)=>JSON.parse(await (await unseal(await read(name),key)).text())
  const marker=await decode('OpenStudio.osmirror')
  safe(marker?.format===managedFormat && nonce(marker.space) && typeof marker.project==='string')
  const releasedFiles=new Set<string>()
  function register(name:string,item:Released) {
    const current=rows.get(name)
    safe(nonce(item?.id) && Number.isSafeInteger(item.size) && item.size>36 &&
      typeof item.version==='string' && sameDriveBytes(item,current ?? item) && !history.released.has(name))
    const [file,version]=item.version.split(':')
    safe(!releasedFiles.has(file) && (!current || BigInt(current.version.split(':')[1])>=BigInt(version)))
    releasedFiles.add(file)
    history.released.set(name,item)
  }
  for (const name of names) {
    const receipt:Receipt=await decode(name)
    safe(receipt?.format==='OpenStudio retire 1' && receipt.project===marker.project &&
      receipt.space===marker.space && nonce(receipt.id) && name===receipt.id+'.oscompact' &&
      nonce(receipt.writer) && Number.isSafeInteger(receipt.saved) && receipt.saved>0 &&
      Array.isArray(receipt.revisions) && receipt.revisions.length>0 && receipt.revisions.length<=batch &&
      receipt.revisions[0]?.id===receipt.id && Array.isArray(receipt.pages) && receipt.pages.length<=384)
    // Until an original manifest has actually left the directory, check
    // its writer and parents as well as its Drive pin. A receipt must not
    // mask a different device's work or a merge as a retired linear edit.
    const referenced=new Set<string>()
    let complete=true
    for (const item of receipt.revisions) {
      safe(nonce(item?.parent) && item.id!==item.parent)
      const filename=item.id+'.osrevision'
      register(filename,item)
      if (rows.has(filename)) {
        const source=await decode(filename)
        safe(source?.version===1 && source.resolved===undefined && source.id===item.id &&
          source.space===receipt.space && source.project===receipt.project && source.writer===receipt.writer &&
          source.parent===item.parent && Number.isSafeInteger(source.saved) && source.saved>0 &&
          source.saved<=receipt.saved && Array.isArray(source.parts) && source.parts.length>0 && source.parts.length<=1400)
        for (const part of source.parts) {
          safe(nonce(part?.id))
          referenced.add(part.id)
        }
      } else complete=false
      history.parents.set(item.id,item.parent)
    }
    for (const item of receipt.pages) {
      register(item?.id+'.oschunk',item)
      if (complete && !referenced.has(item.id))
        throw new Pause('Cannot verify a retired file against its original revisions. Both copies kept.')
    }
    history.receipts.push(receipt)
  }
  return history
}

type Part = {id:string}
type Revision = {id:string; parent:string|null; saved:number; writer?:string; resolved?:string[]; parts:Part[]}
type Inventory = {project:string; space:string; rows:{head:boolean;id:string}[]; items:Map<string,Revision>}

// One writer ID belongs to one local workspace lifetime. New readers never
// inherit it. Only the uninterrupted linear tail owned by this writer can
// shrink. Different devices, manual restores and merges start fresh tails.
function candidates(index:Inventory,history:History,writer:string,now:number) {
  const visited=new Set<string>(),keep=new Set<string>(), result:Revision[]=[]
  let id:string|null=index.rows[0]?.id ?? null
  let position=0
  while (id) {
    if (visited.has(id)) return []
    visited.add(id)
    const parent=history.parents.get(id)
    if (parent) { id=parent; continue }
    const item=index.items.get(id)
    if (!item || !item.parent || item.writer!==writer || item.resolved) break
    const age=now-item.saved
    if (age<0) return []
    const bucket=age<day ? 'h'+Math.floor(item.saved/3600000) : 'd'+Math.floor(item.saved/day)
    if (position++>=20 && (age>=retireAfter || keep.has(bucket))) result.push(item)
    keep.add(bucket)
    id=item.parent
  }
  return result
}

function pinned(directory:ManagedDirectory, name:string):Entry {
  const entry=directory.entry(name)
  if (!entry || !sameDriveBytes(entry,entry)) throw new Pause('Drive file identity unavailable. Keeping older copies.')
  return {size:entry.size,version:entry.version}
}

export async function planRetirement(index:Inventory,directory:ManagedDirectory,writer:string,key:CryptoKey,now:number) {
  const previous=directory.history
  if (!nonce(writer) || !Number.isSafeInteger(now) || now<=0 || previous.receipts.length>=maxReceipts ||
      !index.rows[0]?.head || index.rows.filter(row=>row.head).length!==1 ||
      previous.receipts.some(r=>r.saved>now)) return
  const choices=candidates(index,previous,writer,now)
  // Amortize the encrypted journal cost over several autosaves.
  if (choices.length<batch) return
  const removed=choices.slice(-batch).reverse()
  const retiring=new Set(removed.map(item=>item.id))
  const live=new Set<string>()
  for (const item of index.items.values()) if (!retiring.has(item.id)) {
    for (const part of item.parts) live.add(part.id)
    // No parent of a resolution, selected or dismissed, can be retired.
    if (item.resolved && [item.parent,...item.resolved].some(id=>id && retiring.has(id))) return
  }
  const revisions=removed.map(item=>({id:item.id,parent:item.parent!,...pinned(directory,item.id+'.osrevision')}))
  const pages:Released[]=[]
  for (const item of removed) for (const part of item.parts) if (!live.has(part.id)) {
    // Bound journal growth even for extremely fragmented projects. A page
    // without a receipt can never be trashed.
    if (pages.length>=384) return
    live.add(part.id)
    pages.push({id:part.id,...pinned(directory,part.id+'.oschunk')})
  }
  const receipt:Receipt={format:'OpenStudio retire 1',space:index.space,project:index.project,
    writer,id:revisions[0].id,saved:now,revisions,pages}
  return {name:receipt.id+'.oscompact',bytes:await seal(new Blob([JSON.stringify(receipt)]),key)}
}

export function pendingTrash(history:History,directory:ManagedDirectory,writer:string,now:number) {
  const work=new Map<string,Entry>()
  function add(name:string,expected:Entry) {
    const current=directory.entry(name)
    // A restored file, including one the user recovered from Trash, has a
    // newer Drive version. Never move that file back into Trash automatically.
    if (current && current.version===expected.version && sameDriveBytes(expected,current) && work.size<trashBudget)
      work.set(name,current)
  }
  for (const receipt of history.receipts) {
    if (receipt.writer!==writer || now<receipt.saved) continue
    for (const item of receipt.revisions) add(item.id+'.osrevision',item)
    // A restored manifest has a newer version. Keep its associated media
    // even past the grace period, including when the other manifests from
    // that receipt have already been removed.
    if (now-receipt.saved>=retireAfter &&
        !receipt.revisions.some(item=>directory.entry(item.id+'.osrevision'))) {
      for (const item of receipt.pages) add(item.id+'.oschunk',item)
    }
    if (work.size===trashBudget) break
  }
  return work
}
