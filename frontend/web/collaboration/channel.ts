import { ledgerHash } from '../sync/private'
import { packageLimit } from './transfer'

export type Progress =
  | {phase:'waiting'|'accept'|'ready'|'sending'|'receiving'|'verifying'; bytes:number; at:number}
  | {phase:'sent'|'declined'}
  | {phase:'received'; file:Blob}
  | {phase:'error'; message:string;partial?:boolean}

const chunk=16*1024
const watermark=256*1024
const token='OpenStudio encrypted exchange 1'

function validBytes(bytes:number) { return Number.isSafeInteger(bytes) && bytes>48 && bytes<=packageLimit }
async function checkEnvelope(file:Blob) {
  if (!validBytes(file.size) || !/^OSPRIV0[12]$/.test(await file.slice(0,8).text()))
    throw Error('Only an encrypted exchange file up to 132 MiB can be sent.')
}

// The digest covers the sealed file. Page hashing bounds temporary memory
// and the ordinary authenticated .osjob reader still verifies the contents.
async function digest(file:Blob) {
  const value=await ledgerHash(file)
  const hash=new Uint8Array(await crypto.subtle.digest('SHA-256',new TextEncoder().encode(value)))
  return Array.from(hash,b=>b.toString(16).padStart(2,'0')).join('')
}

function drain(channel:RTCDataChannel,signal:AbortSignal) {
  signal.throwIfAborted()
  if (channel.bufferedAmount<watermark) return
  return new Promise<void>((resolve,reject)=>{
    const low=()=>{
      signal.removeEventListener('abort',abort)
      channel.removeEventListener('bufferedamountlow',low)
      if (signal.aborted) reject(Error('Cancelled'))
      else resolve()
    }
    const abort=()=>low()
    channel.addEventListener('bufferedamountlow',low)
    signal.addEventListener('abort',abort,{once:true})
    if (channel.bufferedAmount<=channel.bufferedAmountLowThreshold) low()
  })
}

// The receiving sheet owns at most one partial encrypted package. Discard
// it on exit and never persist it. Expiry is also checked after suspension.
export class TransferRetry {
  private entry?:{hash:string;bytes:number;prefix:Blob;until:number}
  private timer?:ReturnType<typeof setTimeout>
  private readonly listeners=new Set<()=>void>()
  subscribe=(listener:()=>void)=>{
    this.listeners.add(listener)
    return ()=>{this.listeners.delete(listener)}
  }
  deadline=()=>this.entry?.until??0
  checkDeadline(){
    if(this.entry&&this.entry.until<=Date.now())this.clear()
  }
  clear() {
    clearTimeout(this.timer)
    if(!this.entry)return
    this.entry=undefined
    this.listeners.forEach(listener=>listener())
  }
  save(hash:string,bytes:number,prefix:Blob,interrupted=Date.now()) {
    this.clear()
    if(!validBytes(bytes) || !prefix.size || prefix.size>=bytes || prefix.size%chunk) return
    const until=interrupted+180000
    const remaining=until-Date.now()
    if(remaining<=0) return
    this.entry={hash,bytes,prefix,until}
    this.timer=setTimeout(()=>this.clear(),remaining)
    this.listeners.forEach(listener=>listener())
    return Math.ceil(remaining/1000)
  }
  match(hash:string,bytes:number) {
    const item=this.entry
    if(item && item.hash===hash && item.bytes===bytes && item.until>Date.now()) return item.prefix
    this.clear()
  }
}

// Exactly one incoming or outgoing encrypted package per ordered channel.
// The protocol does not receive an exchange code, filename, track or identity.
export class Delivery {
  private phase:'opening'|'metadata'|'accept'|'waiting'|'ready'|'sending'|'receiving'|'verifying'|'end'='opening'
  private idleUntil=Date.now()+180000
  private stopAt=Infinity
  private idle?:ReturnType<typeof setTimeout>
  private limit?:ReturnType<typeof setTimeout>
  private abort=new AbortController()
  private bytes=0
  private at=0
  private expected=''
  private parts:Blob[]=[]
  constructor(private channel:RTCDataChannel,private update:(next:Progress)=>void,private file?:Blob,private retry?:TransferRetry) {
    channel.binaryType='arraybuffer'
    channel.bufferedAmountLowThreshold=watermark/2
    channel.onmessage=({data})=>{void this.read(data).catch(()=>this.fail())}
    channel.onclosing=channel.onerror=channel.onclose=()=>this.interrupt()
    channel.onopen=()=>{void this.start().catch(()=>this.fail())}
    if (channel.readyState==='open') channel.onopen(new Event('open'))
  }
  private async start() {
    if (this.expired() || this.phase!=='opening') return
    this.phase='metadata'
    this.watch(180000)
    if (!this.file) return
    await checkEnvelope(this.file)
    const hash=await digest(this.file)
    this.abort.signal.throwIfAborted()
    if (this.expired()) return
    this.bytes=this.file.size
    this.channel.send(JSON.stringify({type:token,bytes:this.bytes,hash}))
    this.phase='waiting'
    this.update({phase:'waiting',at:0,bytes:this.bytes})
  }
  // Background tabs and suspended phones can defer timers. Check wall-clock
  // limits again on wake, each approval and every asynchronous boundary.
  expired() {
    if (this.phase==='end') return true
    if (Date.now()<Math.min(this.idleUntil,this.stopAt)) return false
    this.interrupt()
    return true
  }
  private timeLimit() {
    this.stopAt=Date.now()+600000
    this.limit=setTimeout(()=>this.interrupt(),600000)
  }
  private watch(ms=30000) {
    this.idleUntil=Date.now()+ms
    clearTimeout(this.idle)
    this.idle=setTimeout(()=>this.interrupt(),ms)
  }
  private progress(phase:'sending'|'receiving') {
    this.watch()
    if (this.at===0 || this.at===this.bytes || this.at%watermark===0)
      this.update({phase,bytes:this.bytes,at:this.at})
  }
  private finish(next:Progress) {
    if (this.phase==='end') return
    this.close()
    this.update(next)
  }
  private fail(message='Transfer interrupted. Start a new connection or use the encrypted file.') {
    this.finish({phase:'error',message})
  }
  interrupt() {
    if(this.phase==='receiving' && this.retry && this.at>0 && this.at<this.bytes) {
      const interrupted=Math.min(Date.now(),this.idleUntil,this.stopAt)
      const seconds=this.retry.save(this.expected,this.bytes,new Blob(this.parts),interrupted)
      if(seconds) {
        const duration=seconds===180?'three minutes':'up to '+seconds+' seconds'
        return this.finish({phase:'error',partial:true,message:'Transfer interrupted. '+Math.floor(this.at*100/this.bytes)+'% held here for '+duration+'. Start again with a fresh offer for the same file.'})
      }
    }
    this.fail()
  }
  close() {
    this.phase='end'
    clearTimeout(this.idle)
    clearTimeout(this.limit)
    this.abort.abort()
    this.parts=[]
    this.file=undefined
    this.channel.onopen=this.channel.onmessage=this.channel.onclosing=this.channel.onerror=this.channel.onclose=null
    this.channel.close()
  }
  accept(resume=false) {
    if (this.expired() || this.phase!=='accept') return
    if(resume) {
      const prefix=this.retry?.match(this.expected,this.bytes)
      if(!prefix) {
        // Pairing is still valid. A fresh explicit choice is required to
        // receive from zero, never silently accept a different byte range.
        this.update({phase:'accept',at:0,bytes:this.bytes})
        return
      }
      this.at=prefix.size
      this.parts=[prefix]
    }
    this.retry?.clear()
    this.phase='receiving'
    this.watch(180000)
    this.update({phase:'receiving',at:this.at,bytes:this.bytes})
    try { this.channel.send(this.at?'resume '+this.at:'ready') } catch { this.interrupt() }
  }
  decline() {
    if (this.expired() || this.phase!=='accept') return
    this.retry?.clear()
    try { this.channel.send('decline') } catch { this.fail(); return }
    this.finish({phase:'declined'})
  }
  send() {
    if (this.expired() || this.phase!=='ready' || !this.file) return
    this.phase='sending'
    this.timeLimit()
    this.progress('sending')
    void this.write(this.file).catch(()=>this.fail())
  }
  private async write(file:Blob) {
    const {signal}=this.abort
    while (this.at<this.bytes) {
      await drain(this.channel,signal)
      signal.throwIfAborted()
      if(this.expired()) return
      if(this.channel.readyState!=='open') return this.interrupt()
      const data=await file.slice(this.at,this.at+chunk).arrayBuffer()
      signal.throwIfAborted()
      // A peer close can take effect while the Blob read is pending,
      // before the browser dispatches 'close' to our abort controller.
      if(this.expired()) return
      if(this.channel.readyState!=='open') return this.interrupt()
      if(data.byteLength!==Math.min(chunk,this.bytes-this.at)) return this.fail()
      try { this.channel.send(data) } catch { return this.interrupt() }
      this.at+=data.byteLength
      this.progress('sending')
    }
    this.phase='verifying'
    this.update({phase:'verifying',at:this.at,bytes:this.bytes})
  }
  private async read(data:unknown) {
    if (this.expired()) return
    if (this.file) {
      if (this.phase==='waiting' && data==='decline') return this.finish({phase:'declined'})
      if (this.phase==='waiting' && typeof data==='string' && (data==='ready' || /^resume [1-9][0-9]{0,8}$/.test(data))) {
        const at=data==='ready'?0:Number(data.slice(7))
        if(at>=this.bytes || at%chunk!==0) return this.fail()
        this.at=at
        this.phase='ready'
        this.watch(180000)
        return this.update({phase:'ready',at,bytes:this.bytes})
      }
      if (this.phase==='verifying' && data==='checked') return this.finish({phase:'sent'})
      return this.fail()
    }
    if (this.phase==='metadata' && typeof data==='string' && data.length<256) {
      const packet=JSON.parse(data)
      if (packet?.type!==token || !validBytes(packet.bytes) || Object.keys(packet).length!==3 ||
          typeof packet.hash!=='string' || !/^[a-f0-9]{64}$/.test(packet.hash)) return this.fail()
      this.expected=packet.hash
      this.bytes=packet.bytes
      this.phase='accept'
      this.watch(180000)
      const at=this.retry?.match(this.expected,this.bytes)?.size??0
      return this.update({phase:'accept',at,bytes:this.bytes})
    }
    if (this.phase!=='receiving' || !(data instanceof ArrayBuffer) ||
        data.byteLength!==Math.min(chunk,this.bytes-this.at)) return this.fail()
    if (!this.limit) this.timeLimit()
    this.parts.push(new Blob([data]))
    this.at+=data.byteLength
    this.progress('receiving')
    if (this.at!==this.bytes) return
    this.phase='verifying'
    this.update({phase:'verifying',at:this.at,bytes:this.bytes})
    const file=new Blob(this.parts,{type:'application/octet-stream'})
    this.parts=[]
    await checkEnvelope(file)
    const hash=await digest(file)
    this.abort.signal.throwIfAborted()
    if (this.expired()) return
    if (hash!==this.expected) return this.fail('The received file failed verification. Request a fresh transfer.')
    this.channel.send('checked')
    this.finish({phase:'received',file})
  }
}
