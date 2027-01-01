import type { ControllerPort } from '../instruments/controllerInput'
import { reserveInput,type PortList } from '../instruments/androidMidi'
import { connectRoutedInput,inputPresent } from './clockPort'
import type { Candidate, Output } from './ports'
import { cleanup } from './transport'

export interface Patch {
  input:number
  output:number
  low:number
  high:number
  transpose:number
  expression:boolean
}

export const initialPatch:Patch={input:1,output:1,low:0,high:127,transpose:0,expression:true}
export function validPatch(p:Patch) {
  const valid=(v:number,a:number,b:number)=>Number.isInteger(v)&&v>=a&&v<=b
  return valid(p.input,1,16)&&valid(p.output,1,16)&&valid(p.low,0,127)&&valid(p.high,p.low,127)&&
    valid(p.transpose,-24,24)&&typeof p.expression==='boolean'
}

// Dedicated single-channel route. Sustain is implemented here so Android
// needs no expanded controller allowlist and every held key can be released.
export class Thru {
  private down=new Set<number>()
  private held=new Set<number>()
  private pedal=false
  private ch:number
  private times=new Float64Array(256).fill(-Infinity)
  private index=0
  private closed=false
  constructor(private p:Patch,private port:Output) {
    if (!validPatch(p)) throw Error('Check MIDI channels, range and transpose.')
    this.ch=p.output-1
  }
  private off(key:number,v=0) {
    this.port.send([128|this.ch,key,v])
    this.held.delete(key)
    this.down.delete(key)
  }
  stop() {
    if (this.closed) return true
    this.closed=true
    const off=[...this.down,...this.held].map(key=>[128|this.ch,key,0])
    return cleanup(this.port,[this.ch],false,true,off,this.p.expression)
  }
  receive(data:Uint8Array|null,now:number) {
    if (this.closed || !data || data.length<2) return
    const [status,key,v]=data, type=status>>4
    if ((status&15)!==this.p.input-1 || key>127 || v>127 ||
        data.length!==(type===13?2:3) || ![8,9,10,11,13,14].includes(type)) return
    if (type===11 && ![11,64,74,120,121,123].includes(key)) return
    if (!Number.isFinite(now) || now-this.times[this.index]<250)
      throw Error('MIDI thru stopped. Check for a feedback loop.')
    this.times[this.index]=now
    this.index=(this.index+1)%this.times.length
    if (type===8 || type===9) {
      const note=key+this.p.transpose
      if (key<this.p.low || key>this.p.high || note<0 || note>127) return
      if (type===9 && v) {
        if (this.down.has(note)||this.held.has(note)) this.off(note)
        this.down.add(note)
        this.port.send([144|this.ch,note,v])
      } else if (this.down.has(note)) {
        if (this.pedal) { this.down.delete(note); this.held.add(note) }
        else this.off(note,type===8?v:0)
      }
    } else if (type===10) {
      // Pressure is a property of this key while physically down. Never
      // forward a touch from outside the split or after its key-up.
      const note=key+this.p.transpose
      if(this.p.expression && this.down.has(note))this.port.send([160|this.ch,note,v])
    } else if (type===11 && (key===64||key===121)) {
      this.pedal=key===64 && v>=64
      if (!this.pedal) for (const note of this.held) this.off(note)
      // Reset only controls routed here. Keep physically held keys down
      // and leave unrelated device settings untouched.
      if (key===121 && this.p.expression) {
        this.port.send([224|this.ch,0,64])
        this.port.send([176|this.ch,11,127])
        this.port.send([208|this.ch,0])
        this.port.send([176|this.ch,74,64])
      }
    } else if (type===11 && (key===120||key===123)) {
      this.pedal=false
      for (const note of [...this.held,...this.down]) this.off(note)
    } else if (this.p.expression) {
      this.port.send(type===13?[208|this.ch,key]:[(status&240)|this.ch,key,v])
    }
  }
}

const device=(s:string)=>s.trim().toLowerCase().replace(/ · port \d+$/,'')
export async function openThru(access:PortList,input:ControllerPort,output:Candidate,patch:Patch,token:AbortController,
  lost:(text:string)=>void) {
  if (!validPatch(patch) || device(input.name??'')===device(output.name) ||
      (input.id && output.id && input.id===output.id)) throw Error('Use separate MIDI devices and check the key range.')
  const {signal}=token
  if(!inputPresent(access,input)) throw Error('MIDI thru input changed. Find the devices again to reconnect.')
  reserveInput(signal)
  let resetFailed=false
  const fail=(reason='MIDI thru disconnected. Check the devices.')=>{
    if (signal.aborted) return
    token.abort()
    // Abort releases the keys synchronously. Do not replace the more
    // important warning if the old instrument could not be silenced.
    if(!resetFailed)lost(reason)
  }
  // Release notes before the output lease aborts, including on navigation.
  const writer=new AbortController()
  let active:Thru|undefined
  let timer:ReturnType<typeof setInterval>|undefined
  signal.addEventListener('abort',()=>{
    clearInterval(timer)
    const ok=active?.stop()
    writer.abort()
    if (ok===false) {
      resetFailed=true
      lost('MIDI reset failed. Check the destination instrument.')
    }
  },{once:true})
  try {
    const port=await output.connect(writer.signal,fail)
    signal.throwIfAborted()
    const verify=await connectRoutedInput('thru',access,input,signal,bytes=>{
      try { active?.receive(bytes,performance.now()) }
      catch (reason) { fail(reason instanceof Error?reason.message:undefined) }
    },fail)
    signal.throwIfAborted()
    if(!verify()) throw Error('MIDI thru input changed. Find the devices again to reconnect.')
    // A failed connection before this point has no note or channel to reset.
    active=new Thru(patch,port)
    timer=setInterval(()=>{
      if (!verify()) return
      try {
        if(port.checkConnection?.()===false)fail()
        else port.heartbeat?.()
      } catch { fail() }
    },200)
  } catch (e) { token.abort(); throw e }
}
