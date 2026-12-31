import type { Snapshot } from '../library'
import { importCode } from './private'
import { uid } from '../session'
import { createMirror, type Mirror, type MirrorIndex } from './mirror'
import { queueProject, readDefault, type Enrollment } from './direct/defaults'
import { account } from './direct/auth'
import { Retry } from './direct/transport'
import { cloudWorker } from './direct/client'
import { cloudHold, cloudWait, pauseMessage, type CloudHold } from './direct/retry'
import { syncDisclosure } from './syncDisclosure'
import { bookmark, type Link, type RecoveryKind } from './direct/files'
import { services } from './companion'
import { android } from '../android'
import { requestSchedule, type ScheduleState } from '../androidSync'
import { deliveryStatus, type Delivery, type Provider } from './companion'
import { folderRequest, hasAndroidFolder, releaseFolder } from './androidFolder'

export interface WorkspaceChange { connection?:Grant; enroll?:boolean; swap?:import('../openProjects').ProjectSwap }
export interface Copy { name: string; hash: string; bytes: number; saved: number }
export interface Grant {
  directory: FileSystemDirectoryHandle | string | null // null only for direct API access
  direct?: Link
  recoveryKind?: RecoveryKind
  enroll?: Enrollment
  project: string
  mirror?: Mirror
  provider?: Provider
  follow?: boolean
  key: CryptoKey
  copies: Copy[]
  latest?: number
  uploaded?: {base:string;revision:number;at:number}
  hold?: CloudHold
  pending?: Copy & { revision: number }
  audit: string[]
}

type Pick = (opts: { mode: 'readwrite' }) => Promise<FileSystemDirectoryHandle>
export const folderPicker = () => android ? undefined : (window as Window & { showDirectoryPicker?: Pick }).showDirectoryPicker

// The single-writer folder mode uses self-contained copies. Mirrored folders
// use a separate, append-only workflow and never invoke this cleanup.
// Expire only this grant's own older backups. Keep 20 recent, hourly for one day, daily for 30 days.
export function expired(copies: Copy[], now: number) {
  const day = 86400000, seen = new Set<string>()
  let total = 0
  return copies.filter((copy, i) => {
    const age = now - copy.saved
    if (age < 0) return false
    const bucket = age < day ? 'h' + Math.floor(copy.saved * 24 / day) : 'd' + Math.floor(copy.saved / day)
    const keep = i < 2 || (total + copy.bytes <= 176 * 1024 * 1024 && (i < 20 || (age < 30 * day && !seen.has(bucket))))
    if (keep) total += copy.bytes
    seen.add(bucket)
    return !keep
  })
}

export class Backups {
  // The disk timestamp is meaningful across restarts. In this owner, a wall
  // clock jump must not shorten an accepted provider delay. Checkpoints keep
  // the immutable hold reference until it is replaced or cleared.
  private readonly deadlines=new WeakMap<CloudHold,number>()
  private retryWait(hold?:CloudHold){
    if(hold?.kind!=='wait')return cloudWait(hold)
    const now=performance.now()
    const deadline=this.deadlines.get(hold)
    // Once admitted, expiry also belongs to this monotonic clock. Re-reading
    // the wall date at zero would renew the pause after a clock rollback.
    if(deadline!==undefined)return Math.max(0,Math.ceil(deadline-now))
    const wait=cloudWait(hold)
    if(Number.isFinite(wait))this.deadlines.set(hold,now+wait)
    return wait
  }
  private timer?: number
  private job?: Worker
  private watchdog?: number
  private observer?: Worker
  private delivery?: Delivery
  private change = 0
  private current?: { snapshot: Snapshot; revision: number }
  private grant?: Grant
  private status = ''
  private listeners = new Set<() => void>()
  private paused = false
  private checked = false
  private flushBy?: number
  private lastProject?: string
  private lastRevision?: number
  private index?: MirrorIndex
  constructor(private persist: (value?: Grant) => Promise<void>) {}
  getStatus = () => this.status
  getChange = () => this.change
  private savingGrant?: Promise<void>
  // A visibility change, an Android handoff or audio transport can retire
  // a worker while its last durable checkpoint is still pending. Refuse to
  // retry from stale pins, reservation IDs or the previous parent revision.
  private checkpoint(patch:Partial<Grant>, keepHoldOnError=false) {
    let failed=false
    const write=(this.savingGrant ?? Promise.resolve()).then(async()=>{
      const previous=this.grant
      if (!previous) throw Error('The connection changed.')
      const updated={...previous,...patch}
      try { await this.persist(updated) }
      catch (error) {
        failed=true
        if (this.grant===previous) {
          if (keepHoldOnError) this.grant=updated
          else if (previous.direct || previous.enroll) this.grant={...previous,hold:cloudHold({delay:60000})}
        }
        throw error
      }
      if (this.grant===previous) {
        this.grant=updated
        // A durable upload can advance the local base before the worker
        // finishes its scan. Previous heads no longer describe this version.
        if (updated.mirror?.base!==previous.mirror?.base) this.index=undefined
      }
    })
    const settled=write.catch(()=>{}).then(()=>{
      if (this.savingGrant!==settled) return
      this.savingGrant=undefined
      if (!this.job && !this.changingGrant && !this.paused) this.start(failed ? 60000 : 0)
    })
    this.savingGrant=settled
    return write
  }
  private changingGrant = false
  private needsAccess = false
  private lastVerified?:number
  private scheduled?:ScheduleState
  private retireSchedule?:()=>void
  private scheduleCloud(enable:boolean) {
    if (!android || window.OpenStudioCloudJob) return
    this.retireSchedule?.()
    this.retireSchedule=undefined
    this.scheduled=undefined
    // Scheduling must never turn a committed local save into an error.
    try {
      if (!enable) window.OpenStudioCloudSchedule?.postMessage('disable')
      else this.retireSchedule=requestSchedule(window.OpenStudioCloudSchedule,state=>{
        this.scheduled=state
        this.report(this.status)
      })
    } catch { if (enable) this.scheduled='deferred' }
  }
  queued() { return this.grant?.enroll }
  pendingSetup() {
    const step=this.grant?.enroll
    if (!step) return
    return {step,owner:step.owner ?? step.reserved?.owner ?? step.destination?.owner,
      reconnect:this.needsAccess,project:this.grant!.project}
  }
  hasConnection() { return !!this.grant }

  // The library writes the replacement head, recovery snapshot and new grant
  // in one transaction. Keep the current worker state until that write succeeds.
  async replaceWorkspace(snapshot:Snapshot, revision:number, options:WorkspaceChange,
      save:(connection?:Grant)=>Promise<void>) {
    if (this.changingGrant) throw Error('Wait for the connection change to finish.')
    this.changingGrant=true
    this.stop()
    try {
      await this.savingGrant
      const old=this.grant
      if (options.swap && (old || options.connection || options.enroll))
        throw Error('Finish sync and disconnect this project before switching local projects.')
      if (old && (old.pending || old.mirror?.pending ||
          (old.latest!==this.lastRevision && (old.direct || this.current?.snapshot.doc.tracks.length)))) {
        throw Error('Local edits are waiting for backup. Finish syncing or explicitly disconnect in Project library before switching.')
      }
      let next=options.connection
      if (next) {
        if (options.enroll || next.project!==snapshot.doc.id || !next.mirror?.base || next.mirror.pending ||
            (!next.direct && !next.directory)) throw Error('The chosen version does not match this project.')
        next={...next,latest:revision}
      } else if (options.enroll) {
        if (snapshot.doc.tracks.length) throw Error('Only an empty new project can inherit automatic sync.')
        const choice=await readDefault()
        if (choice) next=queueProject(snapshot.doc.id,choice)
      }
      if (old?.direct && old.mirror) {
        const {auth,destination,pins}=old.direct
        await bookmark(auth,destination,{pins,key:old.key,space:old.mirror.space,follow:!!old.follow,recoveryKind:old.recoveryKind})
      }
      await save(next)
      this.clearConnection()
      this.resume(next,snapshot,revision)
      // A picker permission belongs to the old project. Release only once
      // the new head is durable. A failed release cannot roll back this save.
      if (typeof old?.directory==='string') void releaseFolder(old.directory).catch(()=>{})
    } finally {
      this.changingGrant=false
      this.start(500,true)
    }
  }
  // Checked again after the user review and local checkpoint. A new remote
  // commit during offline work still creates a reviewable branch.
  desktopDestination(project:string) {
    const grant = this.grant
    if (!grant && !this.changingGrant && !this.status) return undefined
    const index = this.index, base = grant?.mirror?.base
    if (!grant?.direct || !grant.mirror || !base || grant.project !== project || project !== this.lastProject ||
        grant.latest !== this.lastRevision || grant.mirror.pending || this.needsAccess || !this.lastVerified ||
        this.changingGrant || this.savingGrant || this.job || this.retryWait(grant.hold) ||
        !index || index.incomplete || index.project !== project || index.space !== grant.mirror.space)
      throw Error('Check the project connection and finish syncing before bringing back the desktop mix.')
    const heads = index.rows.filter(row => row.head)
    if (heads.length !== 1 || heads[0].id !== base)
      throw Error('Review newer or independent versions in cloud storage before bringing back the desktop mix.')
    return JSON.stringify([grant.direct.auth.id,grant.direct.destination.id,index.space,base])
  }
  disclosure(project:string) {
    const grant=this.grant
    if (!grant || grant.project!==project || project!==this.lastProject) return
    const direct=this.directInfo()
    return syncDisclosure(grant,this.lastRevision,this.index,direct?.uploaded,direct?.verified,this.needsAccess,Date.now(),this.retryWait(grant.hold))
  }
  private async manualFailure(grant:Grant,error:unknown) {
    if (!(error instanceof Retry) || this.grant!==grant || this.retryWait(grant.hold)) return
    const hold=cloudHold({delay:error.delayMs})
    this.retryWait(hold)
    await this.checkpoint({hold},true).catch(()=>{})
    if(this.grant?.hold===hold)this.report(pauseMessage(hold,this.retryWait(hold)))
  }
  // A manual comparison can start after the panel rendered or after a
  // confirmation dialog closed. Use the grant's live, monotonic deadline.
  async readDirect<T>(link:Link, read:()=>Promise<T>):Promise<T> {
    const grant=this.grant
    if (!grant || grant.direct!==link || this.job || this.changingGrant || this.savingGrant)
      throw Error('The connection changed. Refresh the project history.')
    if (this.directInfo()?.retryMs) throw Error('Storage requested a pause. Try again later.')
    this.changingGrant=true
    this.cancelCheck()
    try {
      const result=await read()
      if (this.grant!==grant || this.directInfo()?.retryMs)
        throw Error('The project changed. Refresh the project history.')
      return result
    } catch (error) {
      await this.manualFailure(grant,error)
      throw error
    } finally {
      this.changingGrant=false
      this.start(0)
    }
  }
  directInfo() {
    const grant=this.grant
    if (!grant?.direct || !grant.mirror) return
    const wait=this.retryWait(grant.hold)
    const pending=this.lastRevision!==grant.latest || !!grant.mirror.pending
    const receipt=grant.uploaded
    const uploaded=receipt && !pending && !grant.hold && receipt.base===grant.mirror.base &&
      receipt.revision===grant.latest && Number.isSafeInteger(receipt.at) && receipt.at>0 &&
      receipt.at<=Date.now() ? receipt.at : undefined
    return {link:grant.direct, key:grant.key, recoveryKind:grant.recoveryKind, mirror:grant.mirror, index:this.index,
      follow:grant.follow, reconnect:this.needsAccess, verified:this.lastVerified,
      pending, uploaded, retryMs:Number.isFinite(wait)?wait:0, scheduled:this.scheduled}
  }
  // Retain edits only while the unlinked workspace is committing its grant.
  private firstUpload?:{snapshot:Snapshot;revision:number}
  async beginDirect(snapshot:Snapshot, auth:Link['auth'], key:CryptoKey, follow:boolean, cleanup:boolean) {
    if (this.grant || this.changingGrant || this.savingGrant || !snapshot.doc.tracks.length ||
        this.lastProject!==snapshot.doc.id || this.lastRevision===undefined)
      throw Error('The workspace changed. Reopen cloud storage and retry.')
    this.changingGrant=true
    this.firstUpload={snapshot,revision:this.lastRevision}
    try {
      const login=await account(auth.provider)
      if (!login?.owner || login.ticket || login.auth.id!==auth.id)
        throw Error('Reconnect the original account before starting sync.')
      const grant:Grant={project:snapshot.doc.id,provider:auth.provider,follow,directory:null,
        key,recoveryKind:'project',audit:[],copies:[],
        enroll:{auth,owner:login.owner,cleanup:auth.provider==='google' && cleanup}}
      await this.persist(grant)
      const target=this.firstUpload
      this.resume(grant,target.snapshot,target.revision)
    } finally { this.firstUpload=undefined; this.changingGrant=false; this.start(0,true) }
  }
  async renewSetup(expected:Enrollment, auth:Link['auth'], generation?:string) {
    if (this.changingGrant || this.grant?.enroll!==expected) throw Error('Cloud setup has changed.')
    this.changingGrant=true
    this.stop()
    try {
      await this.savingGrant
      const verified=await account(auth.provider)
      const setup=this.pendingSetup()
      const grant=this.grant
      if (!grant || !setup || setup.step!==expected || setup.project!==this.lastProject ||
          auth.provider!==expected.auth.provider || !generation || !verified?.owner || verified.ticket ||
          verified.generation!==generation || verified.auth.id!==auth.id ||
          (setup.owner ? verified.owner!==setup.owner : expected.auth.id!==auth.id))
        throw Error('Reconnect the original account to finish this upload.')
      const updated={...grant,enroll:{...expected,auth,owner:verified.owner}}
      if (updated.hold?.kind==='access') delete updated.hold
      await this.persist(updated)
      this.grant=updated
      this.needsAccess=false
    } finally { this.changingGrant=false; this.start(0,true) }
  }
  async updateDirect(options:{follow?:boolean; auth?:Link['auth'];expected?:{project:string;link:Link};generation?:string}) {
    if (!this.grant?.direct || this.changingGrant) throw Error('Wait for the connection change to finish.')
    this.changingGrant=true
    this.stop()
    try {
      await this.savingGrant
      const {expected,auth}=options
      if(auth&&expected){
        const verified=await account(auth.provider)
        if(!verified || verified.ticket || verified.auth.id!==auth.id || !options.generation ||
           verified.generation!==options.generation || verified.owner!==expected.link.destination.owner)
          throw Error('The sign-in changed. Reopen cloud storage and retry.')
      }
      const grant=this.grant
      if(expected && (grant?.project!==expected.project || grant.direct?.destination.id!==expected.link.destination.id ||
          grant.direct.destination.owner!==expected.link.destination.owner || grant.direct.auth.id!==expected.link.auth.id))
        throw Error('The linked project changed. Reopen cloud storage and retry.')
      if (!grant?.direct || options.auth && options.auth.provider!==grant.direct.auth.provider)
        throw Error('Reopen the original provider to reconnect.')
      const updated={...grant,follow:options.follow ?? grant.follow,direct:{...grant.direct,auth:options.auth ?? grant.direct.auth}}
      if (options.auth && (expected || options.auth.id!==grant.direct.auth.id) && grant.hold?.kind==='access') delete updated.hold
      await this.persist(updated)
      this.grant=updated
      if (options.auth) this.needsAccess=updated.hold?.kind==='access'
    } finally { this.changingGrant=false; this.start(0,true) }
  }
  mirrorInfo() {
    const grant = this.grant
    if (!grant?.mirror || !grant.directory || typeof grant.directory === 'string') return
    return { where:{ directory:grant.directory, key:grant.key }, base:grant.mirror.base, index:this.index,
      provider:grant.provider, delivery:this.delivery, follow:grant.follow,
      pending:this.lastRevision !== grant.latest || !!grant.mirror.pending }
  }
  // The system picker can outlive its sheet. Own the workspace until access
  // is saved, and never bind a reply to a different song or older revision.
  private async pickFolder(snapshot:Snapshot,revision:number|undefined,select:()=>Promise<Grant>) {
    if (this.grant || this.changingGrant || this.savingGrant || revision===undefined ||
        revision!==this.lastRevision || snapshot.doc.id!==this.lastProject)
      throw Error('Check the active project and disconnect any previous folder first.')
    this.changingGrant=true
    try {
      const grant=await select()
      if (this.lastProject!==snapshot.doc.id || this.lastRevision!==revision)
        throw Error('The project changed during folder selection. Choose the folder again.')
      this.firstUpload={snapshot,revision}
      await this.persist(grant)
      this.resume(grant,this.firstUpload.snapshot,this.firstUpload.revision)
    } finally { this.firstUpload=undefined; this.changingGrant=false; this.start(500,true) }
  }
  async setupMirror(code: string, snapshot: Snapshot, provider?: Provider, follow = false) {
    const pick = folderPicker()
    if (!pick) throw Error('Folder access unavailable.')
    await this.pickFolder(snapshot,this.lastRevision,async()=>{
      const root=await pick.call(window,{mode:'readwrite'})
      const key=await importCode(code)
      const directory=await root.getDirectoryHandle('OpenStudio Sync '+uid(),{create:true})
      const mirror=await createMirror({directory,key},snapshot.doc.id)
      return {directory,key,project:snapshot.doc.id,copies:[],audit:[],mirror,provider,follow:!!provider && follow}
    })
  }
  async resolveBranches(space:string, base:string, publish:()=>Promise<{index:MirrorIndex; id:string; link?:Link}>) {
    const grant = this.grant
    const current = () => this.grant === grant && grant?.mirror?.base === base &&
      grant.mirror.space === space && !grant.mirror.pending && this.lastRevision === grant.latest && !this.job &&
      !this.savingGrant && !this.retryWait(grant.hold)
    if (!grant || this.changingGrant || !current()) throw Error('Wait for the working version to finish saving and refresh.')
    this.changingGrant=true
    this.cancelCheck()
    try {
      const {index,id,link} = await publish()
      if (!current() || index.space !== space || !index.rows.some(r=>r.id===id))
        throw Error('The folder changed. Refresh and select the new working version.')
      const updated = { ...grant, direct:link ?? grant.direct, mirror:{space,base:id} }
      await this.persist(updated)
      if (this.grant === grant) {
        this.index = index
        this.delivery = undefined
        this.grant = updated
      }
    } catch(error) {
      await this.manualFailure(grant,error)
      throw error
    } finally {
      this.changingGrant=false
      if (this.grant?.mirror?.space === space) this.refreshMirror()
    }
  }
  private mirrorStatus() {
    const available = this.index
    if (!available) return 'Folder pending'
    const heads = available.rows.filter(row => row.head)
    if (!heads.length) return 'Folder has no complete versions'
    if (heads.length > 1) return 'Two or more versions kept'
    if (heads[0].id !== this.grant?.mirror?.base)
      return this.grant?.direct?'Cloud update available':'Newer version in folder'
    if (available.incomplete) return 'Folder has incomplete versions'
    if (this.grant?.direct) return services[this.grant.direct.auth.provider]+' · synced'
    const info = this.mirrorInfo()
    return info && deliveryStatus(info) || 'Saved to folder · verified'
  }
  androidDetails() {
    if (typeof this.grant?.directory !== 'string') return ''
    const { copies, latest } = this.grant
    const bytes = copies.reduce((sum, item) => sum + item.bytes, 0)
    const verified = copies[0] ? 'Folder revision ' + latest + ' · ' + new Date(copies[0].saved).toLocaleString()
      : 'First copy pending'
    return verified + ' · ' + copies.length + '/128 copies · ' + (bytes / 1048576).toFixed(1) + '/256 MiB'
  }
  private visibility = () => {
    if (document.hidden) this.stop()
    else {
      if (this.scheduled==='deferred') this.scheduleCloud(true)
      this.start(500,false,true)
    }
  }
  private online = () => { if (!document.hidden) this.start(500,false,true) }
  subscribe = (fn: () => void) => { this.listeners.add(fn); return () => { this.listeners.delete(fn) } }
  private report(message: string) {
    this.change++
    this.status = message
    this.listeners.forEach(fn => fn())
  }
  resume(grant: Grant | undefined, snapshot: Snapshot, revision: number) {
    this.lastRevision = revision
    this.lastProject = snapshot.doc.id
    if (grant?.project !== snapshot.doc.id) return
    this.grant = grant
    this.retryWait(grant.hold)
    this.flushBy = undefined
    this.needsAccess=grant.hold?.kind==='access'
    this.lastVerified=undefined
    if (grant.direct || grant.enroll) this.scheduleCloud(true)
    if (grant.mirror || grant.enroll) window.addEventListener('online',this.online)
    if (grant.mirror || grant.enroll || typeof grant.directory === 'string') document.addEventListener('visibilitychange', this.visibility)
    this.current = { snapshot, revision }
    this.start(500, true)
  }
  async connect(code: string, snapshot: Snapshot, revision: number) {
    let picked:string|undefined
    try {
      await this.pickFolder(snapshot,revision,async()=>{
        let directory:string|FileSystemDirectoryHandle
        if (hasAndroidFolder()) {
          directory=picked=uid()
          const status=await folderRequest(directory,'pick')
          if (status==='cancel') throw Error('Folder selection cancelled.')
          if (status!=='ok') throw Error('Choose a writable local folder with persistent access.')
        } else {
          const pick=folderPicker()
          if (!pick) throw Error('Folder access unavailable.')
          const root=await pick.call(window,{mode:'readwrite'})
          directory=await root.getDirectoryHandle('OpenStudio-'+uid(),{create:true})
        }
        return {directory,project:snapshot.doc.id,key:await importCode(code),copies:[],audit:[]}
      })
    } catch(error) {
      if (picked) await releaseFolder(picked).catch(()=>{})
      throw error
    }
  }
  async disconnect() {
    if (this.changingGrant) throw Error('Wait for the connection change to finish.')
    this.changingGrant=true
    try {
      this.stop()
      await this.savingGrant
      const previous=this.grant
      if (previous?.direct) await bookmark(previous.direct.auth,previous.direct.destination,null)
      await this.persist()
      this.clearConnection()
      if (typeof previous?.directory==='string') await releaseFolder(previous.directory)
    } finally { this.changingGrant=false; if (this.grant) this.start() }
  }
  private clearConnection() {
    if (this.grant?.mirror || this.grant?.enroll) window.removeEventListener('online',this.online)
    if (this.grant?.mirror || this.grant?.enroll || typeof this.grant?.directory === 'string') document.removeEventListener('visibilitychange', this.visibility)
    this.index = undefined
    this.lastVerified=undefined
    this.needsAccess=false
    this.checked=false
    this.flushBy=undefined
    this.delivery = undefined
    if (this.grant?.direct || this.grant?.enroll) this.scheduleCloud(false)
    this.grant = undefined
    this.current = undefined
    this.report('')
  }
  private cancelCheck() {
    window.clearTimeout(this.timer)
    this.timer = undefined
    this.observer?.terminate()
    this.observer = undefined
  }
  private stop() {
    window.clearTimeout(this.watchdog)
    this.watchdog=undefined
    this.cancelCheck()
    if (this.job && typeof this.grant?.directory === 'string')
      void folderRequest(this.grant.directory, 'abort').catch(() => {})
    this.job?.terminate()
    this.job = undefined
  }
  pause(state: boolean) {
    this.paused = state
    if (!state) this.start()
    else if (this.grant?.mirror || this.grant?.enroll || typeof this.grant?.directory === 'string') this.stop()
    else window.clearTimeout(this.timer)
  }
  schedule(snapshot: Snapshot, revision: number) {
    this.lastRevision = revision
    this.lastProject = snapshot.doc.id
    if (this.firstUpload?.snapshot.doc.id===snapshot.doc.id) this.firstUpload={snapshot,revision}
    if (!this.grant) return
    if (this.grant.project !== snapshot.doc.id) { this.stop(); this.current=undefined; return }
    this.current = { snapshot, revision }
    this.start()
  }
  // Only a delegated native job may request a single pass while hidden.
  // Save the most recent committed edit without bypassing transport pauses,
  // the worker handshake, account revocation or a provider's retry window.
  requestSync():'retry'|'inactive'|'done' {
    if (this.changingGrant || this.savingGrant) return 'retry'
    const {grant,current}=this
    if ((!grant?.direct && !grant?.enroll) || !current || grant.project!==this.lastProject) return 'inactive'
    if (this.retryWait(grant.hold)===Infinity || grant.enroll && !current.snapshot.doc.tracks.length) return 'done'
    if (this.job || this.paused || this.retryWait(grant.hold) || navigator.onLine===false) return 'retry'
    if (grant.latest===current.revision && !grant.mirror?.pending) return 'done'
    this.start(0,false,false,true)
    return 'retry'
  }
  retry = () => {
    const grant = this.grant
    if (this.scheduled==='deferred') this.scheduleCloud(true)
    if (grant?.hold && this.retryWait(grant.hold)===Infinity && !this.changingGrant && !this.savingGrant) {
      // Explicit user action may retry an account/storage failure. A valid
      // throttle deadline always takes precedence, even for Sync now.
      this.checked=false
      void this.checkpoint({hold:undefined}).catch(()=>this.report('Cannot update sync settings. Check device storage.'))
      return
    }
    const handle = grant?.directory as FileSystemDirectoryHandle & {
      requestPermission?(options:{mode:'readwrite'}): Promise<PermissionState>
    } | undefined
    if (grant?.mirror && handle?.requestPermission) {
      void handle.requestPermission({mode:'readwrite'}).then(result => {
        if (this.grant !== grant) return
        if (result === 'granted') this.start(0,true)
        else this.report('Folder needs access · use Retry')
      }).catch(() => { if (this.grant === grant) this.report('Folder needs access · use Retry') })
    } else this.start(0,true)
  }
  refreshMirror = () => { if (this.grant?.mirror) this.start(0,false,true) }

  // Observe immutable version names in a separate worker. A local change
  // cancels the scan, never the save. A delayed reply cannot reconnect a
  // previously disconnected folder or replace the open workspace.
  private observe(grant: Grant, delay: number, force: boolean) {
    if (this.paused || document.hidden || !grant.mirror || !grant.directory || typeof grant.directory === 'string') return
    const { directory,key,mirror } = grant
    this.timer = window.setTimeout(() => {
      this.timer = undefined
      if (this.grant !== grant || this.job || this.paused || document.hidden) return
      let worker: Worker
      const failed = (message?: string, blocked = false) => {
        if (this.grant !== grant || this.observer !== worker) return
        this.cancelCheck()
        this.delivery = undefined
        this.report(message || 'Unable to check shared folder')
        if (!blocked) this.observe(grant,60000,true)
      }
      try {
        worker = this.observer = new Worker(new URL('./mirror.worker.ts',import.meta.url), { type:'module' })
        worker.onerror = worker.onmessageerror = () => failed()
        worker.onmessage = event => {
          if (this.grant !== grant || this.observer !== worker) return
          if (event.data.error) { failed(event.data.error,event.data.blocked); return }
          this.cancelCheck()
          if (event.data.index) this.index = event.data.index
          this.delivery = event.data.delivery
          this.start()
        }
        const ids = force || this.index?.incomplete ? undefined : this.index?.rows.map(r => r.id)
        worker.postMessage({ mode:'check', where:{directory,key}, space:mirror.space, ids })
      } catch { failed() }
    },delay)
  }

  private start(delay = 2500, verify = false, refresh = false, delegated = false) {
    this.cancelCheck()
    const target = this.current, grant = this.grant
    if (!grant || !target || this.job || this.changingGrant || this.savingGrant || grant.project!==this.lastProject) return
    const cloud = !!(grant.direct || grant.enroll)
    const wait = cloud ? this.retryWait(grant.hold) : 0
    if (wait && grant.hold) {
      this.report(pauseMessage(grant.hold,wait))
      if (Number.isFinite(wait) && !this.paused && !document.hidden)
        this.timer=window.setTimeout(()=>this.start(0,true),wait)
      return
    }
    if (verify) this.checked = false
    if (!(grant.direct && refresh) && target.revision === grant.latest && this.checked && !grant.pending && !grant.mirror?.pending) {
      this.report(grant.mirror ? this.mirrorStatus() : typeof grant.directory === 'string' ? 'Saved to folder · verified' : 'Folder verified')
      if (grant.direct) {
        if (!this.paused && !document.hidden)
          this.timer=window.setTimeout(()=>this.start(0,false,true),90000)
      } else if (grant.mirror) this.observe(grant,refresh ? delay : 30000,refresh)
      return
    }
    if (grant.enroll && !target.snapshot.doc.tracks.length) {
      this.report(services[grant.enroll.auth.provider] + ' · waiting for audio')
      return
    }
    this.report(cloud ? (delay>3000 ? 'Saved here · sync queued' :
      target.revision===grant.latest ? 'Checking cloud…' : 'Saved here · sync pending') :
      delay > 3000 ? 'Folder paused · retry queued' : 'Folder pending')
    if (!target.snapshot.doc.tracks.length && !grant.direct) { this.report('Folder waiting for audio'); return }
    if (this.paused || ((grant.mirror || grant.enroll || typeof grant.directory === 'string') && document.hidden && !delegated)) return
    if (cloud && navigator.onLine===false) { this.report('Offline · saved here'); return }
    // A stream of committed edits can reset the ordinary 2.5 second debounce
    // forever. Cap that debounce for eligible direct saves only. The earlier
    // transport pause, visibility and provider checks still take precedence.
    if (cloud && target.revision!==grant.latest && delay<=2500) {
      const now=Date.now()
      if (this.flushBy===undefined || this.flushBy-now>30000) this.flushBy=now+30000
      delay=Math.min(delay,Math.max(0,this.flushBy-now))
    }
    this.timer = window.setTimeout(() => {
      this.timer = undefined
      if (this.grant!==grant || this.current!==target || this.paused || this.changingGrant || this.savingGrant ||
          this.job || (cloud && document.hidden && !delegated)) return
      // A connection can disappear during the delay. Keep the local edit
      // queued for the online event without starting a worker or a retry hold.
      if (cloud && navigator.onLine===false) { this.report('Offline · saved here'); return }
      this.flushBy=undefined
      let job: Worker
      const failed = (message?: string, retry=60000) => {
        if (this.job !== job) return
        this.stop()
        if (cloud) {
          // A worker may fail before returning a provider response. Edits,
          // visibility changes and a restart must all respect the same wait.
          this.report(message ?? 'Saved here · sync queued')
          void this.checkpoint({hold:cloudHold({delay:retry})},true).catch(()=>{})
          return
        }
        this.start(Math.max(3000,Math.min(86400000,retry)))
        if (message) this.report(message)
      }
      try {
        this.checked = false
        this.report(cloud?'Syncing…':'Checking folder…')
        job = this.job = cloud ? cloudWorker() : grant.mirror
          ? new Worker(new URL('./mirror.worker.ts', import.meta.url), { type: 'module' })
          : typeof grant.directory === 'string'
          ? new Worker(new URL('./androidFolder.worker.ts', import.meta.url), { type: 'module' })
          : new Worker(new URL('./folder.worker.ts', import.meta.url), { type: 'module' })
        // The provider deadlines do not cover a stuck worker, SDK or cache.
        // Observe activity, not total job time. Edits must not extend this
        // deadline. A new worker must resume from the last durable pins.
        const watch=()=>{
          window.clearTimeout(this.watchdog)
          this.watchdog=window.setTimeout(()=>
            failed('Cloud check stalled · local copy kept. Retrying automatically.'),600000)
        }
        let checkedParts=0,totalParts=0
        if (cloud) watch()
        job.onerror = job.onmessageerror = () => failed()
        job.onmessage = async event => {
          if (this.job !== job) return
          if (cloud) {
            // A progress update is neither a journal acknowledgement nor a
            // heartbeat. A stalled worker must still time out independently.
            if(event.data.verifiedParts!==undefined) {
              const {checked,total}=event.data.verifiedParts??{}
              if(Number.isSafeInteger(checked) && Number.isSafeInteger(total) &&
                  checked>checkedParts && checked<=total && (!totalParts || total===totalParts)) {
                checkedParts=checked
                totalParts=total
                this.report(checked===total?'Syncing · final checks':'Syncing '+checked+'/'+total+' · verified parts')
              }
              return
            }
            watch()
            if (event.data.activity===true) return
          }
          if (typeof grant.directory === 'string' && typeof event.data.native === 'string') {
            try {
              const result = await folderRequest(grant.directory, event.data.native)
              if (this.job === job) job.postMessage(result)
            } catch { failed() }
            return
          }
          if (cloud && event.data.error) {
            this.stop()
            this.needsAccess=!!event.data.reconnect
            const hold=cloudHold(event.data)
            this.retryWait(hold)
            this.report(event.data.error)
            await this.checkpoint({hold},true).catch(()=>{})
            // Keep the specific provider message in the open editor only.
            if (this.grant?.hold===hold && !this.changingGrant) this.report(event.data.error)
            return
          }
          if (event.data.blocked) { this.stop(); this.needsAccess=!!event.data.reconnect; this.report(event.data.error); return }
          if (event.data.error) { failed(event.data.error,event.data.delay); return }
          if (event.data.done) {
            if (event.data.index) this.index = event.data.index
            this.delivery = event.data.delivery
            this.checked = true
            this.needsAccess=false
            if (cloud) this.lastVerified=Date.now()
            this.stop()
            this.start()
            return
          }
          try {
            await this.checkpoint(event.data.persist)
            if (this.job !== job) return
            job.postMessage('committed')
          } catch { failed() }
        }
        const clean=grant.direct && target.revision===grant.latest && !grant.mirror?.pending
        job.postMessage({ mode:'save', grant, revision:target.revision, scheduled:delegated, snapshot:clean?undefined:target.snapshot })
      } catch { failed() }
    }, delay)
  }
}
