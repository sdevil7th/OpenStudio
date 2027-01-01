import { MidiDiscoveryTimeout,requestWebMidi } from '../hardware/webMidi'
import { midiBridge, requestUsb, type ControllerPort, type PortList } from './androidMidi'
export type { ControllerPort }
import {isStudioKit,studioKitPitches} from './studioKit'
import { lanes, type Voice } from './pattern'

// As in StudioMidiRouting, Omni/Mono/Poly switches imply All Notes Off.
// Normalize only the instrument input. Thru, clock and MIDI learn share
// this port API and must still receive the original, unmodified bytes.
export function performanceMessage(data: Uint8Array | null) {
  if (data?.length === 3 && data[0] >> 4 === 11 && data[1] >= 124 && data[1] <= 127 && data[2] <= 127)
    return Uint8Array.of(data[0], 123, 0)
  return data
}

// Audition and step entry consume note attacks only. The armed recorder
// separately validates releases and its supported controllers.
export function noteOn(bytes: Uint8Array | null, voice: Voice, channel: number, starter?:string) {
  if (bytes?.length !== 3 || (bytes[0] & 0xf0) !== 0x90 ||
      (channel !== 0 && (bytes[0] & 15) + 1 !== channel)) return
  const pitch = bytes[1], velocity = bytes[2]
  if (!velocity || velocity > 127) return
  if (voice === 'drums') {
    if (!(isStudioKit(starter)?studioKitPitches:lanes).includes(pitch)) return
  } else if (pitch < 24 || pitch > 95) return
  return { pitch, velocity }
}

// Cap work from automated devices and feedback loops. A bounded rolling
// window accommodates chords without a queue of delayed edits.
export class NoteLimit {
  private events = new Float64Array(32).fill(-Infinity)
  private index = 0

  accept(time: number) {
    if (!Number.isFinite(time) || time - this.events[this.index] < 1000) return false
    this.events[this.index] = time
    this.index = (this.index + 1) % this.events.length
    return true
  }
}

export function inputSupported(){
  return window.isSecureContext && (!!midiBridge() || typeof navigator.requestMIDIAccess==='function')
}

export function requestInputs(signal?:AbortSignal,clockOnly=false):Promise<PortList> {
  const bridge=midiBridge()
  if(bridge && signal) return requestUsb(bridge,signal,clockOnly)
  return requestWebMidi(signal??new AbortController().signal)
}

// Enumeration can change when an unrelated device opens. Hold the exact
// selected object through reordering. A replacement with a reused ID needs
// a fresh, explicit Connect before it may deliver events.
export function watchInputs(access:PortList, signal:AbortSignal, active:()=>ControllerPort|undefined,
  refresh:(ports:ControllerPort[])=>void, lost:()=>void) {
  const changed=()=>{
    if (signal.aborted) return
    const next=Array.from(access.inputs.values()).filter(p=>p.state==='connected')
    const current=active()
    if (current && !next.includes(current)) lost()
    else refresh(next)
  }
  access.addEventListener('statechange',changed)
  signal.addEventListener('abort',()=>access.removeEventListener('statechange',changed),{once:true})
  changed()
}

export class InputInUse extends Error {
  constructor() { super('This MIDI input is already in use. Disconnect it from the other panel first.') }
}

export function inputFailure(reason:unknown) {
  if (reason instanceof InputInUse || reason instanceof MidiDiscoveryTimeout) return reason.message
  if (reason instanceof DOMException && ['NotAllowedError','SecurityError'].includes(reason.name))
    return 'MIDI access blocked. Allow MIDI in site permissions and try again, or use the on-screen controls.'
  return 'MIDI access unavailable. Check device permissions and reconnect, or use the on-screen controls.'
}

// Use the event's clock for performance recording, even if UI work delayed
// dispatch. Older hosts may report epoch milliseconds or zero instead.
export function messageTime(stamp:number,now:number,origin:number) {
  if (!Number.isFinite(stamp) || stamp<=0) return now
  const relative=stamp>=origin ? stamp-origin : stamp
  return relative>=0 && relative<=now+2 ? Math.min(relative,now) : now
}

// A cancelled open can settle after a new session selected the same MIDIInput.
const owners = new WeakMap<ControllerPort, AbortSignal>()
// Separate MIDIAccess requests may wrap the same hardware in different objects.
const leases = new Map<string,AbortSignal>()

export async function connectInput(port: ControllerPort, signal: AbortSignal,
  receive: (data: Uint8Array | null,time:number) => void) {
  signal.throwIfAborted()
  const previous = owners.get(port)
  if (previous && !previous.aborted || port.id && leases.has(port.id)) throw new InputInUse()
  owners.set(port, signal)
  const release=()=>{
    if (port.id && leases.get(port.id)===signal) leases.delete(port.id)
  }
  if (port.id) {
    leases.set(port.id,signal)
    signal.addEventListener('abort',release,{once:true})
  }
  const handle = (message: Event) => {
    const event=message as MIDIMessageEvent
    if (!signal.aborted && port.state === 'connected')
      receive(event.data,messageTime(event.timeStamp,performance.now(),performance.timeOrigin))
  }
  // The Android bridge can retire an input independently of its panel.
  // A replacement may reuse the same port ID before that panel unmounts.
  const disconnected = () => { if (port.state==='disconnected') close() }
  const close = () => {
    signal.removeEventListener('abort',release)
    signal.removeEventListener('abort',close)
    port.removeEventListener('statechange',disconnected)
    port.removeEventListener('midimessage', handle)
    release()
    if (owners.get(port) !== signal) return
    owners.delete(port)
    void port.close().catch(() => {})
  }
  try {
    await port.open()
    signal.throwIfAborted()
    if (port.state !== 'connected') throw Error('MIDI input disconnected.')
    port.addEventListener('midimessage', handle)
    port.addEventListener('statechange',disconnected)
    signal.addEventListener('abort', close, { once: true })
  } catch (reason) {
    close()
    throw reason
  }
}
