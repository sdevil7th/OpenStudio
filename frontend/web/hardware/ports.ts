import {requestWebMidi} from './webMidi'
import {android} from '../android'
import {requestUsb,UsbPort} from '../instruments/androidMidi'
import {awaitRoute} from '../live/output'
import {ControllerState} from './controllerState'

export interface Output {
  name:string
  send(data:number[],at?:number):void
  clear():void
  close():void
  // Web MIDI can silently swap a port between messages. Recheck its
  // identity on the existing transport/Thru heartbeat without sending data.
  // On newly detected loss, notify the owner synchronously before returning
  // false so it also stops the other outputs in the same performance.
  checkConnection?():boolean
  heartbeat?():void
  // Timer-backed Web MIDI only. MIDI channel and note packed as ch*128+key.
  readonly heldNotes?:ReadonlySet<number>
  readonly deliveredControls?:ControllerState
}
export interface Candidate {
  id?:string
  name:string
  connect(signal:AbortSignal,lost:()=>void):Promise<Output>
}

export function midiAvailable(){
  return android?!!window.OpenStudioMidiOut:typeof navigator.requestMIDIAccess==='function'
}

// Native sessions have independent callbacks and lifetimes. A lease covers
// discovery as well as the open connection. Never steal an active bridge.
const bridges=new WeakMap<object,AbortSignal>()
const leases=new Map<string|object,AbortSignal>()
const identity=(p:MIDIOutput|UsbPort)=>p.id||p
const openOwner=new WeakMap<MIDIOutput|UsbPort,AbortSignal>()
type WebRoute={access:MIDIAccess;id:string}
function candidate(port:MIDIOutput|UsbPort,feedback:boolean,route?:WebRoute):Candidate{
  const name=port.name?.trim().slice(0,128)||'MIDI output'
  return {name,id:port.id,async connect(signal,lost){
    signal.throwIfAborted()
    const key=identity(port)
    if(leases.has(key)) throw Error('That MIDI output is already in use.')
    // Use a unique opening token, even when the same caller retries a
    // timed-out request before its original open() has settled.
    const owner=new AbortController()
    const web=port instanceof UsbPort?undefined:port as MIDIOutput & {clear?():void}
    let closed=false,opened=false,queuedUntil=0
    const held=web&&typeof web.clear!=='function'?new Set<number>():undefined
    const deliveredControls=held&&!feedback?new ControllerState():undefined
    const pending=new Set<ReturnType<typeof setTimeout>>()
    function discard(){for(const t of pending) clearTimeout(t);pending.clear()}
    function present(){
      try {
        return port.state==='connected' && (!route || route.access.outputs.get(route.id)===port) &&
          (!opened || !web || web.connection===undefined || web.connection==='open')
      }catch{return false}
    }
    function close(){
      if(closed) return
      closed=true
      discard()
      port.removeEventListener('statechange',check)
      route?.access.removeEventListener?.('statechange',check)
      signal.removeEventListener('abort',cancel)
      if(!owner.signal.aborted)owner.abort()
      if(leases.get(key)===owner.signal) leases.delete(key)
      if(openOwner.get(port)!==owner.signal)return
      // Normally transport cleanup already released these keys. An abort
      // can also retire the writer directly. Never write to a replacement.
      if(held&&web){
        for(const note of held){
          if(!present())break
          try{web.send([128|(note>>7),note&127,0])}catch{ /* no longer writable */ }
        }
        held.clear()
      }
      // Only retract a still-pending native queue. A transport cleanup may
      // already have cleared it and sent immediate note-offs.
      if(queuedUntil>performance.now())try{web?.clear?.()}catch{ /* removed */ }
      void port.close().catch(()=>{})
    }
    function cancel(){owner.abort(signal.reason);close()}
    function check(){
      if(closed || present())return
      owner.abort(Error('MIDI output removed.'))
      close()
      if(opened)lost()
    }
    function requireOpen(){
      check()
      if(closed)throw Error('MIDI output unavailable.')
    }
    if(!present()) throw Error('Reconnect your MIDI output.')
    leases.set(key,owner.signal)
    openOwner.set(port,owner.signal)
    signal.addEventListener('abort',cancel,{once:true})
    port.addEventListener('statechange',check)
    route?.access.addEventListener?.('statechange',check)
    const timeout=setTimeout(()=>owner.abort(Error('MIDI output did not open. Reconnect and try again.')),12000)
    try{
      const opening=port.open()
      // An OS permission prompt can resolve after Cancel or a new selection.
      void opening.then(()=>{
        if(closed && openOwner.get(port)===owner.signal) void port.close().catch(()=>{})
      },()=>{})
      await awaitRoute<void|MIDIPort>(opening,owner.signal)
      owner.signal.throwIfAborted()
      opened=true
      if(!present()) throw Error('MIDI output removed.')
      if(port instanceof UsbPort) return {
        name,close,clear:()=>port.write('clear'),heartbeat:()=>port.write('keep'),
        send(data,at){
          const delay=Math.max(0,Math.round(((at??0)-performance.now())*1000))
          port.write(feedback?['cc',...data].join('/'):[delay,...data].join('/'))
        },
      }
      // Dispatch time, not the requested time, tells us whether JS has
      // handed a note on/off to the browser. Stop may run after the deadline
      // but before a queued callback. Keep this bounded to 16 × 128 keys.
      const deliver=(bytes:number[])=>{
        port.send(bytes)
        deliveredControls?.delivered(bytes)
        const kind=bytes[0]>>4
        if(kind!==9&&kind!==8)return
        const note=((bytes[0]&15)<<7)|bytes[1]
        if(kind===9&&bytes[2])held?.add(note)
        else held?.delete(note)
      }
      return {name,close,heldNotes:held,deliveredControls,checkConnection(){ check();return !closed },clear(){
        requireOpen()
        discard()
        web?.clear?.()
        queuedUntil=0
      },send(bytes,at){
        requireOpen()
        if(!held){
          if(at!==undefined)queuedUntil=Math.max(queuedUntil,at)
          return port.send(bytes,at)
        }
        if(at===undefined||at<=performance.now())return deliver(bytes)
        // Some hosts support send but cannot cancel their timestamp queue.
        // Own the short future window locally so Stop can still retract it.
        if(pending.size>=1024) throw Error('MIDI queue full.')
        const task=setTimeout(()=>{
          pending.delete(task)
          check()
          if(closed) return
          try{
            if(performance.now()-at>45) throw Error('Late MIDI event.')
            deliver(bytes)
          }catch{try{lost()}finally{close()}}
        },Math.max(0,at-performance.now()))
        pending.add(task)
      }}
    }catch(error){close();throw error}
    finally{clearTimeout(timeout)}
  }}
}

export async function discover(signal:AbortSignal,feedback=false){
  signal.throwIfAborted()
  if(!midiAvailable()) throw Error('This device has no MIDI output API.')
  if(android){
    const bridge=[window.OpenStudioMidiOut,window.OpenStudioMidiOut2,window.OpenStudioMidiOut3,
      window.OpenStudioMidiOut4,window.OpenStudioMidiOut5].find(b=>b&&!bridges.has(b))
    if(!bridge) throw Error('No free USB MIDI writer.')
    bridges.set(bridge,signal)
    signal.addEventListener('abort',()=>bridges.delete(bridge),{once:true})
    const usb=await requestUsb(bridge,signal)
    return (Array.from(usb.inputs.values()) as UsbPort[])
      .filter(p=>p.state==='connected'&&!leases.has(identity(p))).map(p=>candidate(p,feedback))
  }
  const access=await requestWebMidi(signal)
  return Array.from(access.outputs.entries()).filter(([,p])=>p.state==='connected'&&!leases.has(identity(p)))
    .map(([id,p])=>candidate(p,feedback,{access,id}))
}
