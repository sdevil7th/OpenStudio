// Packaged input and output each have their own foreground-only bridge.
// Keep it scoped to the editor instead of replacing browser APIs globally.
import { android } from '../android'

interface Bridge {
  postMessage(text:string):void
  onmessage:((event:MessageEvent<string>)=>void)|null
}
declare global { interface Window { OpenStudioMidi?:Bridge; OpenStudioMidiOut?:Bridge; OpenStudioMidiOut2?:Bridge; OpenStudioMidiOut3?:Bridge; OpenStudioMidiOut4?:Bridge; OpenStudioMidiOut5?:Bridge } }

export function midiBridge() {
  return android ? window.OpenStudioMidi : undefined
}

export type ControllerPort=MIDIInput|UsbPort
export interface PortList extends EventTarget {
  inputs: ReadonlyMap<string,ControllerPort>
}

export class UsbPort extends EventTarget {
  state:'connected'|'disconnected'='connected'
  constructor(readonly id:string,readonly name:string,readonly open:()=>Promise<void>,readonly close:()=>Promise<void>,readonly write:(packet:string)=>void) {
    super()
  }
}

// The session owns the discovery request too. Closing before open finishes
// retires the request immediately, even if a device never replies.
const owners=new WeakMap<Bridge,()=>void>()
let reserved:AbortSignal|undefined
export function reserveInput(signal:AbortSignal) {
  signal.throwIfAborted()
  if (!midiBridge()) return
  if (reserved && !reserved.aborted) throw Error('USB MIDI input is busy.')
  reserved=signal
  signal.addEventListener('abort',()=>{if (reserved===signal) reserved=undefined},{once:true})
}
export function requestUsb(bridge:Bridge,signal:AbortSignal,clockOnly=false):Promise<PortList> {
  signal.throwIfAborted()
  if (bridge===midiBridge() && reserved && !reserved.aborted) throw Error('Stop MIDI thru to use this input.')
  owners.get(bridge)?.()
  const id=crypto.randomUUID().replaceAll('-','')
  const origin=performance.now()
  const inputs=new Map<string,UsbPort>()
  const access=Object.assign(new EventTarget(),{inputs})
  let stage:'listing'|'listed'|'opening'|'ready'|'closed'='listing'
  let selected:UsbPort|undefined
  let accept:(ports:PortList)=>void
  let opened:(()=>void)|undefined
  let reject:(error:Error)=>void
  let timer:ReturnType<typeof setTimeout>|undefined
  const pending=new Promise<PortList>((yes,no)=>{accept=yes; reject=no})
  function close(notify=false,send=true) {
    if(stage==='closed') return
    const waiting=stage==='listing'||stage==='opening'
    stage='closed'
    clearTimeout(timer)
    signal.removeEventListener('abort',cancel)
    if(owners.get(bridge)===cancel) {
      owners.delete(bridge)
      bridge.onmessage=null
      if(send) {
        try { bridge.postMessage(JSON.stringify({id,op:'close'})) } catch { /* activity ended */ }
      }
    }
    if(waiting) reject(signal.aborted?signal.reason:Error('USB MIDI unavailable.'))
    for(const port of inputs.values()) port.state='disconnected'
    if(notify) {
      selected?.dispatchEvent(new Event('statechange'))
      access.dispatchEvent(new Event('statechange'))
    }
  }
  function cancel(){close()}
  function request(op:'list'|'clock'|'open',port?:string) {
    timer=setTimeout(()=>close(true),8000)
    try { bridge.postMessage(JSON.stringify({id,op,port})) }
    catch { close(true) }
  }
  function register(key:string,name:string) {
    if(typeof key!=='string' || !/^[\x21-\x7e]{1,80}$/.test(key) || inputs.has(key) ||
        typeof name!=='string' || !name.trim() || name.length>128) throw Error('Invalid MIDI port.')
    const port=new UsbPort(key,name,()=>new Promise<void>((yes,no)=>{
      if(stage!=='listed' || signal.aborted) return no(Error('Reconnect your MIDI input.'))
      selected=port
      stage='opening'
      opened=yes
      reject=no
      request('open',key)
    }),async()=>{if(selected===port) close()},packet=>{
      if(stage!=='ready' || selected!==port) throw Error('USB MIDI port unavailable.')
      bridge.postMessage(JSON.stringify({id,op:'write',packet}))
    })
    inputs.set(key,port)
  }
  owners.set(bridge,cancel)
  signal.addEventListener('abort',cancel,{once:true})
  bridge.onmessage=event=>{
    if(stage==='closed' || signal.aborted || owners.get(bridge)!==cancel) return
    try {
      if(typeof event.data!=='string' || event.data.length>65536) return close(true)
      const packet=JSON.parse(event.data)
      if(packet?.id!==id) return
      if(packet.type==='closed') return close(true,false)
      if(packet.type==='list' && stage==='listing') {
        if(!Array.isArray(packet.ports)||packet.ports.length>64) return close(true)
        for(const port of packet.ports) register(port.key,port.name)
        clearTimeout(timer)
        stage='listed'
        return accept(access)
      }
      if(packet.type==='ready' && stage==='opening') {
        clearTimeout(timer)
        stage='ready'
        return opened!()
      }
      if(clockOnly){
        if(stage!=='ready'||!selected||packet.type!=='clock'||![241,242,248,250,251,252,255].includes(packet.status)||
          (packet.status===255 && ('quarter' in packet || 'position' in packet || 'bytes' in packet))||
          (packet.status===241 && (!Number.isInteger(packet.quarter)||packet.quarter<0||packet.quarter>127))||
          (packet.status===242 && (!Number.isInteger(packet.position)||packet.position<0||packet.position>16383))||
          !Number.isFinite(packet.elapsed)||packet.elapsed<0||packet.elapsed>performance.now()-origin+100)
          return close(true)
        const data=packet.status===241 ? Uint8Array.of(241,packet.quarter) :
          packet.status===242 ? Uint8Array.of(242,packet.position&127,packet.position>>7) : Uint8Array.of(packet.status)
        const message=Object.assign(new Event('midimessage'),{data})
        Object.defineProperty(message,'timeStamp',{value:origin+packet.elapsed})
        selected.dispatchEvent(message)
        return
      }
      if(packet.type!=='data' || stage!=='ready' || !selected) return close(true)
      const {bytes,age}=packet
      if(!Array.isArray(bytes) || !Number.isFinite(age) || age<0 || age>2000) return close(true)
      if(bytes[0]===255){
        if(bytes.length!==1 || 'status' in packet || 'quarter' in packet || 'position' in packet) return close(true)
      }else if(bytes.length!==(bytes[0]>>4===13?2:3) || !bytes.every(Number.isInteger) ||
          bytes[0]<128 || bytes[0]>239 || ![8,9,10,11,13,14].includes(bytes[0]>>4) ||
          bytes[1]<0 || bytes[1]>127 || bytes[2]<0 || bytes[2]>127) return close(true)
      const message=Object.assign(new Event('midimessage'),{data:Uint8Array.from(bytes)})
      Object.defineProperty(message,'timeStamp',{value:Math.max(0,performance.now()-age)})
      selected.dispatchEvent(message)
    } catch {close(true)}
  }
  request(clockOnly?'clock':'list')
  return pending
}
