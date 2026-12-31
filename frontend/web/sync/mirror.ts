import {mirrorLimits,recoveryLimits} from './limits'
export {mirrorLimits} from './limits'
import { archiveAsync, unpack } from '../archive'
import type { Snapshot } from '../library'
import { uid } from '../session'
import { ledgerHash, seal, sealedSize, unseal } from './private'
import { CleanupDeferred, managedFormat, pendingTrash, planRetirement, type ManagedDirectory } from './direct/retention'

// Each directory belongs to exactly one project. Every edit has its own
// immutable publication, with an authenticated parent and ordered page list.
// A local readback proves only what the chosen directory currently contains.
const MiB = 1048576
const PAGE = 4 * MiB
const MAX_PARTS = 1400
export const MIRROR_CAP = mirrorLimits.bytes
const MARKER = 'OpenStudio.osmirror'
const MAX_INDEX = 256 * 1024
const {versions:MAX_MANIFESTS,objects:MAX_ENTRIES,metadata:MAX_METADATA}=mirrorLimits
const NONCE = /^[a-f0-9]{8}-(?:[a-f0-9]{4}-){3}[a-f0-9]{12}$/
const headName = (id: string) => id + '.osrevision'
const pageName = (id: string) => id + '.oschunk'
type Directory = FileSystemDirectoryHandle & { keys(): AsyncIterable<string> }
type Part = { id: string; hash: string; bytes: number }
type Identity = { space: string; project: string; cleanup?:boolean }
type Manifest = Identity & {
  version: 1 | 2; id: string; parent: string | null; saved: number; title: string; parts: Part[]
  resolved?: string[]; writer?:string
}
export type Mirror = {
  space: string; base: string | null; cleanup?:boolean; writer?:string
  pending?: { manifest: Manifest; revision: number }
}
export type MirrorLocation = { directory: FileSystemDirectoryHandle; key: CryptoKey }
// A provider directory handles only immutable encrypted objects. No picker,
// OPFS or second local audio library is required on a phone or tablet.
export interface ProviderDirectory {
  refresh(key?:CryptoKey): Promise<void>
  readonly managed?:ManagedDirectory
  keys(): AsyncIterable<string>
  read(name:string): Promise<Blob|null>
  size(name:string): number
  create(name:string,bytes:Blob): Promise<void>
  verified(name:string,hash:string): boolean
  remember(name:string,hash:string): void
}
type Access = MirrorLocation | { directory:ProviderDirectory; key:CryptoKey }
export type RevisionRow = { id: string; saved: number; title: string; bytes: number; head: boolean }
export type MirrorIndex = Identity & {
  rows: RevisionRow[]; incomplete: number; used: number; cleanupDeferred?:string
  // Unlike used, these direct-storage totals include the encrypted marker.
  // Count every revision object, even one awaiting verified Drive cleanup.
  usage?:{bytes:number;objects:number;metadata:number;versions:number}
}
type Inventory = MirrorIndex & { parents:Map<string,string>; items: Map<string, Manifest>; sizes: Map<string, number>; metadata: number; count: number }
type Commit = (mirror: Mirror, revision?: number) => Promise<void>
export class MirrorFull extends Error {}
function valid(ok: unknown, reason = 'Unexpected or incomplete Studio folder. Keep the original files in place.'): asserts ok {
  if (!ok) throw Error(reason)
}
async function existing(directory: Access['directory'], name: string) {
  if ('read' in directory) return directory.read(name)
  try { return await (await directory.getFileHandle(name)).getFile() }
  catch (e) {
    if (e instanceof DOMException && e.name === 'NotFoundError') return null
    throw e
  }
}

// Retrying our own interrupted creation can encounter an empty placeholder.
// No nonempty file is ever opened for writing. The API provides no portable
// conditional delete, so a mirrored directory has no deletion code path.
async function create(directory: Access['directory'], name: string, data: Blob) {
  if ('read' in directory) return directory.create(name,data)
  const handle = await directory.getFileHandle(name, { create:true })
  valid(!(await handle.getFile()).size, 'This folder changed during the save. Both copies were kept.')
  const writable = await handle.createWritable()
  try {
    await writable.write(data)
    await writable.close()
  } catch (e) { await writable.abort().catch(() => {}); throw e }
}

async function json(file: Blob, key: CryptoKey) {
  valid(file.size <= MAX_INDEX)
  return JSON.parse(await (await unseal(file,key)).text())
}
function jsonFile(value: unknown) { return new Blob([JSON.stringify(value)]) }
async function readIdentity({ directory, key }: Access): Promise<Identity> {
  const marker = await existing(directory, MARKER)
  valid(marker && marker.size < 4096, 'Choose the OpenStudio Sync subfolder that contains OpenStudio.osmirror.')
  const value = await json(marker,key)
  const cleanup=value?.format===managedFormat
  valid((value?.format === 'OpenStudio Sync 1' || cleanup && 'read' in directory && !!directory.managed) && typeof value.space === 'string' && NONCE.test(value.space) && typeof value.project === 'string' &&
    value.project.length > 0 && value.project.length <= 512)
  return { project:value.project, space:value.space, ...(cleanup && {cleanup:true}) }
}
export async function createMirror(where: Access, project: string, cleanup=false) {
  valid(!cleanup || 'read' in where.directory && where.directory.managed,'Managed cleanup requires compatible private Google Drive storage.')
  const space = uid()
  valid(!await existing(where.directory, MARKER))
  await create(where.directory, MARKER, await seal(jsonFile({ format:cleanup ? managedFormat : 'OpenStudio Sync 1', space, project }), where.key))
  const check = await readIdentity(where)
  valid(check.project === project && check.space === space && !!check.cleanup===cleanup)
  return { space, base:null, ...(cleanup && {cleanup:true}) } satisfies Mirror
}
function parseManifest(raw: Manifest, identity: Identity, id: string) {
  valid((raw?.version === 1 && raw.resolved === undefined) ||
    (raw?.version === 2 && raw.parent !== null && Array.isArray(raw.resolved) &&
      raw.resolved.length > 0 && raw.resolved.length < MAX_MANIFESTS &&
      raw.resolved.every(p => typeof p === 'string' && NONCE.test(p) && p !== id && p !== raw.parent) &&
      new Set(raw.resolved).size === raw.resolved.length))
  valid(identity.cleanup ? typeof raw.writer==='string' && NONCE.test(raw.writer) : raw.writer===undefined)
  valid(raw.id === id && raw.project === identity.project && raw.space === identity.space &&
    (raw.parent === null || (typeof raw.parent === 'string' && NONCE.test(raw.parent) && raw.parent !== id)) &&
    Number.isSafeInteger(raw.saved) && raw.saved > 0 && raw.saved < 8640000000000000 &&
    typeof raw.title === 'string' && raw.title.length <= 512 &&
    Array.isArray(raw.parts) && raw.parts.length > 0 && raw.parts.length <= MAX_PARTS)
  let bytes = 0
  const references=new Map<string,Part>()
  for (const p of raw.parts) {
    valid(typeof p?.id === 'string' && NONCE.test(p.id) &&
      Number.isSafeInteger(p.bytes) && p.bytes > 0 && p.bytes <= PAGE &&
      typeof p.hash === 'string' && /^pages:[0-9a-f]{64}$/.test(p.hash))
    const prior=references.get(p.id)
    valid(!prior || prior.hash===p.hash && prior.bytes===p.bytes,
      'Conflicting references to one audio page. Local edits kept.')
    references.set(p.id,p)
    bytes += p.bytes
  }
  valid(bytes <= MIRROR_CAP)
  return raw
}

async function inventory(where: Access): Promise<Inventory> {
  if ('read' in where.directory) await where.directory.refresh(where.key)
  const identity = await readIdentity(where)
  const history=identity.cleanup && 'read' in where.directory ? where.directory.managed?.history : undefined
  const retired=history?.parents ?? new Map<string,string>()
  const sizes = new Map<string, number>(), all = new Map<string, Manifest>()
  let used = 0, count = 0, metadata = 0, incomplete = 0, revisions = 0
  for await (const name of (where.directory as Directory|ProviderDirectory).keys()) {
    // Keep recovery available if two machines publish near a write
    // limit before they see each other. Enumeration still has a hard cap.
    valid(++count <= recoveryLimits.objects, 'Too many entries in this folder. Choose only the dedicated Studio directory.')
    if (name === MARKER) continue
    const [id, extension, extra] = name.split('.')
    if (extension==='osrevision') revisions++
    if (history && 'read' in where.directory && (extension==='oscompact' || extension==='osrevision' && retired.has(id))) {
      const size=where.directory.size(name)
      used+=size
      metadata+=size
      sizes.set(name,size)
      continue
    }
    if (!NONCE.test(id) || extra !== undefined || !['osrevision','oschunk'].includes(extension)) continue
    if ('read' in where.directory && extension === 'oschunk') {
      const size = where.directory.size(name)
      sizes.set(name,size)
      used += size
      continue
    }
    const file = await existing(where.directory,name)
    if (!file?.size) continue
    used += file.size
    sizes.set(name,file.size)
    if (extension !== 'osrevision') continue
    metadata += file.size
    valid(metadata <= recoveryLimits.metadata && all.size + incomplete < recoveryLimits.versions, 'Revision inventory exceeds the folder limit.')
    try { all.set(id,parseManifest(await json(file,where.key),identity,id)) }
    catch (error) {
      if ('read' in where.directory) throw error
      incomplete++
    }
  }
  // A receipt preserves the authenticated parent edge. Reject missing
  // bridges, cycles or a retired tip before trusting any inventory.
  const bypass=new Map<string,string>()
  for (const id of retired.keys()) {
    const seen:string[]=[]
    let current=id
    while (retired.has(current) && !bypass.has(current)) {
      valid(seen.length<retired.size)
      seen.push(current)
      current=retired.get(current)!
    }
    const parent=bypass.get(current) ?? current
    valid(all.has(parent))
    for (const old of seen) bypass.set(old,parent)
  }
  if (history) {
    const referenced=new Set(retired.values())
    for (const item of all.values()) {
      if (item.parent) referenced.add(item.parent)
      for (const old of item.resolved ?? []) referenced.add(old)
      valid(!item.parts.some(p=>history.released.has(pageName(p.id))),
        'A retained version depends on a retired file. Cleanup paused.')
    }
    for (const id of retired.keys()) valid(referenced.has(id))
  }
  // A directory can arrive in any order. Missing parents, absent media or
  // cycles must not hide the previous ready head. Never order edits by time.
  const items = new Map<string, Manifest>(), ancestors = new Set<string>()
  const counts = new Map<string, number>(), children = new Map<string,string[]>()
  const queue: string[] = []
  for (const [id, item] of all) {
    if (item.parts.some(p => sizes.get(pageName(p.id)) !== sealedSize(p.bytes))) continue
    const parents = item.parent ? [item.parent, ...item.resolved ?? []].map(p=>bypass.get(p) ?? p) : []
    if (!parents.length) queue.push(id)
    counts.set(id,parents.length)
    for (const parent of parents) {
      const next = children.get(parent) ?? []
      next.push(id)
      children.set(parent,next)
    }
  }
  // Walk the bounded graph once. A partial resolution or cycle cannot hide
  // any previously complete version, even when manifests arrive out of order.
  for (const id of queue) {
    const item = all.get(id)!
    items.set(id,item)
    if (item.parent) ancestors.add(bypass.get(item.parent) ?? item.parent)
    for (const parent of item.resolved ?? []) ancestors.add(bypass.get(parent) ?? parent)
    for (const child of children.get(id) ?? []) {
      const remaining = counts.get(child)! - 1
      if (!remaining) queue.push(child)
      counts.set(child,remaining)
    }
  }
  incomplete += all.size - items.size
  if ('read' in where.directory) valid(!incomplete,'Cloud project incomplete. Wait for all revisions to arrive.')
  const rows = Array.from(items.values(), r => ({
    id:r.id, saved:r.saved, title:r.title, head:!ancestors.has(r.id),
    bytes:r.parts.reduce((n,p) => n + p.bytes,0),
  })).sort((a,b) => Number(b.head)-Number(a.head) || b.saved-a.saved || a.id.localeCompare(b.id))
  // size() is a synchronous lookup in the already validated catalog. Do
  // not enumerate again or add the marker to the writer's payload budget.
  const marker='read' in where.directory ? where.directory.size(MARKER) : 0
  const usage=marker?{bytes:used+marker,objects:count,metadata,versions:revisions}:undefined
  return { ...identity, rows, used, incomplete, sizes, items, metadata, count, parents:retired,usage }
}

function summary({ space, project, rows, used, incomplete, cleanup, usage }: Inventory): MirrorIndex {
  return { space, project, rows, used, incomplete, ...(cleanup && {cleanup}), ...(usage && {usage}) }
}
export async function listMirror(where: Access) { return summary(await inventory(where)) }

async function checkedPage(where: Access, part: Part) {
  const file = await existing(where.directory,pageName(part.id))
  valid(file && file.size === sealedSize(part.bytes), 'Audio is still missing from this folder. Retry after it finishes syncing.')
  const plain = await unseal(file,where.key)
  valid(plain.size === part.bytes && await ledgerHash(plain) === part.hash, 'A saved audio page changed. No project was replaced.')
  if ('read' in where.directory) where.directory.remember(pageName(part.id),part.hash)
  return plain
}
async function verifyPage(where:Access,part:Part) {
  if ('read' in where.directory && where.directory.verified(pageName(part.id),part.hash)) return false
  await checkedPage(where,part)
  return true
}
export class ReviewChanged extends Error {}
export type ReviewedHeads = {project:string; heads:string[]}
export async function restoreMirror(where: Access, space: string, id: string, reviewed?:ReviewedHeads) {
  const index = await inventory(where)
  valid(index.space === space)
  // A comparison or an explicit historical read is by immutable id. "Latest"
  // and "Open branch" also depend on the set of heads the musician reviewed.
  if (!reviewed) return readSnapshot(where,index,id)
  const {project}=reviewed
  const expected=new Set(reviewed.heads)
  const changed='Cloud versions changed. Refresh and review the latest mix before opening.'
  function check(view:Inventory) {
    const heads=view.rows.filter(row=>row.head)
    if (view.space!==space || view.project!==project || view.incomplete ||
        !expected.has(id) || heads.length!==expected.size || heads.some(row=>!expected.has(row.id)))
      throw new ReviewChanged(changed)
  }
  check(index)
  const snapshot=await readSnapshot(where,index,id)
  const after=await inventory(where)
  check(after)
  if (JSON.stringify(index.items.get(id))!==JSON.stringify(after.items.get(id))) throw new ReviewChanged(changed)
  return snapshot
}

type VerifiedProgress=(checked:number,total:number)=>void
async function readSnapshot(where:Access,index:Inventory,id:string,progress?:VerifiedProgress) {
  const revision = index.items.get(id)
  valid(revision,'This revision is unavailable. Wait for folder sync and refresh.')
  // A long stretch of silence can reference the same sealed page many
  // times. parseManifest has already checked that repeated IDs agree on
  // length and digest. Never reuse decoded bytes across restores or keys.
  const total=progress?new Set(revision.parts.map(part=>part.id)).size:0
  const decoded=new Map<string,Blob>()
  const parts: Blob[] = []
  for (const part of revision.parts) {
    let bytes=decoded.get(part.id)
    if (!bytes) {
      bytes=await checkedPage(where,part)
      decoded.set(part.id,bytes)
      progress?.(decoded.size,total)
    }
    parts.push(bytes)
  }
  const snapshot = await unpack(new Blob(parts))
  valid(snapshot.doc.id === revision.project)
  return snapshot
}

// Automatic adoption must descend from the exact saved local head. Never
// choose by timestamp or switch to another branch during a startup race.
export async function openSuccessor(where:Access, space:string, base:string, id:string) {
  return (await successorFrom(where,space,base,{id}))?.snapshot
}

// Secondary lineage is available only for explicit desktop review.
function includedInResolution(index:Inventory,id:string,base:string) {
  const visit=[id],seen=new Set<string>()
  while(visit.length){
    const current=visit.pop()!
    if(current===base)return true
    if(seen.has(current))continue
    seen.add(current)
    const item=index.items.get(current)
    const parent=index.parents.get(current)??item?.parent
    if(parent)visit.push(parent)
    for(const old of item?.resolved??[])visit.push(old)
  }
  return false
}

// Keep one preflight and a separate postflight. The download must use the
// exact manifest whose ancestry we checked, even if a concurrent writer
// publishes something new. A new head during the download cancels adoption.
export async function successorFrom(where:Access,space:string,base:string,expected:{project:string}|{id:string;reviewResolution?:true},progress?:VerifiedProgress) {
  const before=await inventory(where)
  const heads=before.rows.filter(row=>row.head)
  if (heads.length!==1 || before.space!==space || before.incomplete) return
  const id=heads[0].id
  if (('project' in expected ? before.project!==expected.project : id!==expected.id) ||
      id===base || !before.items.has(id) || (!before.items.has(base) && !before.parents.has(base))) return
  let parent = before.items.get(id)?.parent
  while (parent && parent !== base) parent = before.parents.get(parent) ?? before.items.get(parent)?.parent
  const resolvedElsewhere=parent!==base
  if(resolvedElsewhere && (!('reviewResolution' in expected && expected.reviewResolution) || !includedInResolution(before,id,base)))return
  const snapshot=await readSnapshot(where,before,id,progress)
  const after = await inventory(where)
  if (after.space !== space || before.project!==after.project || after.incomplete || after.rows.filter(row=>row.head).length !== 1 ||
      !after.rows.some(row=>row.head && row.id === id) ||
      JSON.stringify(before.items.get(id)) !== JSON.stringify(after.items.get(id))) return
  if(resolvedElsewhere && !includedInResolution(after,id,base))return
  return {snapshot,id,...(resolvedElsewhere && {resolvedElsewhere:true})}
}

// Split only a locally generated, uncompressed Studio ZIP. Keep each WAV on
// stable page boundaries. A longer track name or another fader edit should
// not require a second encrypted copy of otherwise identical source audio.
async function pages(zip: Blob) {
  const chunks: Blob[] = []
  function add(from:number,to:number) {
    for (let start=from; start<to; start+=PAGE) chunks.push(zip.slice(start, Math.min(start+PAGE,to)))
  }
  let offset = 0, first = 0
  while (offset+30 <= zip.size) {
    const header = new DataView(await zip.slice(offset,offset+30).arrayBuffer())
    if (header.getUint32(0,true) !== 0x04034b50) break
    const length = header.getUint32(18,true)
    const begin = offset + 30 + header.getUint16(26,true) + header.getUint16(28,true)
    valid(begin+length <= zip.size)
    const name = await zip.slice(offset+30,begin).text()
    if (name.startsWith('media/')) {
      add(first,begin)
      add(begin,begin+length)
      first = begin+length
    }
    offset = begin+length
  }
  add(first,zip.size)
  valid(chunks.length)
  if (chunks.length <= MAX_PARTS) return chunks

  // A printed clip can contribute both wet and dry files. If their headers
  // overflow the manifest, pack adjacent fragments without splitting any
  // existing page. Isolate the descriptor and central directory so a rename
  // keeps the audio hashes stable. The receiver only needs ordered bytes.
  const packed = [chunks[0]]
  let start = chunks[0].size, end = start
  for (let i=1; i<chunks.length-1; i++) {
    const size = chunks[i].size
    if (end-start+size > PAGE) {
      packed.push(zip.slice(start,end))
      start = end
    }
    end += size
  }
  packed.push(zip.slice(start,end), chunks[chunks.length-1])
  // Every pair of adjacent interior pages spans more than PAGE bytes.
  valid(packed.length <= MAX_PARTS)
  return packed
}

async function verifyManifest(where: Access, item: Manifest) {
  const file = await existing(where.directory,headName(item.id))
  valid(file && JSON.stringify(await json(file,where.key)) === JSON.stringify(item),
    'The saved revision did not match. Your local session is unchanged.')
}
async function verifyPages(where: Access, item: Manifest, remember?:()=>Promise<void>) {
  const seen = new Set<string>()
  for (const p of item.parts) if (!seen.has(p.id)) {
    if (await verifyPage(where,p)) await remember?.()
    seen.add(p.id)
  }
}

function permanentPages(index:Inventory) {
  const pages=new Map<string,Part>()
  for (const item of index.items.values()) if (!item.parent) {
    for (const part of item.parts) pages.set(part.hash,part)
  }
  return pages
}

// Another client could be compacting a branch we have not seen advance.
// A resolution owns its own data unless the source is permanently pinned.
function resolutionPages(index:Inventory,chosen:Manifest) {
  const reuse=permanentPages(index)
  const fresh=new Map<string,Part>()
  const parts=chosen.parts.map(part=>{
    let saved=reuse.get(part.hash)
    if (!saved) {
      saved={...part,id:uid()}
      reuse.set(part.hash,saved)
      fresh.set(saved.id,part)
    }
    return saved
  })
  const bytes=[...fresh.values()].reduce((n,p)=>n+sealedSize(p.bytes),0)
  return {parts,fresh,bytes}
}

// Explicitly select one saved mix. A new manifest references its original
// pages and records the precise other tips the user reviewed. Never combine
// or delete audio. Only the primary lineage may advance at clean startup.
export async function resolveMirror(where:Access, space:string, base:string, approved:string[]) {
  const expected = new Set(approved)
  function checkHeads(index:Inventory) {
    const heads = index.rows.filter(r=>r.head)
    valid(space === index.space && !index.incomplete && heads.length > 1 &&
      heads.length === approved.length && expected.size === approved.length &&
      expected.has(base) && heads.every(row=>expected.has(row.id)),
      'The competing versions changed. Refresh and review them again.')
  }
  const before = await inventory(where)
  checkHeads(before)
  const chosen = before.items.get(base)!
  const seen = new Map<string,Part>()
  for (const id of expected) {
    const item = before.items.get(id)!
    for (const part of item.parts) {
      const previous = seen.get(part.id)
      if (previous) valid(previous.hash === part.hash && previous.bytes === part.bytes)
      else {
        await verifyPage(where,part)
        seen.set(part.id,part)
      }
    }
  }
  const index = await inventory(where)
  checkHeads(index)
  for (const id of expected) valid(JSON.stringify(index.items.get(id)) === JSON.stringify(before.items.get(id)))
  // Plan the exact sealed publication before writing even one page.
  // Released revisions still in the provider's trash queue occupy slots.
  const pages=index.cleanup ? resolutionPages(index,chosen) : undefined
  const item:Manifest = { ...chosen, id:uid(), saved:Date.now(), parent:base,
    ...(pages && {writer:uid(),parts:pages.parts}),
    version:2, resolved:approved.filter(id=>id!==base).sort() }
  parseManifest(item,index,item.id)
  const data = await seal(jsonFile(item),where.key)
  if (data.size > MAX_INDEX || (index.usage?.bytes ?? index.used) + (pages?.bytes ?? 0) + data.size > MIRROR_CAP ||
      index.metadata + data.size > MAX_METADATA || (index.usage?.versions ?? index.items.size) >= MAX_MANIFESTS ||
      index.count + (pages?.fresh.size ?? 0) >= MAX_ENTRIES)
    throw new MirrorFull('Folder limit reached · export a private copy before switching folders')
  if (pages) for (const [id,part] of pages.fresh) {
    await create(where.directory,pageName(id),await seal(await checkedPage(where,part),where.key))
    await checkedPage(where,{...part,id})
  }
  await create(where.directory,headName(item.id),data)
  await verifyManifest(where,item)
  const saved = await inventory(where)
  valid(saved.space === space && saved.items.has(item.id),'Waiting for folder sync. Refresh before continuing.')
  return { index:summary(saved), id:item.id }
}

// A desktop upload can lose its acknowledgement and gain a phone edit
// before retry. Verify the original publication even if it is no longer a
// head. This path must never create files, adopt the phone edit or clean up.
export async function confirmPublication(where:Access, mirror:Mirror, project:string, sequence:number) {
  const pending=mirror.pending
  valid(pending && pending.revision===sequence && pending.manifest.parent===mirror.base &&
    pending.manifest.space===mirror.space && pending.manifest.project===project)
  const index=await inventory(where)
  const item=pending.manifest
  valid(index.space===mirror.space && index.project===project && !index.incomplete &&
    index.items.has(item.id),'Could not confirm the earlier mix. Retry when cloud storage has finished syncing.')
  await verifyManifest(where,item)
  await verifyPages(where,item)
  const confirmed:Mirror={space:index.space,base:item.id,...(index.cleanup && {cleanup:true,writer:item.writer})}
  return {mirror:confirmed,rows:summary(index)}
}

// Android may retire a cold worker after 90 s. Bound repeat work without
// writing the complete pin map for each part. The provider grant owner
// snapshots current verified pins alongside the unchanged pending plan.
// No latest revision or upload receipt is sent for an interim checkpoint.
function rememberParts(plan:Mirror, commit:Commit, last:number) {
  if (last===Infinity) return
  return async()=>{
    if (performance.now()-last<15000) return
    await commit(plan)
    last=performance.now()
  }
}

// Persist the chosen immutable names before touching any data files. The
// IndexedDB owner need only remember the plan, never a second copy of the ZIP.
export async function saveMirror(where: Access, mirror: Mirror, snapshot: Snapshot,
  revision: number, latest: number | undefined, commit: Commit, beforeSave?:(index:MirrorIndex)=>void,
  verified?:VerifiedProgress, checkpoint?:'scheduled'|'interactive') {
  // The scheduler budget includes startup, account renewal and ZIP creation.
  // Save the first fresh pin in a scheduled job even if the page was fast.
  // Keep desktop vault and local folder writes at their existing cadence.
  const start=checkpoint==='scheduled'?-Infinity:checkpoint==='interactive'?performance.now():Infinity
  const index = await inventory(where)
  valid(index.project === snapshot.doc.id && index.space === mirror.space,'Folder identity changed. Studio kept this project local.')
  const pending = mirror.pending
  if (pending && index.sizes.has(headName(pending.manifest.id))) {
    await verifyManifest(where,pending.manifest)
    await verifyPages(where,pending.manifest,rememberParts(mirror,commit,start))
    mirror = { space:index.space, base:pending.manifest.id,
      ...(index.cleanup && {cleanup:true,writer:pending.manifest.writer}) }
    latest = pending.revision
    await commit(mirror,latest)
  }
  if (mirror.base) valid(index.items.has(mirror.base) || index.parents.has(mirror.base), 'The last revision is missing. Waiting for folder sync.')
  if (revision === latest && mirror.base) {
    const base=index.items.get(mirror.base)
    if (base) await verifyPages(where,base)
    return summary(index)
  }
  beforeSave?.(summary(index))
  const zip = await archiveAsync(snapshot.doc,snapshot.media)
  const blobs = await pages(zip)
  const base=mirror.base ? index.items.get(mirror.base) : undefined
  const writer=index.cleanup ? mirror.writer ?? uid() : undefined
  // A fresh checkout never inherits another writer's page lifetime. The
  // first revision stays permanently reachable and may always be shared.
  const reuse = index.cleanup ? permanentPages(index) : new Map<string,Part>()
  if (base && base.writer===writer) for (const p of base.parts) reuse.set(p.hash,p)
  if (mirror.pending) for (const p of mirror.pending.manifest.parts) reuse.set(p.hash,p)
  let extra = 0, entries = 1
  const parts: Part[] = []
  for (const blob of blobs) {
    const hash = await ledgerHash(blob)
    let p = reuse.get(hash)
    if (!p) {
      p = { id:uid(), hash, bytes:blob.size }
      reuse.set(hash,p)
    }
    parts.push(p)
  }
  const retry = mirror.pending?.revision === revision ? mirror.pending.manifest : undefined
  const manifest: Manifest = { version:1, space:index.space, project:index.project, id:retry?.id ?? uid(),
    ...(writer && {writer}),
    parent:mirror.base, saved:retry?.saved ?? Date.now(), title:snapshot.doc.name, parts }
  parseManifest(manifest,index,manifest.id)
  const data = jsonFile(manifest)
  const unique = new Map(parts.map((p,i) => [p.id,i]))
  for (const [id,i] of unique) if (!index.sizes.has(pageName(id))) {
    extra += sealedSize(parts[i].bytes)
    entries++
  }
  if (sealedSize(data.size) > MAX_INDEX || (index.usage?.bytes ?? index.used) + extra + sealedSize(data.size) > MIRROR_CAP ||
    index.metadata + sealedSize(data.size) > MAX_METADATA ||
    (index.usage?.versions ?? index.items.size + index.incomplete) >= MAX_MANIFESTS || index.count + entries > MAX_ENTRIES)
    throw new MirrorFull('Folder limit reached · start another folder or export a private copy')
  const ownership=writer ? {cleanup:true,writer} : {}
  const plan={ ...mirror, ...ownership, pending:{ manifest, revision } }
  await commit(plan)
  const remember=rememberParts(plan,commit,start)
  let checked=0
  for (const [id,i] of unique) {
    if (!index.sizes.has(pageName(id))) await create(where.directory,pageName(id),await seal(blobs[i],where.key))
    if (await verifyPage(where,parts[i])) await remember?.()
    verified?.(++checked,unique.size)
  }
  await create(where.directory,headName(manifest.id),await seal(data,where.key))
  await verifyManifest(where,manifest)
  const saved = await inventory(where)
  valid(saved.space === index.space && saved.items.has(manifest.id), 'This folder changed during verification. Your local session is unchanged.')
  await commit({ space:index.space, base:manifest.id, ...ownership },revision)
  return summary(saved)
}

// Invoked only after the current revision and its pins have been committed
// locally. A crash before the receipt leaves all originals visible. After the
// receipt, any combination of remaining and already trashed files is readable.
export async function maintainMirror(where:Access,mirror:Mirror,index:MirrorIndex,now=Date.now()):Promise<MirrorIndex> {
  try { return await retireHistory(where,mirror,index,now) }
  catch (error) {
    // Cleanup is optional and runs after durable delivery. If the provider
    // cannot guard a mutation, keep syncing and refresh any partial receipt.
    if (!(error instanceof CleanupDeferred)) throw error
    return {...await listMirror(where),cleanupDeferred:error.message}
  }
}
async function retireHistory(where:Access,mirror:Mirror,index:MirrorIndex,now:number) {
  const store='read' in where.directory ? where.directory.managed : undefined
  const {writer,base}=mirror
  if (!store || !writer || !base || !mirror.cleanup || !index.cleanup || mirror.pending ||
      mirror.space!==index.space || index.incomplete || index.rows[0]?.id!==base ||
      index.rows.filter(row=>row.head).length!==1) return index
  const eligible=(current:Inventory)=>current.cleanup && current.space===index.space &&
    current.project===index.project && !current.incomplete && current.rows[0]?.id===base &&
    current.rows.filter(row=>row.head).length===1 && current.items.get(base)?.writer===writer &&
    Number.isSafeInteger(now) && current.rows.every(row=>row.saved<=now) &&
    store.history.receipts.every(receipt=>receipt.saved<=now)

  let work=pendingTrash(store.history,store,writer,now)
  if (!work.size && index.rows.length<29) return index
  let current=await inventory(where)
  if (!eligible(current)) return summary(current)
  if (!work.size) {
    const plan=await planRetirement(current,store,writer,where.key,now)
    if (!plan || (current.usage?.versions ?? current.items.size)>MAX_MANIFESTS ||
        plan.bytes.size>MAX_INDEX || current.metadata+plan.bytes.size>MAX_METADATA ||
        (current.usage?.bytes ?? current.used)+plan.bytes.size>MIRROR_CAP || current.count>=MAX_ENTRIES) return summary(current)
    // Verify every retained dependency, including audio referenced by another
    // revision. Pins are valid only for the same object version and hash.
    for (const item of current.items.values()) await verifyPages(where,item)
    await store.confirmListing()
    await create(where.directory,plan.name,plan.bytes)
    current=await inventory(where)
    if (!eligible(current)) return summary(current)
    valid(store.history.receipts.some(r=>r.id+'.oscompact'===plan.name))
  }

  // An authenticated receipt also journals interrupted cleanup. Every pass
  // checks the whole inventory and retained references again before trashing.
  await verifyPages(where,current.items.get(base)!)
  work=pendingTrash(store.history,store,writer,now)
  if(work.size)await store.confirmListing()
  for (const [name,expected] of work) await store.trash(name,expected)
  return summary(work.size ? await inventory(where) : current)
}
