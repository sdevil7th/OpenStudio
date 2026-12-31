import type { ControllerPort, PortList } from '../instruments/androidMidi'
import { connectInput, requestInputs } from '../instruments/controllerInput'
import { awaitRoute } from '../live/output'

// Discovery can stall before the port-open timeout even starts. This is
// especially important during Record, when the microphone is already open.
export async function findClocks(owner:AbortSignal) {
  owner.throwIfAborted()
  let timer:ReturnType<typeof setTimeout>|undefined
  try {
    return await awaitRoute(Promise.race([
      requestInputs(owner,true),
      new Promise<never>((_,reject)=>{
        timer=setTimeout(()=>reject(Error('MIDI discovery timed out. Check permissions and try again.')),12000)
      }),
    ]),owner)
  }finally{clearTimeout(timer)}
}

export function selectedClock(access:PortList,selected:{id:string;name:string}) {
  const port=access.inputs.get(selected.id)
  if(!port || port.state!=='connected') throw Error('Clock source unavailable. Check Hardware routing.')
  // A generated “Input 1” label is never part of a port's identity.
  if((port.name??'')!==selected.name)
    throw Error('Clock input changed. Open Hardware routing → Follow and find sync inputs again.')
  return port
}

// A MIDIInput can disappear from MIDIAccess without changing its own state
// first. A replacement using the same ID must wait for an explicit new arm.
export function connectClock(access:PortList,port:ControllerPort,owner:AbortSignal,
  receive:(bytes:Uint8Array|null,time:number)=>void, lost:(message:string)=>void) {
  return connectRoutedInput('clock',access,port,owner,receive,lost)
}

export function inputPresent(access:PortList,port:ControllerPort,opened=false) {
  try {
    if(port.state!=='connected'||(opened&&'connection' in port&&port.connection!=='open'))return false
    return port.id?access.inputs.get(port.id)===port:Array.from(access.inputs.values()).includes(port)
  }catch{return false}
}

// Controller panels may hold sampler voices or a mixer gesture without
// receiving another event. Unlike clock and thru they have no transport poll.
export async function connectController(access:PortList,port:ControllerPort,owner:AbortSignal,
  receive:(bytes:Uint8Array|null,time:number)=>void,lost:()=>void) {
  const verify=await connectRoutedInput('controller',access,port,owner,receive,lost)
  if (!verify()) return
  const poll=setInterval(()=>{if(!verify())clearInterval(poll)},250)
  owner.addEventListener('abort',()=>clearInterval(poll),{once:true})
}

// Require the exact selected input before and after open, on every event and poll.
export async function connectRoutedInput(kind:'clock'|'thru'|'controller',access:PortList,port:ControllerPort,owner:AbortSignal,
  receive:(bytes:Uint8Array|null,time:number)=>void, lost:(message:string)=>void) {
  owner.throwIfAborted()
  const connection=new AbortController()
  const {signal}=connection
  const close=()=>connection.abort(owner.reason)
  const label=kind==='clock'?'Clock':kind==='thru'?'Thru':'MIDI'
  const expires=setTimeout(()=>connection.abort(Error(label+' input did not open. Reconnect and try again.')),12000)
  let opened=false,armed=false
  function verify() {
    if(signal.aborted) return false
    if(inputPresent(access,port,opened)) return true
    const message=kind==='controller'?'MIDI input disconnected.':kind==='clock'?'MIDI clock input disconnected or replaced. Check the source and rearm.':
      'MIDI thru input disconnected or replaced. Find the devices again to reconnect.'
    connection.abort(Error(message))
    if(armed) lost(message)
    return false
  }
  owner.addEventListener('abort',close,{once:true})
  port.addEventListener('statechange',verify)
  access.addEventListener?.('statechange',verify)
  signal.addEventListener('abort',()=>{
    clearTimeout(expires)
    owner.removeEventListener('abort',close)
    port.removeEventListener('statechange',verify)
    access.removeEventListener?.('statechange',verify)
  },{once:true})
  try {
    verify()
    signal.throwIfAborted()
    await awaitRoute(connectInput(port,signal,(bytes,time)=>{
      if(!armed || !verify()) return
      // A device-wide reset ends this input lease. Never forward it to
      // the whole output, or join a clock/location across the reset.
      if(kind!=='controller' && bytes?.length===1 && bytes[0]===0xff){
        const message='MIDI system reset received. Reconnect the '+kind+' input to continue.'
        connection.abort(Error(message))
        lost(message)
        return
      }
      receive(bytes,time)
    }),signal)
    opened=true
    verify()
    signal.throwIfAborted()
    clearTimeout(expires)
    armed=true
    return verify
  } catch(e) {
    connection.abort()
    throw e
  }
}
