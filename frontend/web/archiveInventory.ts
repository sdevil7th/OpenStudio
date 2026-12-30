import { readBytes } from './longfiles/io'
import { FRAME_LIMIT, PROJECT_LIMIT } from './session'
import { crc32, storedZip, WAV_HEADER } from './stream/containers'

// The descriptor remains an ordinary desktop project. The distinct first
// entry requires the inventory even when *all* companion files have vanished.
// Legacy ZIPs, desktop transfers and sync keep their original wire format.
export const CHECKED_PROJECT='OpenStudio-checked.osproj'
export const INVENTORY='OpenStudio.inventory.json'
export const INVENTORY_LIMIT=1024*1024
export const PAGE_FRAMES=65536

interface WaveFingerprint { channels:number; pages:string[] }
export interface WaveCheck { bytes:number; crc:number; fingerprint?:WaveFingerprint }
export interface ArchiveEntry { payload:Blob; crc:number; fingerprint?:WaveFingerprint }
type Item=ArchiveEntry & {path:string}
type Metadata={path:string; bytes:number; sha256:string}
type Source=WaveCheck & {path:string; fingerprint:WaveFingerprint}

// These are corruption checks. Anyone with the file can replace the values.
// Version 1 hashes the canonical
// metadata bytes and each interleaved 65,536-frame float page separately.
// The existing decoder also verifies the exact WAV header and whole-file CRC.
export async function pageDigest(bytes:Uint8Array<ArrayBuffer>) {
  if(!globalThis.crypto?.subtle) throw Error('Checking this ZIP requires a secure browser context.')
  const hash=new Uint8Array(await crypto.subtle.digest('SHA-256',bytes))
  return Array.from(hash,b=>b.toString(16).padStart(2,'0')).join('')
}
async function describe(path:string,payload:Blob,signal?:AbortSignal):Promise<Metadata> {
  return {path,bytes:payload.size,sha256:await pageDigest(await readBytes(payload,0,payload.size,signal))}
}

export class ArchiveInventory {
  private readonly metadata:Item[]=[]
  private readonly audio:(Item & {fingerprint:WaveFingerprint})[]=[]
  private readonly project:string
  constructor(project:unknown) {
    check(typeof project==='string')
    this.project=project
  }

  append(item:Item) {
    if(item.fingerprint) this.audio.push({...item,fingerprint:item.fingerprint})
    else this.metadata.push(item)
  }
  async finish(signal?:AbortSignal) {
    const metadata:Metadata[]=[]
    for(const {path,payload} of this.metadata) metadata.push(await describe(path,payload,signal))
    const sources=this.audio.map(({path,payload,crc,fingerprint}):Source=>({path,bytes:payload.size,crc,fingerprint}))
    signal?.throwIfAborted()
    const inventory=new TextEncoder().encode(JSON.stringify({version:1,project:this.project,metadata,sources}))
    if(inventory.length>INVENTORY_LIMIT) throw Error('Project inventory is too large.')
    const zip=storedZip()
    for(const {path,payload,crc} of this.metadata) {
      zip.append(path,payload,crc)
      if(path===CHECKED_PROJECT) zip.append(INVENTORY,new Blob([inventory]),crc32(inventory))
    }
    for(const {path,payload,crc} of this.audio) zip.append(path,payload,crc)
    return zip.finish()
  }
}

function check(valid:unknown,message='Invalid project inventory. Use an intact backup.'):asserts valid {
  if(!valid) throw Error(message)
}
function fields(value:unknown,keys:string[]):asserts value is Record<string,unknown> {
  check(value && typeof value==='object' && !Array.isArray(value) &&
    Object.keys(value).length===keys.length && keys.every(key=>Object.prototype.hasOwnProperty.call(value,key)))
}

export async function readInventory(json:string,project:string,entries:Map<string,ArchiveEntry>,signal?:AbortSignal) {
  let value:unknown
  try {value=JSON.parse(json)}
  catch {throw Error('Invalid project inventory. Use an intact backup.')}
  fields(value,['version','project','metadata','sources'])
  check(value.version===1 && value.project===project,'The inventory belongs to a different project or version.')
  check(Array.isArray(value.metadata) && Array.isArray(value.sources) && value.sources.length<=1024)
  const meta=[...entries.keys()].filter(p=>p!==INVENTORY&&!p.startsWith('media/'))
  const companionError='Project metadata is missing or changed. Open an intact backup.'
  check(value.metadata.length===meta.length,companionError)
  for(const [i,path] of meta.entries()) {
    const row=value.metadata[i]
    fields(row,['path','bytes','sha256'])
    const expected=await describe(path,entries.get(path)!.payload,signal)
    check(row.path===path && row.bytes===expected.bytes && row.sha256===expected.sha256,companionError)
  }

  // Bounds apply to the complete inventory, including absent files. Only
  // paths referenced by the independently parsed session may survive.
  let total=0
  const result=new Map<string,WaveCheck>()
  for(const row of value.sources) {
    fields(row,['path','bytes','crc','fingerprint'])
    const {path,bytes,crc,fingerprint}=row
    fields(fingerprint,['channels','pages'])
    const {channels,pages}=fingerprint
    check(typeof path==='string' && !result.has(path) && (channels===1||channels===2) &&
      typeof bytes==='number' && Number.isSafeInteger(bytes) && typeof crc==='number' &&
      Number.isSafeInteger(crc) && crc>=0 && crc<=0xffffffff)
    const frames=(bytes-WAV_HEADER)/(channels*4)
    check(Number.isSafeInteger(frames) && frames>0 && frames<=FRAME_LIMIT &&
      Array.isArray(pages) && pages.length===Math.ceil(frames/PAGE_FRAMES) &&
      pages.every(v=>typeof v==='string' && /^[a-f0-9]{64}$/.test(v)))
    total+=bytes-WAV_HEADER
    check(total<=PROJECT_LIMIT)
    result.set(path,{bytes,crc,fingerprint:{channels,pages}})
  }
  signal?.throwIfAborted()
  return result
}
