import type {ProviderDirectory} from '../mirror'
import {mirrorLimits,recoveryLimits} from '../limits'
import { local, type Authorization } from './auth'
import { CleanupDeferred, emptyHistory, readHistory, sameDriveBytes, type ManagedDirectory } from './retention'
import { cachedMetadata, sweepCachedVersions } from './manifestCache'
import { Pause, Retry, type Destination, type Entry, type Remote } from './transport'

export type Link = {
  auth: Authorization; destination:Destination
  pins:Map<string,Entry & {hash?:string}>
}
// A receipt can retire our offline base during refresh. Keep the exact
// original pin in every checkpoint until a verified child becomes current,
// even if the process stops just after reserving the child's upload names.
// The live inventory remains untouched and will verify the receipt again.
export function checkpointLink(link:Link, initial:string|null) {
  if (!initial) return () => link
  const name=initial+'.osrevision'
  const pin=link.pins.get(name)
  return (base:string|null):Link=>{
    if (!pin || base!==initial || link.pins.has(name)) return link
    return {...link,pins:new Map(link.pins).set(name,pin)}
  }
}

// Keep an approved project's key on this device only while that account
// is connected. Switching projects should not require entering the code again.
export type RecoveryKind = 'library' | 'project'
type Bookmark = { recoveryKind?:RecoveryKind; key:CryptoKey; space:string; pins:Link['pins']; follow:boolean }
function prefix(auth:Authorization,destination:Destination) {
  return auth.id+'/'+JSON.stringify([destination.owner,destination.id])
}
export function bookmark(auth:Authorization,destination:Destination,value?:Bookmark|null) {
  return local<Bookmark>('cache',prefix(auth,destination)+'/bookmark',value)
}
const file = /^[a-f0-9]{8}-(?:[a-f0-9]{4}-){3}[a-f0-9]{12}\.(osrevision|oschunk|oscompact)$/
const marker = 'OpenStudio.osmirror'
const limit = (name:string)=>name===marker ? 4095 : name.endsWith('.oschunk')?4194340:262144
function equal(a:Entry|undefined,b:Entry) { return a?.size===b.size && a.version===b.version }
function validate(entries:Map<string,Entry>,mode:'list'|'create') {
  const budget=mode==='list'?recoveryLimits:mirrorLimits
  let size=0,count=0,metadata=0
  for (const [name,item] of entries) {
    if ((name!==marker && !file.test(name)) || !item.version || item.version.length>2048 ||
        !Number.isSafeInteger(item.size) || item.size<=36 || item.size>limit(name))
      throw new Pause('Invalid cloud project file. Both copies kept.')
    if (name.endsWith('.osrevision')) count++
    if (name.endsWith('.osrevision') || name.endsWith('.oscompact')) metadata+=item.size
    size+=item.size
  }
  if (entries.size>budget.objects || size>budget.bytes+4096 ||
      count>budget.versions || metadata>budget.metadata)
    throw new Pause('Cloud project at its limit. Keep the originals and export a private copy.')
  return {recoveryOnly:entries.size>mirrorLimits.objects || size>mirrorLimits.bytes ||
    count>mirrorLimits.versions || metadata>mirrorLimits.metadata}
}

// Keep version pins with the workspace transaction. The independent cache
// stores only sealed manifests. Missing cache entries are always re-readable.
export class CloudFiles implements ProviderDirectory {
  revalidated = false
  private catalog = new Map<string,Entry>()
  private pending = new Map<string,Blob>()
  private readonly prefix:string
  readonly managed?: ManagedDirectory
  // The desktop helper has no IndexedDB. Keep only this directory's sealed
  // metadata for one command, bounded by the validated listing (up to 32 MiB plus
  // the marker). A fresh listing and a matching provider hash remain required.
  private readonly transient?:Map<string,{version:string;bytes:ArrayBuffer}>
  constructor(private remote:Remote, readonly link:Link, private readProgress?:()=>void,
      cache:'device'|'command'='device') {
    if (cache==='command') this.transient=new Map()
    this.prefix = prefix(link.auth,link.destination)
    if (link.auth.provider==='google' && remote.trash) this.managed={
      history: emptyHistory(),
      confirmListing:async()=>{
        // Checking retained audio can take minutes. Do not publish a retirement
        // against the earlier listing if another client wrote during that wait.
        await remote.inspect()
        const latest=await remote.list()
        // Recovery beyond the publication limits must not authorize trash.
        if(validate(latest,'list').recoveryOnly)throw new CleanupDeferred()
        if(latest.size!==this.catalog.size)throw new CleanupDeferred()
        for(const [name,row] of latest)if(!equal(this.catalog.get(name),row))throw new CleanupDeferred()
      },
      entry:name=>this.catalog.get(name),
      trash:async(name,expected)=>{
        const released=this.managed!.history.released.get(name)
        if (!released || !equal(released,expected) || !equal(this.link.pins.get(name),expected))
          throw new Pause('Cannot confirm managed project ownership.')
        await remote.trash!(name,expected)
        this.catalog.delete(name)
        this.pending.delete(name)
        this.link.pins.delete(name)
        this.revalidated=true
        if (this.transient) this.transient.delete(name)
        else if (name.endsWith('.osrevision')) await local('cache',this.prefix+'/'+name,null).catch(()=>{})
      },
    }
  }
  async refresh(key?:CryptoKey) {
    await this.remote.inspect()
    const rows=await this.remote.list()
    validate(rows,'list')
    if (this.transient) {
      for (const [name,item] of this.transient) {
        const next=rows.get(name)
        if (next?.version!==item.version || next.size!==item.bytes.byteLength) this.transient.delete(name)
      }
    }
    if (!(this.link.pins instanceof Map)) throw new Pause('Missing cloud history. Reconnect before syncing.')
    const history=await readHistory(rows,name=>this.readListed(name,rows.get(name)!),key)
    if (history.receipts.length && !this.managed) throw new Pause('This provider does not support managed history.')
    const retired:string[]=[]
    const renewed:Link['pins'] = new Map()
    for (const [name,old] of this.link.pins) {
      const row=rows.get(name)
      if (!row) {
        const released=history.released.get(name)
        if (!released || !sameDriveBytes(old,released))
          throw new Pause('A verified cloud file disappeared. Local edits kept.')
        retired.push(name)
        continue
      }
      if (equal(row,old)) continue
      if (!await this.remote.revalidate?.(name,old,row))
        throw new Pause('A verified cloud file changed. Local edits kept.')
      renewed.set(name,{...old,...row})
    }
    // Publish pin changes only after the complete listing has passed.
    for (const [name,row] of renewed) this.link.pins.set(name,row)
    for (const name of retired) this.link.pins.delete(name)
    if (this.managed) this.managed.history=history
    if (retired.length || renewed.size) this.revalidated=true
    for (const [name,row] of rows) if (!this.link.pins.has(name)) this.link.pins.set(name,row)
    this.catalog=rows
    // The manifest cache is expendable. Storage pressure, an old WebView or
    // failed cache maintenance must never pause delivery or invalidate a pin.
    if (!this.transient) await sweepCachedVersions(this.link.auth.id).catch(()=>{})
  }
  async *keys() { yield* this.catalog.keys() }
  size(name:string) { return this.catalog.get(name)?.size ?? 0 }
  verified(name:string,hash:string) {
    const old=this.link.pins.get(name)
    return !!old && equal(this.catalog.get(name),old) && old.hash===hash
  }
  remember(name:string,hash:string) {
    const row=this.catalog.get(name)
    if (!row) throw new Retry('Cloud file missing during verification.')
    this.link.pins.set(name,{...row,hash})
  }
  async read(name:string):Promise<Blob|null> {
    const row=this.catalog.get(name)
    if (!row) return null
    return this.readListed(name,row)
  }
  private async readListed(name:string,row:Entry) {
    const saved=this.pending.get(name)
    if (saved) {
      this.pending.delete(name)
      return saved
    }
    const key=this.prefix+'/'+name
    const isMeta=name===marker || name.endsWith('.osrevision') || name.endsWith('.oscompact')
    if (isMeta) {
      // Invalid or unreadable cache bytes are recoverable. Only a provider
      // read may replace the entry. Never clear a verification pin to retry.
      const value=this.transient ? this.transient.get(name) : await local('cache',key).catch(()=>undefined)
      const cached=await cachedMetadata(this.link.auth.provider,row,value).catch(()=>undefined)
      if (cached) return cached
    }
    const data=await this.remote.read(name,row)
    if (data.size!==row.size) throw new Retry('Interrupted cloud read. Checking again.')
    this.readProgress?.()
    if (isMeta) {
      const value={version:row.version,bytes:await data.arrayBuffer()}
      if (this.transient) this.transient.set(name,value)
      else await local('cache',key,{...value,cached:Date.now()}).catch(()=>{})
    }
    return data
  }
  async create(name:string,bytes:Blob) {
    if (this.catalog.has(name) || this.link.pins.has(name)) throw new Pause('Cloud file already exists. Refresh the project.')
    validate(new Map(this.catalog).set(name,{size:bytes.size,version:'pending'}),'create')
    const updated=await this.remote.create(name,bytes) ?? await this.remote.list()
    const row=updated.get(name)
    if (!row || row.size!==bytes.size) throw new Retry('Waiting for cloud storage to confirm the new file.')
    const data=await this.remote.read(name,row)
    const a=new Uint8Array(await data.arrayBuffer()), b=new Uint8Array(await bytes.arrayBuffer())
    if (a.length!==b.length || a.some((byte,i)=>byte!==b[i]))
      throw new Pause('Cloud readback failed. Check the destination before retrying.')
    this.catalog.set(name,row)
    this.link.pins.set(name,row)
    this.pending.set(name,data)
    this.readProgress?.()
  }
}
