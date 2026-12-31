import {openProjects,swapProjects} from './openProjects'
import {assertStoredKey, checkStored, expireVersions, healthyIndex, prepareVersion, type Version, type VersionChange} from './projectLibrary'
import type {RecordedPrefix} from './recordingProgress'
import { MAX_BLOCKS, checkedBlock, rescueReader, storedPrefix } from './journalPrefix'
import {assignmentKey, journalKeys, verifyEmptyJournal, JournalMismatch, recordingIdentity, recordingLayout, recordingSeal,
  throughKey, verifyReceipt, verifyRecordingOwner} from './recordingSeal'
import {validClockBlock,type CaptureSpeed,type ClockBlock} from './hardware/captureTiming'
import { request as requestCloud, cloudWorker } from './sync/direct/client'
import { cloudHold, cloudWait } from './sync/direct/retry'
import { Pause, Reconnect, Retry } from './sync/direct/transport'
import { Backups, type Grant, type WorkspaceChange } from './sync/folder'
import { addTake, blank, framesOf, channelsOf, isDisk, storageBytes, readFrames, ramBytes, BYTE_LIMIT, type Media, type Session, type Source, type DiskSound } from './session'

export interface Snapshot { doc: Session; media: Media }
// A song can contain work before it has a single audio frame. Treat new
// optional fields as meaningful unless they are part of the empty session.
export function hasProjectWork(doc:Session) {
  if (doc.tracks.length || doc.name!=='Untitled session' || (doc.tempoIntent && doc.tempoIntent!=='unset')) return true
  return Object.entries(doc).some(([key,value])=>value!==undefined &&
    !['id','tracks','name','tempoIntent'].includes(key))
}
export interface Draft {
  // Local only. A first take on a blank workspace has revision 0 and no head.
  revision?:number
  checked?:1
  dialogue?:1
  project?:string
  inputPins?:number[]
  secondAsset?:string
  extraAssets?:string[]
  speed?:CaptureSpeed
  channels?:number
  correction?:number
  asset:string
  start:number
  name:string
}
// Shift late input earlier. Preserve all raw samples, including any before the timeline.
export function placeTake(doc: Session, draft: Draft, frames: number) {
  const shift = draft.correction ?? 0
  const next = addTake(doc, draft.asset, draft.name, Math.max(0, draft.start - shift), frames)
  // Even crash recovery publishes a dialogue candidate muted. Approval
  // and permission to include a voice in the song are separate choices.
  const track=next.tracks[next.tracks.length-1]
  if(draft.dialogue)track.muted=true
  const clip=track.clips[0]
  const offset = Math.max(0, shift - draft.start)
  if (offset < frames) { clip.offset = offset; clip.length -= offset }
  else clip.start = draft.start
  return next
}

// One journal carries all planes on a shared sample clock. Split only after
// timing correction, so normal stop and interrupted recovery are identical.
export function recordedTake(previous:Snapshot,draft:Draft,source:Source):Snapshot {
  const media=new Map(previous.media)
  let doc=previous.doc
  const {split,channels,ids}=recordingLayout(draft)
  const frames=framesOf(source)
  if(channels!==channelsOf(source) || !frames ||
      (isDisk(source)?source.planes.some(p=>p.size!==frames*4):source.some(p=>p.length!==frames)))
    throw Error('Incomplete input recording.')
  for(const [i,asset] of ids.entries()) {
    if(!asset || media.has(asset)) throw Error('Recording source conflict.')
    const sound:Source=!split?source:isDisk(source)?{...source,planes:[source.planes[i]]}:[source[i]]
    media.set(asset,sound)
    const name=split?draft.name+' · Input '+(draft.inputPins?.[i]??i+1):draft.name
    doc=placeTake(doc,{...draft,asset,name},framesOf(sound))
  }
  return {doc,media}
}

export type {Version} from './projectLibrary'
export {expireVersions} from './projectLibrary'

interface Head { doc: Session; revision: number }

type Opening = {signal:AbortSignal;checking(active:boolean):void;progress?:(checked:number,total:number)=>void}

// A slow direct download must remain skippable. A cancelled read never owns
// the workspace or advances the local pointer. Keep folder access separate.
async function successor(grant:Grant,opening?:Opening) {
  const {mirror,directory,key,provider} = grant
  if (!mirror?.base || mirror.pending || !provider) return
  if (grant.direct) {
    opening?.checking(true)
    try { return await requestCloud({mode:'advance',grant},120000,opening?.signal,opening?.progress) }
    finally { opening?.checking(false) }
  }
  if (!directory || typeof directory === 'string') return
  const worker = new Worker(new URL('./sync/mirror.worker.ts',import.meta.url),{ type:'module' })
  let timer:number|undefined
  try {
    return await new Promise<{snapshot:Snapshot;id:string}|undefined>(resolve=>{
      worker.onerror = worker.onmessageerror = () => resolve(undefined)
      worker.onmessage = e => resolve(e.data?.snapshot && e.data?.id ? e.data : undefined)
      timer = window.setTimeout(()=>resolve(undefined),6000)
      worker.postMessage({mode:'advance',where:{directory,key},base:mirror.base,space:mirror.space,provider})
    })
  } finally { window.clearTimeout(timer); worker.terminate() }
}

function done(tx: IDBTransaction) {
  return new Promise<void>((resolve, reject) => {
    tx.oncomplete = () => resolve()
    tx.onabort = () => reject(tx.error ?? Error('Storage write was interrupted.'))
  })
}

// A legacy take has no receipt keys at all. A present undefined is
// damaged metadata and must not be collapsed into that legacy case.
function receiptValue(row:unknown) {
  if (!Array.isArray(row)) throw new JournalMismatch()
  return row.length ? row[0]??null : undefined
}

function request<T>(req: IDBRequest<T>) {
  return new Promise<T>((resolve, reject) => {
    req.onsuccess = () => resolve(req.result)
    req.onerror = () => reject(req.error)
  })
}

export function joinBlocks(blocks: Float32Array[]) {
  const samples = new Float32Array(blocks.reduce((n, b) => n + b.length, 0))
  let at = 0
  for (const block of blocks) { samples.set(block, at); at += block.length }
  return samples
}

// Keep writes constant-size during capture. Seal or recover the immutable
// prefix in bounded batches after the input owner has stopped. The journal is
// cleared only by the same durable transaction that publishes the new asset.
type Plane = Float32Array<ArrayBuffer>
export type JournalBlock = Plane | { left: Plane; right: Plane; extra?:Plane[] }
function validPlane(block: unknown): block is Plane {
  return block instanceof Float32Array && block.length >= 1 && block.length <= 8192
}
function validBlock(block: JournalBlock, channels: number) {
  if (channels === 1) return validPlane(block)
  if(!('left' in block) || !validPlane(block.left) || !validPlane(block.right) ||
      block.left.length!==block.right.length) return false
  if(block.extra===undefined) return channels===2
  if(!Array.isArray(block.extra) || block.extra.length!==channels-2) return false
  for(const plane of block.extra) if(!validPlane(plane) || plane.length!==block.left.length) return false
  return true
}
export async function journalSource(db: IDBDatabase, channels = 1, speed?:CaptureSpeed, count?:number,
    owner?:Pick<Draft,'asset'|'checked'>): Promise<DiskSound> {
  const total=count??await request(db.transaction('chunks').objectStore('chunks').count())
  if(total>MAX_BLOCKS) throw Error('Too many recording blocks. Original blocks retained.')
  const prefix=await storedPrefix(db,total,{channels,speed,asset:owner?.asset,checked:owner?.checked},new AbortController().signal,()=>{})
  if(prefix.stop || prefix.blocks!==total) throw Error('Incomplete recording journal. Original blocks retained.')
  return prefix.sound
}

// Small sessions keep the old typed-array shape for older readers and
// browsers that cannot persist Blob values in a private profile.
export async function forWorkspace(source: Source, media: Media): Promise<Source> {
  if (Array.isArray(source)) return source
  const size = source.frames * 4 * source.planes.length
  return size <= 2 * 1024 * 1024 && ramBytes(media) + size <= BYTE_LIMIT
    ? readFrames(source, 0, source.frames) : source
}

// Some private profiles can write arrays but reject Blob values. Probe an
// isolated key, never a user project. Do not disable short takes on those hosts.
async function canStoreBlobs(db: IDBDatabase) {
  try {
    const tx = db.transaction('info', 'readwrite')
    const store = tx.objectStore('info')
    store.put(new Blob(['ok']), 'blob-capability')
    const read = request<Blob>(store.get('blob-capability'))
    store.delete('blob-capability')
    const [blob] = await Promise.all([read, done(tx)])
    return (await blob.text()) === 'ok'
  } catch { return false }
}

export async function residentCopy(snapshot: Snapshot) {
  if (storageBytes(snapshot.media) > BYTE_LIMIT)
    throw Error('This browser profile can save only 64 MiB of audio. Use a regular browser window for longer sessions.')
  const media: Media = new Map()
  for (const [id, sound] of snapshot.media)
    media.set(id, Array.isArray(sound) ? sound : await readFrames(sound, 0, sound.frames))
  return { doc: snapshot.doc, media }
}

// One workspace per origin. Hold an exclusive Web Lock across load and recovery.
export class Library {
  private revision = 0
  private nextBlock = 0
  private recordedFrames=0
  private activeDraft?:Draft
  private pendingSeal?:ReturnType<typeof recordingSeal>
  private channels = 1
  private speed?:CaptureSpeed
  private committed: Media = new Map()
  private constructor(private readonly db: IDBDatabase, readonly largeFiles: boolean) {}

  private async storeGrant(grant?:Grant) {
    const tx = this.db.transaction('info', 'readwrite', { durability: 'strict' })
    if (grant) tx.objectStore('info').put(grant, 'folder')
    else tx.objectStore('info').delete('folder')
    await done(tx)
  }
  readonly backups = new Backups(grant=>this.storeGrant(grant))
  connect(code: string, snapshot: Snapshot) { return this.backups.connect(code, snapshot, this.revision) }

  static async open(progress?:(label:string)=>void) {
    const req = indexedDB.open('openstudio-workspace', 1)
    req.onblocked = () => progress?.('Waiting for another Studio window to close…')
    req.onupgradeneeded = () => {
      for (const store of ['info', 'audio', 'chunks']) req.result.createObjectStore(store)
    }
    const db = await request(req)
    db.onversionchange = () => db.close()
    progress?.('Checking local audio storage…')
    return new Library(db, await canStoreBlobs(db))
  }

  // Android's scheduled job uses the same single-writer lock as the editor.
  // Never seal a take, switch the document or change the audio in a background job.
  async flushCloud(signal:AbortSignal):Promise<'done'|'retry'|'inactive'> {
    try { return await this.flushWhileLocked(signal) }
    finally { this.db.close() }
  }

  private async flushWhileLocked(signal:AbortSignal):Promise<'done'|'retry'|'inactive'> {
    if (signal.aborted) return 'retry'
    const tx=this.db.transaction(['info','chunks'])
    const info=tx.objectStore('info')
    const [grant,head,journal,chunks]=await Promise.all([
      request<Grant|undefined>(info.get('folder')),
      request<Head|undefined>(info.get('head')),
      Promise.all(journalKeys.map(key=>request(info.getKey(key)))), request(tx.objectStore('chunks').count()),
    ])
    if (signal.aborted || journal.some(key=>key!==undefined) || chunks) return 'retry'
    if ((!grant?.direct && !grant?.enroll) || !head || grant.project!==head.doc.id) return 'inactive'
    // Preserve scheduling for new sessions awaiting their first take. A blocked
    // login needs an explicit foreground action, never a background consent UI.
    if (grant.enroll && !head.doc.tracks.length || cloudWait(grant.hold)===Infinity) return 'done'
    if (cloudWait(grant.hold) || navigator.onLine===false) return 'retry'
    let snapshot:Snapshot|undefined
    if (grant.latest!==head.revision || grant.mirror?.pending) {
      const store=this.db.transaction('audio').objectStore('audio')
      const [ids,data]=await Promise.all([request(store.getAllKeys()),request<Source[]>(store.getAll())])
      for(const id of ids) assertStoredKey(id)
      snapshot={doc:head.doc,media:new Map(ids.map((id,i)=>[String(id),data[i]]))}
      checkStored(snapshot.doc,snapshot.media)
    }
    if (signal.aborted) return 'retry'
    const worker=cloudWorker()
    let cancel:()=>void=()=>{}
    let writing:Promise<void>|undefined
    try {
      return await new Promise<'done'|'retry'>(resolve=>{
        cancel=()=>resolve('retry')
        signal.addEventListener('abort',cancel,{once:true})
        let active=grant
        worker.onerror=worker.onmessageerror=cancel
        worker.onmessage=async ({data})=>{
          if (signal.aborted) {cancel();return}
          if (data.activity===true) return
          if (data.done) {resolve('done');return}
          try {
            if (data.error) {
              const hold=cloudHold(data)
              writing=this.storeGrant({...active,hold})
              await writing
              resolve(data.blocked?'done':'retry')
              return
            }
            active={...active,...data.persist}
            writing=this.storeGrant(active)
            await writing
            if (!signal.aborted) worker.postMessage('committed')
          } catch { cancel() }
        }
        worker.postMessage({mode:'save',grant,snapshot,revision:head.revision,scheduled:true})
      })
    } finally {
      signal.removeEventListener('abort',cancel)
      worker.terminate()
      // Do not release the exclusive workspace lock until the last durable
      // checkpoint has completed, even if foreground launch interrupted us.
      await writing?.catch(()=>{})
    }
  }

  async load(opening?:Opening) {
    const tx = this.db.transaction(['info', 'audio', 'chunks'], 'readonly')
    const info=tx.objectStore('info')
    const [head, journal, chunks, assets, sounds, grant] = await Promise.all([
      request<Head | undefined>(info.get('head')),
      Promise.all(journalKeys.map(key=>request<unknown[]>(info.getAll(key,1)))),
      request(tx.objectStore('chunks').count()),
      request(tx.objectStore('audio').getAllKeys()),
      request<Source[]>(tx.objectStore('audio').getAll()),
      request<Grant | undefined>(info.get('folder')),
    ])
    const draft=journal[0][0] as Draft|undefined
    const assignment=receiptValue(journal[1]),through=receiptValue(journal[2])
    this.revision = head?.revision ?? 0
    for(const id of assets) assertStoredKey(id)
    const media = new Map(assets.map((id, i) => [String(id), sounds[i]]))
    if (head!==undefined && (!head?.doc || !Number.isSafeInteger(head.revision) || head.revision<1) ||
        head===undefined && media.size) throw Error('The workspace index is damaged. Check local recovery copies.')
    const doc = head?.doc ?? blank(true)
    checkStored(doc, media)
    this.committed = new Map(media)
    if (chunks && !draft) {
      // An orphaned journal must never be attributed to the next recording.
      return { doc, media, recovered:false, pendingRecovery:true, orphan:true }
    }
    if (draft && chunks) {
      let recovered: Snapshot
      let recoveredPrefix: RecordedPrefix
      try {
        verifyRecordingOwner(draft,head)
        verifyReceipt(draft,assignment,through,chunks)
        const pcm = await journalSource(this.db, draft.channels,draft.speed,chunks,draft)
        verifyReceipt(draft,assignment,through,chunks,pcm.frames)
        const sound = !this.largeFiles && storageBytes(media) + pcm.frames * pcm.planes.length * 4 <= BYTE_LIMIT
          ? await readFrames(pcm, 0, pcm.frames) : await forWorkspace(pcm, media)
        recovered=recordedTake({doc,media},{...draft,name:draft.name+' (recovered)'},sound)
        checkStored(recovered.doc,recovered.media)
        recoveredPrefix={blocks:chunks,frames:pcm.frames}
        this.pendingSeal=recordingSeal(draft,chunks,pcm.frames)
      } catch {
        // Rescue the last committed document, keeping the original journal intact.
        return { doc, media, recovered:false, pendingRecovery:true }
      }
      try { await this.save(recovered, true) }
      catch(error) {
        if(error instanceof JournalMismatch) return {doc,media,recovered:false,pendingRecovery:true}
        // Never strand a user at boot when the second durable copy does not fit.
        // Leave the journal and previous workspace untouched until a retry succeeds.
        return { ...recovered, recovered: true, recoveredPrefix, pendingRecovery: true }
      }
      this.backups.resume(grant, recovered, this.revision)
      return { ...recovered, recovered: true, recoveredPrefix }
    }
    if (journal.some(row=>row.length)) {
      try {
        if (!draft) throw new JournalMismatch()
        verifyRecordingOwner(draft,head)
        verifyReceipt(draft,assignment,through,0)
      } catch {
        // No blocks. Never auto-clear a malformed draft or orphaned receipt.
        let setAside:(()=>Promise<void>)|undefined
        try {
          verifyEmptyJournal(journal,journal,head,head,0)
          setAside=()=>this.setAsideEmpty(head,journal)
        } catch { /* Unknown record shapes remain read-only. */ }
        return {doc,media,recovered:false,pendingRecovery:true,damagedEmptyJournal:true,setAside}
      }
      try { await this.discardEmptyDraft(draft) }
      catch {return {doc,media,recovered:false,pendingRecovery:true}}
    }
    await this.versions().catch(()=>{}) // Only retire expired versions after a healthy open.
    let localOnly=false
    if (!draft && !chunks && grant?.follow && grant.mirror &&
        grant.project === doc.id && grant.latest === this.revision &&
        (!grant.direct || !cloudWait(grant.hold) && navigator.onLine!==false)) {
      const incoming = await successor(grant,opening).catch(async error=>{
        localOnly=!!grant.direct
        if (grant.direct && (error instanceof Retry || error instanceof Pause)) {
          grant.hold=cloudHold({blocked:error instanceof Pause,reconnect:error instanceof Reconnect,
            delay:error instanceof Retry ? error.delayMs : undefined})
          await this.storeGrant(grant).catch(()=>{})
        }
        return undefined
      })
      if (incoming?.id && incoming.snapshot?.doc.id === doc.id && !opening?.signal.aborted) {
        const connection: Grant = { ...grant, direct:'link' in incoming?incoming.link:grant.direct,
          mirror:{...grant.mirror,space:grant.mirror.space,base:incoming.id},latest:this.revision+1 }
        try {
          // Head, local recovery point and the folder pointer advance together.
          // A failed transaction leaves all three in the old generation.
          const opened=this.largeFiles?incoming.snapshot:await residentCopy(incoming.snapshot)
          await this.commit(opened,false,connection)
          this.backups.resume(connection,opened,this.revision)
          return {...opened,recovered:false,advanced:true}
        } catch { localOnly=!!grant.direct }
      }
    }
    this.backups.resume(grant, { doc, media }, this.revision)
    return { doc, media, recovered: false, ...(localOnly && {localOnly:true}) }
  }

  // Immutable local checkpoints share neither keys nor cleanup with active or recovery data.
  async versions(change?:VersionChange) {
    const now=Date.now()
    const prepared=change?.pin?prepareVersion({...change,pin:change.pin},now):undefined
    const tx=this.db.transaction('info','readwrite',{durability:'strict'})
    const info=tx.objectStore('info')
    const parked=info.get('open-projects')
    const read=info.get('versions')
    let rows:Version[]=[]
    let failure=''
    read.onsuccess=()=>{
      const stored=read.result===undefined?[]:read.result
      if(!healthyIndex(stored)){
        failure='The version list is damaged. All stored copies were retained. Export your current project before recovery.'
        return
      }
      try {openProjects(parked.result,stored)}
      catch {failure='Check the open project list before changing your library. All versions were kept.';return}
      const expired=new Set(expireVersions(stored,now))
      rows=stored.filter(v=>!expired.has(v))
      const parent=prepared?.row.parent
      if(parent&&!rows.some(v=>v.id===parent&&!v.trashed&&!v.template)){
        failure='This version is no longer available. Refresh the version list.'
        return
      }
      if(change?.id){
        const target=rows.find(v=>v.id===change.id)
        if(!target||now<target.saved){
          failure='This version is unavailable or the clock changed. Check the time and reopen the library.'
          return
        }
        rows=rows.map(v=>v===target?{...v,trashed:change.trash?now:undefined}:v)
      }
      if(change?.clearRecent) rows=rows.map(v=>v.template?v:{...v,hiddenRecent:true as const})
      if(prepared){
        rows.unshift(prepared.row)
        info.add(prepared.data,'version/'+prepared.row.id)
      }
      for(const v of expired) info.delete('version/'+v.id)
      if(expired.size||change) info.put(rows,'versions')
    }
    await done(tx)
    if(failure) throw Error(failure)
    return rows
  }

  // Unlike versions(), recovery discovery is strictly read-only. Damaged
  // workspaces must not trigger expiry of any possible recovery candidate.
  async openProjects() {
    const info=this.db.transaction('info').objectStore('info')
    const [tabs,versions]=await Promise.all([request(info.get('open-projects')),request(info.get('versions'))])
    return openProjects(tabs,versions)
  }

  // Closing an inactive tab moves its existing snapshot into the library.
  // No media is copied or discarded and no cloud grant changes hands.
  async closeProject(id:string) {
    const tx=this.db.transaction('info','readwrite',{durability:'strict'})
    const info=tx.objectStore('info')
    const tabs=info.get('open-projects'), versions=info.get('versions')
    const payload=info.getKey('version/'+id)
    let failure:unknown
    payload.onsuccess=()=>{
      try {
        const rows=openProjects(tabs.result,versions.result)
        const row=rows.find(v=>v.id===id)
        const history=versions.result===undefined?[]:versions.result
        if(!row || !payload.result || !healthyIndex(history) || history.some(v=>v.id===id))
          throw Error('Cannot close this project safely. Keep the local copy and check Project library.')
        info.put([row,...history],'versions')
        info.put(rows.filter(v=>v!==row),'open-projects')
      } catch(error){failure=error; tx.abort()}
    }
    await done(tx).catch(error=>{throw failure??error})
  }

  async recoveryVersions(): Promise<Version[]> {
    const info=this.db.transaction('info').objectStore('info')
    const [rows,tabs]=await Promise.all([request(info.get('versions')),request(info.get('open-projects'))])
    // The read-only rescue scanner rejects duplicate tokens and unreadable
    // payloads. One damaged index should not conceal the other healthy copy.
    return [...(Array.isArray(rows)?rows:[]),...(Array.isArray(tabs)?tabs:[])]
  }

  async version(id: string): Promise<Snapshot> {
    const snapshot = await request<Snapshot | undefined>(this.db.transaction('info').objectStore('info').get('version/' + id))
    if (!snapshot) throw Error('That version is unavailable.')
    checkStored(snapshot.doc, snapshot.media)
    return snapshot
  }

  async previous(): Promise<Snapshot> {
    const tx = this.db.transaction('info', 'readonly')
    const snapshot = await request<Snapshot | undefined>(tx.objectStore('info').get('previous'))
    if (!snapshot) throw Error('There is no earlier workspace to restore.')
    checkStored(snapshot.doc, snapshot.media)
    return snapshot
  }

  // A first launch has a generated ID but no head. Persist it once before
  // leaving for Android's recorder. Never resave an existing project here.
  async reserveWorkspace(snapshot:Snapshot) {
    if(this.revision===0) await this.save(snapshot)
  }

  save(snapshot: Snapshot, seal = false, replace?:WorkspaceChange) {
    if (!replace) return this.commit(snapshot,seal)
    if (seal) throw Error('Finish recording before switching projects.')
    return this.backups.replaceWorkspace(snapshot,this.revision+1,replace,
      grant=>this.commit(snapshot,false,grant,replace))
  }

  private async commit({ doc, media }: Snapshot, seal: boolean, incoming?:Grant, replace?:WorkspaceChange) {
    checkStored(doc, media)
    const tx = this.db.transaction(['info', 'audio', 'chunks'], 'readwrite', { durability: 'strict' })
    const settled = done(tx)
    const info = tx.objectStore('info'), audio = tx.objectStore('audio')
    // Read the draft key before the head in the same strict write transaction.
    // A capture can begin after an edit was requested, even if the UI is locked.
    // Only a recording seal may replace a workspace underneath that draft.
    const sealTake=seal?this.pendingSeal:undefined
    const draft=seal?info.get('draft'):info.getKey('draft')
    const keys=seal?tx.objectStore('chunks').getAllKeys(undefined,MAX_BLOCKS+1):undefined
    const assignment=seal?info.getAll(assignmentKey,1):info.getKey(assignmentKey)
    const through=seal?info.getAll(throughKey,1):info.getKey(throughKey)
    const count=seal?undefined:tx.objectStore('chunks').count()
    const tabs=replace?info.get('open-projects'):undefined
    const versions=replace?info.get('versions'):undefined
    const swap=replace?.swap
    const linked=swap?info.getKey('folder'):undefined
    const token=swap?.resume ? info.getKey('version/'+swap.resume) : undefined
    const read = info.get('head')
    let commitFailure:unknown
    let conflict = false, pending=false
    read.onsuccess = () => {
      if (seal) {
        try {
          if(!sealTake || !keys) throw new JournalMismatch()
          sealTake(draft.result,keys.result,read.result,{doc,media},
            receiptValue(assignment.result),receiptValue(through.result))
        } catch {
          commitFailure=new JournalMismatch()
          tx.abort()
          return
        }
      } else if (draft.result !== undefined || assignment.result !== undefined || through.result !== undefined || count?.result) {
        pending=true
        tx.abort()
        return
      }
      if ((read.result?.revision ?? 0) !== this.revision) {
        conflict = true
        tx.abort()
        return
      }
      if (tabs) {
        try {
          const rows=openProjects(tabs.result,versions?.result)
          if(swap){
            if(linked?.result!==undefined || incoming || (token && token.result===undefined))
              throw Error('Check local project and storage links before switching.')
            const next=swapProjects(rows,doc,read.result?.doc,this.committed,swap,Date.now())
            openProjects(next,versions?.result)
            info.add({doc:read.result.doc,media:this.committed},'version/'+swap.park)
            if(swap.resume) info.delete('version/'+swap.resume)
            info.put(next,'open-projects')
          } else if(rows.some(v=>v.project===doc.id)) {
            throw Error('This song is already open. Use Switch projects or close its tab into Project library first.')
          }
        } catch(error){commitFailure=error;tx.abort();return}
      }
      // Switching tabs already keeps the complete outgoing snapshot. Keep
      // the earlier recovery point intact instead of writing the audio twice.
      // Retain one complete recovery point across deletes and replacement, even
      // after a reload. A quota failure aborts the entire transaction.
      if (!swap && read.result && (hasProjectWork(read.result.doc) || this.committed.size) &&
          (replace || incoming || doc.id !== read.result.doc.id ||
          [...this.committed.keys()].some(id => this.committed.get(id) !== media.get(id)))) {
        info.put({ doc: read.result.doc, media: this.committed }, 'previous')
      }
      for (const [asset, sound] of media) if (this.committed.get(asset) !== sound) audio.put(sound, asset)
      for (const asset of this.committed.keys()) if (!media.has(asset)) audio.delete(asset)
      if (incoming) info.put(incoming,'folder')
      else if (replace) info.delete('folder')
      info.put({ doc, revision: this.revision + 1 }, 'head')
      if (seal) {
        info.delete('draft')
        info.delete(assignmentKey)
        info.delete(throughKey)
        tx.objectStore('chunks').clear()
      }
    }
    try { await settled } catch (error) {
      const reason=commitFailure??error
      if (swap && reason instanceof DOMException && reason.name==='QuotaExceededError')
        throw Error('Not enough space for both projects. Export a copy before trying again.')
      if (commitFailure) throw commitFailure
      if (pending) throw Error('A recording is pending. Recover the take before saving changes.')
      if (conflict) throw Error('A newer local revision exists. Reopen Studio to continue.')
      throw error
    }
    if(seal) {this.activeDraft=undefined;this.pendingSeal=undefined}
    ++this.revision
    this.committed = new Map(media)
    if (!replace) this.backups.schedule({ doc, media }, this.revision)
  }

  async begin(draft: Draft) {
    const {channels}=recordingLayout(draft)
    const tx = this.db.transaction(['info','chunks'], 'readwrite', { durability: 'strict' })
    const info=tx.objectStore('info')
    const head=info.get('head')
    const countRequest=tx.objectStore('chunks').count()
    let active:Draft|undefined
    countRequest.onsuccess=()=>{
      if(countRequest.result || (head.result?.revision??0)!==this.revision) {tx.abort();return}
      active={...draft,checked:1,revision:this.revision,project:head.result?.doc?.id}
      try {
        verifyRecordingOwner(active,head.result)
        info.add(active,'draft')
        info.add(recordingIdentity(active),assignmentKey)
        info.add([0,0],throughKey)
      } catch {tx.abort()}
    }
    await done(tx)
    this.activeDraft=active
    this.pendingSeal=undefined
    this.channels = channels
    this.speed=draft.speed
    this.nextBlock = 0
    this.recordedFrames=0
  }

  async append(index: number, samples: JournalBlock|ClockBlock) {
    const valid='timing' in samples ? !!this.speed && validClockBlock(samples,this.channels) :
      !this.speed && validBlock(samples,this.channels)
    const draft=this.activeDraft
    if (draft?.checked!==1 || index !== this.nextBlock || index>=MAX_BLOCKS || !valid)
      throw Error('Recording block out of order.')
    // Follow mode measures the same project-time span as TakeConformer.
    // Read it before yielding but expose it only after a confirmed commit.
    const frames='timing' in samples?samples.timing[samples.timing.length-1]:
      samples instanceof Float32Array?samples.length:samples.left.length
    const total=this.recordedFrames+frames
    const block=checkedBlock(draft.asset,index,samples)
    const tx = this.db.transaction(['chunks','info'], 'readwrite', { durability: 'strict' })
    const settled=done(tx)
    try {
      tx.objectStore('chunks').add(block, index)
      tx.objectStore('info').put([index+1,total],throughKey)
    } catch(error) {
      // add or put may throw synchronously, before IndexedDB schedules an abort.
      try {tx.abort()} catch { /* already aborted */ }
      await settled.catch(()=>{})
      throw error
    }
    await settled
    this.nextBlock++
    this.recordedFrames=total
    return frames
  }

  recoveryJournal() { return rescueReader(this.db) }

  async recorded() {
    const draft=this.activeDraft
    if(!draft) throw new JournalMismatch()
    const blocks=this.nextBlock
    const sound=await journalSource(this.db,this.channels,this.speed,blocks,draft)
    this.pendingSeal=recordingSeal(draft,blocks,sound.frames)
    return sound
  }

  // Deliberate local recovery only. Retain exact records separately and
  // release their active keys in the same transaction. Never touch audio.
  private async setAsideEmpty(owner:Head|undefined,expected:unknown[][]) {
    const tx=this.db.transaction(['info','chunks'],'readwrite',{durability:'strict'})
    const info=tx.objectStore('info'),head=info.get('head')
    const rows=journalKeys.map(key=>info.getAll(key,1))
    const count=tx.objectStore('chunks').count()
    count.onsuccess=()=>{
      try {
        const current=rows.map(row=>row.result)
        verifyEmptyJournal(expected,current,owner,head.result,count.result)
        const records=journalKeys.flatMap((key,i)=>current[i].length?[{key,value:current[i][0]}]:[])
        info.add({revision:owner?.revision,project:owner?.doc.id,records},'empty-recording/'+crypto.randomUUID())
        for (const {key} of records) info.delete(key)
      } catch {tx.abort()}
    }
    await done(tx)
  }

  async discardEmptyDraft(expected=this.activeDraft) {
    if(!expected) return
    const tx = this.db.transaction(['info', 'chunks'], 'readwrite')
    const info=tx.objectStore('info')
    const draft=info.get('draft'),assignment=info.getAll(assignmentKey,1),through=info.getAll(throughKey,1)
    const count = tx.objectStore('chunks').count()
    count.onsuccess = () => {
      try {
        recordingLayout(draft.result)
        verifyReceipt(draft.result,receiptValue(assignment.result),receiptValue(through.result),0)
        if(count.result || recordingIdentity(draft.result)!==recordingIdentity(expected)) throw new JournalMismatch()
        info.delete('draft')
        info.delete(assignmentKey)
        info.delete(throughKey)
      } catch {tx.abort()}
    }
    await done(tx)
    this.activeDraft=undefined
  }
}

export async function acquireWorkspace(): Promise<() => void> {
  if (!navigator.locks) throw Error('This browser cannot protect an open recording. Use a current secure browser.')
  return new Promise((resolve, reject) => {
    void navigator.locks.request('openstudio-editor', { ifAvailable: true }, lock => {
      if (!lock) throw Error('Studio is already editing on this device. Close the other tab and reload.')
      return new Promise<void>(release => resolve(release))
    }).catch(reject)
  })
}
