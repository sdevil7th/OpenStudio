import {mirrorLimits,recoveryLimits} from '../limits'
import {retryDelay} from './retry'
import { CleanupDeferred, sameDriveBytes } from './retention'
import { Pause, Reconnect, Retry, type Destination, type Entry, type ProviderAPI, type Remote, type Token } from './transport'

// Same one-user My Drive working format as tools/platform/studio_sync/drive.py.
// File bytes remain immutable. Only authenticated managed-project receipts can
// direct Studio to move an exact, private object to the account's own trash.
const API = 'https://www.googleapis.com/drive/v3/'
const UPLOAD = 'https://www.googleapis.com/upload/drive/v3/files'
const FOLDER = 'application/vnd.google-apps.folder'
const MEDIA = 'application/octet-stream'
const FIELDS = 'id,name,mimeType,ownedByMe,shared,trashed,parents,driveId,isAppAuthorized,' +
  'capabilities(canAddChildren,canDownload,canEdit,canTrash),appProperties,version,size,sha256Checksum'
const CHANGED = 'Drive changed during transfer. Checking again.'
const FULL = 'Drive is full. Free storage in your account and retry.'
const ACCESS = 'Google Drive access changed. Reconnect the original account.'
const PRIVATE = 'Use your own private, writable OpenStudio project folder in My Drive.'
const PENDING = 'A pending Drive file changed. Check your working project before continuing.'
const marker = (id:string) => ({ studioWorkspace:id, studioFormat:'working-v1' })
const part = /^[a-f0-9]{8}-(?:[a-f0-9]{4}-){3}[a-f0-9]{12}\.(?:oschunk|osrevision|oscompact)$/
type Row = Record<string,unknown>
function check(value:unknown, message = 'Drive sent unexpected data. Transfer paused.'):asserts value {
  if (!value) throw new Pause(message)
}
function record(value:unknown):value is Row { return !!value && typeof value === 'object' && !Array.isArray(value) }
function id(value:unknown):string {
  check(typeof value === 'string' && /^[A-Za-z0-9_-]{1,190}$/.test(value))
  return value
}
function integer(value:unknown):string {
  check(typeof value === 'string' && /^\d{1,20}$/.test(value))
  return value
}
function validate(name:unknown, size:number):asserts name is string {
  check(typeof name === 'string' && (name === 'OpenStudio.osmirror' || part.test(name)),
    'Unexpected file in this Drive project. Keep unrelated files outside the project folder.')
  const limit = name === 'OpenStudio.osmirror' ? 4095 : name.endsWith('.oschunk') ? 4194304 + 36 : 262144
  check(Number.isSafeInteger(size) && size > 36 && size <= limit, 'Drive file size is outside Studio limits.')
}
function parse(data:ArrayBuffer):Row {
  try {
    const value:unknown = JSON.parse(new TextDecoder('utf-8',{fatal:true}).decode(data))
    if (record(value)) return value
  } catch { /* Do not print a provider response or token. */ }
  throw new Pause('Drive sent unreadable metadata.')
}
async function sha(data:ArrayBuffer) {
  return Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256',data)), b=>b.toString(16).padStart(2,'0')).join('')
}

class Expired extends Error {}
class Missing extends Pause {}
class ChangedPrecondition extends Retry {}
type Guard = {match?:string; tag?:string; probe?:true}
function rejected(status:number, body:ArrayBuffer, after:string|null):never {
  if (status === 401) throw new Expired()
  let reason:unknown
  try {
    const {error} = parse(body)
    if (record(error) && Array.isArray(error.errors) && record(error.errors[0])) reason = error.errors[0].reason
  } catch { /* Fall back to HTTP status. */ }
  if (reason === 'storageQuotaExceeded' || status === 507) throw new Pause(FULL)
  if (reason === 'dailyLimitExceeded') throw new Retry('Drive daily limit reached. Waiting for quota.', Math.max(3600000,retryDelay(after)))
  if (status === 408 || status === 429 || status >= 500 ||
      reason === 'rateLimitExceeded' || reason === 'userRateLimitExceeded') {
    throw new Retry('Drive is busy or unavailable. Retrying automatically.',retryDelay(after))
  }
  if (status === 409 || status === 412) throw new Retry(CHANGED)
  if (status === 403) throw new Reconnect(ACCESS)
  if (status === 404) throw new Missing('Drive file missing or unavailable. Check the original project.')
  throw new Pause('Drive refused this operation. Check access and available storage.')
}

type Query = Record<string,string>
type Post = { trash?:true; body:Uint8Array<ArrayBuffer>|string; type:string }
async function request(token:string, signal:AbortSignal|undefined, path:string, query:Query, post?:Post, limit=1048576, guard?:Guard) {
  const abort = new AbortController()
  const stop = () => abort.abort()
  const timer = setTimeout(stop,60000)
  signal?.addEventListener('abort',stop,{once:true})
  try {
    signal?.throwIfAborted()
    const url = (path === 'upload' ? UPLOAD : API+path) + '?' + new URLSearchParams(query)
    if (post?.trash && !guard?.match) throw new CleanupDeferred()
    const response = await fetch(url,{
      method:post?.trash ? 'PATCH' : post ? 'POST' : 'GET', credentials:'omit', referrerPolicy:'no-referrer', mode:'cors',
      cache:'no-store', redirect:'error', signal:abort.signal, body:post?.body,
      headers:{ Authorization:'Bearer '+token, ...(post && {'Content-Type':post.type}),
        ...(guard?.match && {'If-Match':guard.match}) },
    })
    const ok = response.status === 200 || response.status === 201
    const max = ok ? limit : 65536
    const reader = response.body?.getReader()
    const chunks:Uint8Array[] = []
    let size = 0
    if (reader) {
      try {
        const header = response.headers.get('content-length')
        if (header !== null) check(Number(integer(header)) <= max)
        for (;;) {
          const next = await reader.read()
          if (next.done) break
          size += next.value.byteLength
          check(size <= max, 'Drive response too large. Transfer stopped.')
          chunks.push(next.value)
        }
      } catch (error) {
        void reader.cancel().catch(()=>{})
        throw error
      }
    }
    const data = new Uint8Array(size)
    let offset = 0
    for (const chunk of chunks) {
      data.set(chunk,offset)
      offset += chunk.byteLength
    }
    if (guard?.match && response.status===412) throw new ChangedPrecondition(CHANGED)
    if (guard?.match && [400,405,501].includes(response.status)) throw new CleanupDeferred()
    if (!ok) rejected(response.status,data.buffer,response.headers.get('Retry-After'))
    if (guard) guard.tag=response.headers.get('etag') ?? undefined
    return data.buffer
  } catch (error) {
    signal?.throwIfAborted()
    if (error instanceof Pause || error instanceof Retry || error instanceof Expired || error instanceof CleanupDeferred) throw error
    if (guard?.probe) throw new CleanupDeferred()
    throw new Retry('Cannot reach Google Drive. Local edits are safe.')
  } finally {
    clearTimeout(timer)
    signal?.removeEventListener('abort',stop)
  }
}

class Session {
  private bearer?:string
  private owner?:string
  private free = 0
  constructor(private token:Token, private signal?:AbortSignal, owner?:string) {
    if (owner !== undefined) this.owner = id(owner)
  }
  private async call(path:string, query:Query, post?:Post, max?:number, guard?:Guard) {
    for (const renewal of [false,true]) {
      this.signal?.throwIfAborted()
      const bearer = await this.token(renewal)
      if (!/^[!-~]{1,8192}$/.test(bearer)) throw new Reconnect(ACCESS)
      try {
        if (path === 'about' || bearer !== this.bearer) {
          const data = await request(bearer,this.signal,'about',{fields:'user(me,permissionId),storageQuota(limit,usage)'})
          const { user,storageQuota } = parse(data)
          if (!record(user) || user.me !== true) throw new Reconnect(ACCESS)
          const owner = id(user.permissionId)
          if (this.owner && this.owner !== owner) throw new Reconnect(ACCESS)
          check(record(storageQuota) && storageQuota.limit && storageQuota.usage, 'Drive could not confirm storage limits.')
          this.free = Math.max(0,Number(BigInt(integer(storageQuota.limit))-BigInt(integer(storageQuota.usage))))
          this.owner = owner
          this.bearer = bearer
          if (path === 'about') return data
        }
        return await request(bearer,this.signal,path,query,post,max,guard)
      } catch (error) {
        if (!(error instanceof Expired)) throw error
        this.bearer = undefined
      }
    }
    throw new Reconnect(ACCESS)
  }
  async account() {
    await this.call('about',{})
    return this.owner!
  }
  async meta(path:string, query:Query, post?:Post, guard?:Guard) { return parse(await this.call(path,query,post,undefined,guard)) }
  async generate() {
    const {ids} = await this.meta('files/generateIds',{count:'1',space:'drive'})
    check(Array.isArray(ids) && ids.length === 1)
    return id(ids[0])
  }
  async media(file:string,size:number) { return this.call('files/'+id(file),{alt:'media'},undefined,size) }
  async each(q:string, accept:(item:unknown)=>void) {
    const query:Query = {q,spaces:'drive',corpora:'user',pageSize:'512',fields:'nextPageToken,incompleteSearch,files('+FIELDS+')'}
    const seen = new Set<string>()
    for (;;) {
      const page = await this.meta('files',query)
      if (page.incompleteSearch) throw new Retry('Drive search was incomplete. Retrying.')
      check(Array.isArray(page.files) && page.files.length <= 512)
      for (const item of page.files) accept(item)
      if (!('nextPageToken' in page)) return
      const next = page.nextPageToken
      check(typeof next === 'string' && next.length > 0 && next.length <= 4096 && !seen.has(next) && seen.size < 128)
      seen.add(next)
      query.pageToken = next
    }
  }
  requireSpace(size:number) { check(this.free >= size,FULL) }
  uploaded(size:number) { this.free -= size }
}

function owned(item:unknown, folder:string, isFolder:boolean):asserts item is Row {
  check(record(item) && item.mimeType === (isFolder ? FOLDER : MEDIA) && item.ownedByMe === true &&
    item.shared === false && item.trashed === false && !item.driveId && item.isAppAuthorized === true &&
    record(item.capabilities) && item.capabilities.canEdit === true &&
    item.capabilities[isFolder?'canAddChildren':'canDownload'] === true &&
    record(item.appProperties) && Object.keys(item.appProperties).length === 2 &&
    item.appProperties.studioFormat === 'working-v1' && item.appProperties.studioWorkspace === folder, PRIVATE)
  check(isFolder ? item.id === folder :
    item.id !== folder && Array.isArray(item.parents) && item.parents.length === 1 && item.parents[0] === folder, PRIVATE)
}
function destination(raw:unknown,owner:string,folder:string):Destination {
  owned(raw,folder,true)
  check(typeof raw.name === 'string')
  const label = raw.name.replace(/[\x00-\x1f\x7f\u202a-\u202e\u2066-\u2069]/g,'').trim().slice(0,200)
  return {owner,id:folder,label:label || 'OpenStudio Project '+folder.slice(-8)}
}
function fileInfo(raw:unknown, folder:string) {
  owned(raw,folder,false)
  const size = Number(integer(raw.size))
  const {name,sha256Checksum:digest} = raw
  validate(name,size)
  check(typeof digest === 'string' && /^[0-9a-f]{64}$/.test(digest))
  const file = id(raw.id)
  return {name,file,entry:{size,version:[file,integer(raw.version),digest].join(':')}}
}
function same(a:Entry,b:Entry) { return a.version === b.version && a.size === b.size }

// Drive permits duplicate filenames. Pin each generated ID before sending
// the multipart POST. An interrupted upload can then retry that same ID even
// if the device was restarted and name search still has stale results.
interface Reservation { name:string; digest:string; file:string; earlier?:string[] }
type Journal = (scope:string, seen:Map<string,Entry>, add?:Reservation)=>Promise<Reservation|undefined>
export function reconcileDriveWrites(pending:Reservation[], seen:Map<string,Entry>, add?:Reservation) {
  check(Array.isArray(pending) && pending.length <= 128,PENDING)
  const next:Reservation[] = []
  const names=new Set<string>(), files=new Set<string>()
  const listedIDs=new Set(Array.from(seen.values(),entry=>entry.version.split(':')[0]))
  for (const saved of pending) {
    check(saved && typeof saved.name === 'string' && typeof saved.digest === 'string' &&
      /^[0-9a-f]{64}$/.test(saved.digest) && id(saved.file),PENDING)
    check((saved.name==='OpenStudio.osmirror'||part.test(saved.name)) &&
      !names.has(saved.name) && !files.has(saved.file),PENDING)
    names.add(saved.name)
    files.add(saved.file)
    const earlier = saved.earlier ?? []
    check(Array.isArray(earlier) && earlier.length <= 255 && earlier.every(d=>typeof d === 'string' && /^[0-9a-f]{64}$/.test(d)),PENDING)
    const listed = seen.get(saved.name)
    if (listed) {
      const [file,,digest] = listed.version.split(':')
      check(file === saved.file && (digest === saved.digest || earlier.includes(digest)),PENDING)
    } else {
      check(!listedIDs.has(saved.file),PENDING)
      next.push(saved)
    }
  }
  let selected:Reservation|undefined
  if (add) {
    check((add.name==='OpenStudio.osmirror'||part.test(add.name)) && /^[0-9a-f]{64}$/.test(add.digest) &&
      id(add.file) && !listedIDs.has(add.file) && !seen.has(add.name),PENDING)
    const index = next.findIndex(item=>item.name===add.name)
    if (index >= 0) {
      // After a crash the editor re-seals the same immutable part with a
      // fresh nonce. Keep its ID fixed. Drive may eventually report either
      // exact ciphertext, and the editor must still authenticate the content.
      const previous = next[index]
      const earlier = Array.from(new Set([previous.digest,...previous.earlier ?? []])).filter(hash=>hash !== add.digest)
      check(earlier.length <= 255,'Too many interrupted attempts. Check the existing Drive project.')
      selected = next[index] = {...add,file:previous.file,earlier}
    } else {
      check(!files.has(add.file),PENDING)
      check(next.length < 128,'Several Drive files are still unconfirmed. Verify the older edits first.')
      next.push(add)
      selected = add
    }
  }
  return {next,selected}
}

const remember:Journal = async (scope,seen,add) => {
  const unavailable = new Pause('Cannot record a pending Drive transfer. Check device storage.')
  let db:IDBDatabase|undefined
  try {
    const connection = await new Promise<IDBDatabase>((resolve,reject)=>{
      const request = indexedDB.open('openstudio-drive-pending',1)
      request.onupgradeneeded = () => request.result.createObjectStore('writes')
      request.onsuccess = () => resolve(request.result)
      request.onerror = () => reject(unavailable)
    })
    db = connection
    return await new Promise<Reservation|undefined>((resolve,reject)=>{
      const tx = connection.transaction('writes','readwrite')
      const store = tx.objectStore('writes')
      const read = store.get(scope)
      let selected:Reservation|undefined
      tx.oncomplete = () => resolve(selected)
      tx.onabort = () => reject(unavailable)
      read.onsuccess = () => {
        try {
          const pending = read.result ?? []
          const result = reconcileDriveWrites(pending,seen,add)
          selected = result.selected
          if (result.next.length) {
            if (add || result.next.length !== pending.length) store.put(result.next,scope)
          } else if (pending.length) store.delete(scope)
        } catch (error) {
          reject(error)
          tx.abort()
        }
      }
    })
  } catch (error) {
    if (error instanceof Pause) throw error
    throw unavailable
  } finally { db?.close() }
}

class WorkingProject implements Remote {
  private entries?:Map<string,Entry>
  private acknowledged?:Entry
  private folder:string
  private scope:string
  private session:Session
  private checkedMatch=false
  constructor(token:Token, signal:AbortSignal|undefined, where:Destination, private journal:Journal) {
    this.folder = id(where.id)
    this.scope = id(where.owner)+'/'+this.folder
    this.session = new Session(token,signal,where.owner)
  }
  private async checkFolder() {
    owned(await this.session.meta('files/'+this.folder,{fields:FIELDS}),this.folder,true)
  }
  async inspect() {
    this.entries = undefined
    await this.session.account()
    await this.checkFolder()
  }
  private async files(only?:string) {
    const query = "'"+this.folder+"' in parents and trashed = false" + (only ? " and name = '"+only+"'" : '')
    const records = new Map<string,Entry>()
    const ids = new Set<string>()
    let total = 0
    await this.session.each(query,item=>{
      const {name,file,entry} = fileInfo(item,this.folder)
      check(!records.has(name) && !ids.has(file) && (!only || name === only),
        'Drive contains duplicate project files. All copies were kept.')
      total += entry.size
      check(records.size < recoveryLimits.objects && total <= recoveryLimits.bytes,'Drive project is over the Studio limit.')
      ids.add(file)
      records.set(name,entry)
    })
    return records
  }
  async list() {
    this.entries = undefined
    await this.checkFolder()
    const records = await this.files()
    await this.journal(this.scope,records)
    this.entries = new Map(Array.from(records,([name,entry])=>[name,{...entry}]))
    return records
  }
  async revalidate(name:string,previous:Entry,current:Entry) {
    // Drive's version also advances for server-side metadata changes.
    // Require the same private object, byte count and SHA-256. Check the
    // new metadata against the current listing and hash a fresh download
    // before carrying a previously authenticated pin forward.
    const pin = /^([A-Za-z0-9_-]{1,190}):(\d{1,20}):([0-9a-f]{64})$/
    const from = pin.exec(previous.version), to = pin.exec(current.version)
    if (!from || !to || previous.size!==current.size || from[1]!==to[1] ||
        from[3]!==to[3] || BigInt(to[2])<=BigInt(from[2])) return false
    await this.readListed(name,current)
    return true
  }
  async read(name:string,entry:Entry) {
    const uploaded=this.acknowledged
    this.acknowledged=undefined
    validate(name,entry.size)
    const expected = this.entries?.get(name)
    if (!expected || !same(entry,expected)) throw new Retry(CHANGED)
    // Only the immediate readback of our own acknowledged upload may
    // discover a newer metadata version during its initial preflight.
    return this.readListed(name,expected,uploaded===expected)
  }
  // A just-created file has a validated listing but does not enter the
  // public catalog until create() has verified the upload acknowledgement.
  private async readListed(name:string,expected:Entry,fresh=false) {
    const [file,,digest] = expected.version.split(':')
    const confirm=async(before:Entry)=>{
      const actual=fileInfo(await this.session.meta('files/'+id(file),{fields:FIELDS}),this.folder)
      if (actual.name!==name || !sameDriveBytes(before,actual.entry) ||
          BigInt(actual.entry.version.split(':')[1])<BigInt(before.version.split(':')[1]))
        throw new Retry(CHANGED)
      return actual.entry
    }
    // An upload can finish indexing between the preflight and readback.
    // Discard that stream and demand a stable version around a second full
    // download. Only a subsequent verified listing may advance stored pins.
    let prior=expected
    for (let attempt=0;attempt<2;attempt++) {
      await this.checkFolder()
      const before=await confirm(prior)
      if(!same(before,prior) && (!fresh || attempt!==0)) throw new Retry(CHANGED)
      const data=await this.session.media(file,expected.size)
      check(data.byteLength===expected.size && await sha(data)===digest,'Drive content verification failed.')
      const after=await confirm(before)
      if (!same(before,after)) { prior=after;continue }
      await this.checkFolder()
      return new Blob([data],{type:MEDIA})
    }
    throw new Retry(CHANGED)
  }
  private async unchanged() {
    // A conditional write can protect one object only. Also reject a stale
    // inventory, including newly published heads and changed dependencies.
    const before=this.entries
    const current=await this.files()
    if (!before || before!==this.entries || before.size!==current.size) throw new Retry(CHANGED)
    for (const [name,entry] of before) {
      const latest=current.get(name)
      if (!latest || !same(latest,entry)) throw new Retry(CHANGED)
    }
    await this.checkFolder()
  }
  private async cleanupGuard(name:string,expected:Entry) {
    const path='files/'+id(expected.version.split(':')[0])
    const guard:Guard={}
    const detail=await this.session.meta(path,{fields:FIELDS},undefined,guard)
    const actual=fileInfo(detail,this.folder)
    check(actual.name===name && same(expected,actual.entry),'Drive cannot verify this file for automatic cleanup.')
    if(!record(detail.capabilities) || detail.capabilities.canTrash!==true)throw new CleanupDeferred()
    // Never invent a provider validator from version or SHA. Require a
    // strong, CORS-visible ETag and demonstrate that a deliberately invalid
    // condition fails on a read-only request before any retirement.
    if (!guard.tag || !/^"[!#-~]{1,512}"$/.test(guard.tag)) throw new CleanupDeferred()
    if (!this.checkedMatch) {
      try {
        await this.session.meta(path,{fields:FIELDS},undefined,{match:'"studio-check-'+crypto.randomUUID()+'"',probe:true})
        throw new CleanupDeferred()
      } catch (e) {
        if (!(e instanceof ChangedPrecondition)) throw e
        this.checkedMatch=true
      }
    }
    return guard.tag
  }
  async trash(name:string,expected:Entry) {
    validate(name,expected.size)
    check(name.endsWith('.oschunk') || name.endsWith('.osrevision'),PRIVATE)
    const listed = this.entries?.get(name)
    if (!listed || !same(expected,listed)) throw new Retry(CHANGED)
    const [file,,digest]=expected.version.split(':')
    const path='files/'+id(file)
    await this.checkFolder()
    const match=await this.cleanupGuard(name,expected)
    await this.unchanged()
    const result=await this.session.meta(path,{fields:'id,ownedByMe,trashed,size,sha256Checksum'},
      {trash:true,type:'application/json',body:JSON.stringify({trashed:true})},{match})
    if (result.id!==file || result.ownedByMe!==true || result.trashed!==true ||
        result.sha256Checksum!==digest || result.size!==String(expected.size)) throw new Retry(CHANGED)
    this.entries?.delete(name)
  }
  async create(name:string,bytes:Blob) {
    validate(name,bytes.size)
    check(await bytes.slice(0,8).text() === 'OSPRIV01','Only encrypted working files can be sent to Drive.')
    const entries = this.entries ?? await this.list()
    let used = bytes.size
    for (const entry of entries.values()) used += entry.size
    check(entries.size < mirrorLimits.objects && used <= mirrorLimits.bytes,'Drive project is at the Studio limit.')
    this.session.requireSpace(bytes.size)
    await this.checkFolder()
    if (entries.has(name) || (await this.files(name)).size) throw new Retry(CHANGED)
    const receipt=name.endsWith('.oscompact')
    if (receipt) {
      // The receipt ID is the first retiring revision. Do not publish a
      // journal hiding old versions if conditional cleanup is unavailable.
      const target=name.slice(0,-'.oscompact'.length)+'.osrevision'
      const prior=entries.get(target)
      if (!prior) throw new Retry(CHANGED)
      await this.cleanupGuard(target,prior)
    }
    const source = new Uint8Array(await bytes.arrayBuffer())
    const digest = await sha(source.buffer)
    const saved = await this.journal(this.scope,entries,{name,digest,file:await this.session.generate()})
    check(saved && saved.digest === digest && saved.name === name,PENDING)
    const info = {id:id(saved.file),name,mimeType:MEDIA,parents:[this.folder],appProperties:marker(this.folder)}
    const boundary = 'studio-'+crypto.randomUUID()
    // The largest encrypted page fits a single bounded multipart request.
    // Use explicit bytes so WebKit can expose the exact body to request
    // interception and retry the same payload after an expired bearer.
    const encoder = new TextEncoder()
    const header = encoder.encode('--'+boundary+'\r\nContent-Type: application/json; charset=UTF-8\r\n\r\n'+
      JSON.stringify(info)+'\r\n--'+boundary+'\r\nContent-Type: '+MEDIA+'\r\n\r\n')
    const trailer = encoder.encode('\r\n--'+boundary+'--\r\n')
    const body = new Uint8Array(header.length+source.length+trailer.length)
    body.set(header)
    body.set(source,header.length)
    body.set(trailer,header.length+source.length)
    if (receipt) await this.unchanged()
    else await this.checkFolder()
    const sent = fileInfo(await this.session.meta('upload',{uploadType:'multipart',fields:FIELDS},
      {type:'multipart/related; boundary='+boundary,body}),this.folder)
    check(sent.name === name && sent.file === saved.file && sent.entry.size === bytes.size &&
      sent.entry.version.split(':')[2] === digest,'Drive did not confirm the expected file.')
    this.session.uploaded(bytes.size)
    // One complete post-write inventory verifies folder privacy, all names
    // and duplicate IDs. Avoid a separate name search before the full listing.
    await this.checkFolder()
    const inventory = await this.files()
    const fresh = inventory.get(name)
    if (!fresh) throw new Retry('Waiting for Drive to index the new file.')
    check(same(sent.entry,fresh) || await this.revalidate(name,sent.entry,fresh),PENDING)
    await this.journal(this.scope,inventory)
    this.entries = new Map(Array.from(inventory,([key,entry])=>[key,{...entry}]))
    this.acknowledged=this.entries.get(name)
    return inventory
  }
}

export function drive(token:Token, signal?:AbortSignal, journal:Journal = remember):ProviderAPI {
  const session = new Session(token,signal)
  return {
    identity:()=>session.account(),
    async discover() {
      const owner = await session.account()
      const folders:Destination[]=[]
      const seen=new Set<string>()
      let restricted=false
      const query = "trashed = false and 'me' in owners and mimeType = '"+FOLDER+
        "' and appProperties has { key='studioFormat' and value='working-v1' }"
      await session.each(query,item=>{
        if (!record(item) || item.shared !== false || item.ownedByMe !== true || item.trashed !== false || item.driveId) return
        const folder = id(item.id)
        check(!seen.has(folder) && seen.size < 512,'Too many Drive project folders. Refresh the project list.')
        seen.add(folder)
        // An old read-only folder must not block a different writable one.
        // Keep pagination, duplicates, malformed data and account errors fatal.
        if(item.isAppAuthorized===false || (record(item.capabilities) &&
            (item.capabilities.canEdit===false || item.capabilities.canAddChildren===false))) {
          restricted=true
          return
        }
        folders.push(destination(item,owner,folder))
      })
      if(!folders.length && restricted)throw new Pause(PRIVATE)
      return folders
    },
    async reserve() {
      const owner = await session.account()
      session.requireSpace(1)
      const folder = await session.generate()
      return {owner,id:folder,label:'OpenStudio Project '+folder.slice(-8)}
    },
    async create(reserved) {
      const owner = await session.account()
      if (reserved && reserved.owner !== owner) throw new Reconnect(ACCESS)
      const folder = reserved ? id(reserved.id) : await session.generate()
      if (reserved) {
        check(reserved.label==='OpenStudio Project '+folder.slice(-8),PENDING)
        // A previous attempt can have succeeded without reaching the client.
        // Search-by-name is eventually consistent and allows duplicates.
        try { return destination(await session.meta('files/'+folder,{fields:FIELDS}),owner,folder) }
        catch (error) { if (!(error instanceof Missing)) throw error }
      }
      session.requireSpace(1)
      const meta = {id:folder,name:'OpenStudio Project '+folder.slice(-8),mimeType:FOLDER,appProperties:marker(folder)}
      try {
        const sent = await session.meta('files',{fields:FIELDS},
          {type:'application/json; charset=UTF-8',body:JSON.stringify(meta)})
        owned(sent,folder,true)
      } catch (error) {
        // A lost acknowledgement can be recovered by the generated ID.
        if (!(error instanceof Retry)) throw error
        try { return destination(await session.meta('files/'+folder,{fields:FIELDS}),owner,folder) }
        catch (recovery) { if (recovery instanceof Reconnect) throw recovery; throw error }
      }
      return destination(await session.meta('files/'+folder,{fields:FIELDS}),owner,folder)
    },
    open(where) { return new WorkingProject(token,signal,where,journal) },
  }
}
