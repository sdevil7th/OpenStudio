import type { JournalBlock } from './library'
import { crc32 } from './stream/containers'
import { TakeConformer, validClockBlock, type ClockBlock, type CaptureSpeed } from './hardware/captureTiming'
import { cooperate } from './longfiles/io'
import { FRAME_LIMIT, PROJECT_LIMIT, type DiskSound } from './session'

type Plane=Float32Array<ArrayBuffer>
type Stop='gap'|'invalid'|'limit'
export interface JournalPrefix {
  sound:DiskSound
  blocks:number
  total:number
  speed?:CaptureSpeed
  stop?:Stop
}
export type JournalReader=(signal:AbortSignal,progress:(message:string)=>void)=>Promise<JournalPrefix>
type Batch=(start:number)=>Promise<{keys:IDBValidKey[];samples:unknown[]}>
const PAGE=32
// Real 8192-frame clock blocks can cover as little as 29% of their input
// duration. Bound metadata work even for a corrupt sequence of tiny blocks.
export const MAX_BLOCKS=65536

// Run on the host, after validation and before opening the transaction.
// Fold exact views in recording order without copying audio, reading any
// prior blocks or introducing checksum work on the AudioWorklet thread.
function checksum(planes:Float32Array[],timing?:Uint16Array) {
  let value=0
  for(const plane of planes) value=crc32(new Uint8Array(plane.buffer,plane.byteOffset,plane.byteLength),value)
  return timing?crc32(new Uint8Array(timing.buffer,timing.byteOffset,timing.byteLength),value):value
}

export function checkedBlock(asset:string,index:number,samples:JournalBlock|ClockBlock) {
  const crc='timing' in samples?checksum(samples.audio,samples.timing):
    checksum(samples instanceof Float32Array?[samples]:[samples.left,samples.right,...(samples.extra??[])])
  return {asset,index,samples,crc}
}

function channel(value:unknown):value is Plane {
  if(!(value instanceof Float32Array) || !(value.buffer instanceof ArrayBuffer) ||
      !value.length || value.length>8192) return false
  for(let i=0;i<value.length;i++) if(!Number.isFinite(value[i])) return false
  return true
}

function raw(value:unknown) {
  if(value instanceof Float32Array) return channel(value)?[value]:undefined
  if(!value || typeof value!=='object' || !('left' in value) || !('right' in value) ||
      Object.keys(value).some(key=>!['left','right','extra'].includes(key))) return
  const extra='extra' in value?value.extra:undefined
  if(extra!==undefined && (!Array.isArray(extra) || extra.length>6)) return
  const planes=[value.left,value.right,...(extra??[])]
  if(planes.every(channel) && planes.every(p=>p.length===planes[0].length)) return planes
}

function clockedShape(value:unknown,channels:number):value is ClockBlock {
  if(!value || typeof value!=='object' || !('audio' in value) || !('timing' in value) ||
      Object.keys(value).length!==2 || !Array.isArray(value.audio) || value.audio.length!==channels ||
      !(value.timing instanceof Uint16Array)) return false
  return Array.from(value.audio).every(p=>p instanceof Float32Array && p.buffer instanceof ArrayBuffer)
}

// Read the longest contiguous, completely described prefix from block zero.
// This reader never seals the journal, guesses
// a speed mode, bridges missing samples, or resumes after a damaged block.
export async function readPrefix(total:number,draft:unknown,batch:Batch,
    signal:AbortSignal,progress:(message:string)=>void):Promise<JournalPrefix> {
  signal.throwIfAborted()
  if(!Number.isSafeInteger(total) || total<1) throw Error('No stored recording blocks found.')
  const metadata=draft as {channels?:unknown;speed?:unknown;checked?:unknown;asset?:unknown}|undefined
  const speed=metadata?.speed
  const declared=metadata?.channels
  if(metadata?.checked!==undefined && metadata.checked!==1 ||
      speed!==undefined && speed!=='pitch' && speed!=='tape' ||
      declared!==undefined && !(typeof declared==='number' && Number.isInteger(declared) && declared>=1 && declared<=8))
    throw Error('Cannot establish recording format.')
  let channels=typeof declared==='number'?declared:0
  // A raw orphan can still be rescued, without assigning source labels.
  // Latch its first envelope and refuse a switch of take, index or format.
  let checked=draft===undefined?undefined:metadata?.checked===1
  let asset=metadata?.asset
  if(speed && !channels) throw Error('Cannot establish clocked channel layout.')
  const conform=speed && new TakeConformer(channels,speed,FRAME_LIMIT)
  const pause=cooperate(signal)
  const parts:Blob[][]=[]
  let frames=0,blocks=0,stop:Stop|undefined,shortClock=false
  while(blocks<total && !stop) {
    signal.throwIfAborted()
    progress('Checking recording block '+(blocks+1)+' of '+total+'…')
    const {keys,samples}=await batch(blocks)
    signal.throwIfAborted()
    if(!samples.length || keys.length!==samples.length || samples.length>PAGE || blocks+samples.length>total)
      throw Error('Recording store changed.')
    const page:Plane[][]=[]
    for(const [j,row] of samples.entries()) {
      await pause()
      if(keys[j]!==blocks) {stop='gap';break}
      if(blocks>=MAX_BLOCKS) {stop='limit';break}
      let block=row
      let crc:unknown
      checked??=!!row && typeof row==='object' && 'samples' in row
      if(checked) {
        if(!row || typeof row!=='object' || !('samples' in row) || !('index' in row) ||
            !('asset' in row) || !('crc' in row) || Object.keys(row).length!==4 || row.index!==blocks ||
            typeof row.asset!=='string' || !row.asset || (asset!==undefined && row.asset!==asset)) {
          stop='invalid'
          break
        }
        asset=row.asset
        block=row.samples
        crc=row.crc
      }
      let span:number
      if(conform) {
        if(shortClock || !clockedShape(block,channels)) {stop='invalid';break}
        // Never let a damaged lookahead enter the conformer, even if the
        // last timing mark and number of output samples are unchanged.
        if(checked && (block.timing.length>64 || block.audio.some(p=>p.length>8192) ||
            crc!==checksum(block.audio,block.timing))) {stop='invalid';break}
        span=block.timing[block.timing.length-1]
        if(!span) {stop='invalid';break}
        if(frames+span>FRAME_LIMIT || (frames+span)*channels*4>PROJECT_LIMIT) {stop='limit';break}
        shortClock=block.audio[0].length<8192
        // The conformer checks samples and timing before accepting the block.
        // Recheck only an exceptional path to distinguish bad data from a
        // resource or rendering failure, which must abort the entire export.
        try { conform.push(block) }
        catch(error) {
          if(validClockBlock(block,channels)) throw error
          stop='invalid'
          break
        }
      } else {
        const planes=raw(block)
        if(!planes || channels && planes.length!==channels || checked && crc!==checksum(planes)) {stop='invalid';break}
        channels=planes.length
        span=planes[0].length
        if(frames+span>FRAME_LIMIT || (frames+span)*channels*4>PROJECT_LIMIT) {stop='limit';break}
        planes.forEach((plane,i)=>(page[i]??=[]).push(plane))
      }
      frames+=span
      blocks++
    }
    page.forEach((planes,i)=>(parts[i]??=[]).push(new Blob(planes)))
  }
  signal.throwIfAborted()
  if(!blocks) throw Error('No complete recording prefix.')
  const sound=conform ? conform.finish() : {kind:'pcm-f32' as const,frames,planes:parts.map(p=>new Blob(p))}
  if(sound.frames!==frames || sound.planes.length!==channels || sound.planes.some(plane=>plane.size!==frames*4))
    throw Error('Recording length mismatch.')
  return {sound,blocks,total,stop,speed}
}

function result<T>(request:IDBRequest<T>) {
  return new Promise<T>((resolve,reject)=>{
    request.onsuccess=()=>resolve(request.result)
    request.onerror=()=>reject(request.error)
  })
}

// Both the read-only rescue and full recovery validate the same block shape,
// timing, channel order and memory bounds. Only rescue accepts a short prefix.
export function storedPrefix(db:IDBDatabase,total:number,draft:unknown,
    signal:AbortSignal,progress:(message:string)=>void) {
  return readPrefix(total,draft,async start=>{
    const store=db.transaction('chunks','readonly').objectStore('chunks')
    const range=start===0?undefined:IDBKeyRange.lowerBound(start-1,true)
    const [keys,samples]=await Promise.all([result(store.getAllKeys(range,PAGE)),result(store.getAll(range,PAGE))])
    return {keys,samples}
  },signal,progress)
}

// The foreground editor already holds the exclusive Web Lock. No getAll
// without a count, no readwrite transaction, no metadata from saved projects.
export async function rescueReader(db:IDBDatabase):Promise<JournalReader|undefined> {
  if(!await result(db.transaction('chunks').objectStore('chunks').count())) return
  return async (signal,progress)=>{
    signal.throwIfAborted()
    const tx=db.transaction(['info','chunks'],'readonly')
    const [total,draft]=await Promise.all([
      result(tx.objectStore('chunks').count()),result(tx.objectStore('info').get('draft')),
    ])
    const prefix=await storedPrefix(db,total,draft,signal,progress)
    signal.throwIfAborted()
    if(await result(db.transaction('chunks').objectStore('chunks').count())!==total)
      throw Error('Recording store changed.')
    return prefix
  }
}
