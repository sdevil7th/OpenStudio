import {spaceBeforeWrite} from '../spaceBeforeWrite'
import {controlsAvailable,processingOff} from './captureFormat'

export type InputMode = 'mono' | 'left' | 'right' | 'stereo'
// Pins are one-based at the UI and journal boundary. The worklet converts
// them to array indices once when preparing the route.
export interface InputPatch { width:number; left:number; right:number; extra?:number[] }
export const defaultPatch:Readonly<InputPatch>={width:2,left:1,right:2}
export function patchPins(patch:InputPatch=defaultPatch) {
  return [patch.left,patch.right,...(patch.extra??[])]
}
export function checkPatch({width,left,right,extra}:InputPatch) {
  if(!Number.isInteger(width) || width<2 || width>8 || left===right ||
    !Number.isInteger(left) || left<1 || left>width ||
    !Number.isInteger(right) || right<1 || right>width) throw Error('Choose two different inputs on this interface.')
  if(extra) {
    const pins=[left,right,...extra]
    if(pins.length>width || new Set(pins).size!==pins.length || pins.some(i=>!Number.isInteger(i) || i<1 || i>width))
      throw Error('Choose each recording input only once on this interface.')
  }
}
// Keep the capture order explicit. Assigning a selected pin exchanges its
// slot with the target, preserving every other source, including extra pins.
export function assignPin(patch:InputPatch,index:number,pin:number):InputPatch {
  checkPatch(patch)
  const pins=patchPins(patch)
  if(!Number.isInteger(index) || index<0 || index>=pins.length) throw Error('Choose a recording channel.')
  const occupied=pins.indexOf(pin)
  if(occupied>=0) pins[occupied]=pins[index]
  pins[index]=pin
  const [left,right,...extra]=pins
  const next={width:patch.width,left,right,...(extra.length&&{extra})}
  checkPatch(next)
  return next
}

export interface InputRoute {
  patch?: InputPatch
  device?: string
  deviceLabel?:string
  mode: InputMode
  safe?:true
  requireUnprocessed?:true
  separate?: true
  // Live window only. The old global preference cannot identify its input
  // or output and must never trim another route's punch recording.
  correction?: { requireUnprocessed?:true; safe?:true; device?: string; mode: InputMode; separate?:true; patch?:InputPatch; ms: number; calibration?:import('./delays').Calibration }
}
export function inputPin(route:InputRoute) {
  const patch=route.patch??defaultPatch
  return route.mode==='right'?patch.right:patch.left
}
export function inputName(route:InputRoute) {
  const {left,right}=route.patch??defaultPatch
  if(route.mode==='stereo') return route.separate ? patchPins(route.patch).join(' + ')+' · Separate' : 'Stereo · '+left+' + '+right
  return route.mode==='mono'?inputs.mono:(route.mode==='left'?'Left':'Right')+' · input '+inputPin(route)
}
export const inputs = { mono: 'Mono', left: 'Left · input 1', right: 'Right · input 2', stereo: 'Stereo · 1 + 2' }
export const channelCount = (route?: InputRoute) => route?.mode === 'stereo' ? 2+(route.separate?route.patch?.extra?.length??0:0) : 1
export const takeSlots = (route?:InputRoute) => route?.separate?channelCount(route):1
const journalReserve=4*1024*1024
// Keep room for the journal and the final immutable copy until commit.
export function availableFrames(bytes: number, route?: InputRoute, space?: StorageEstimate, following=false) {
  // Following can consume up to 3.34 raw input frames per project frame.
  const reserve=following?4.6:2.2
  const usable = space?.quota !== undefined && space.usage !== undefined
    ? Math.min(bytes, Math.max(0, (space.quota - space.usage - journalReserve) / reserve)) : bytes
  return Math.floor(usable / (channelCount(route) * 4))
}

// The journal is already counted in usage. Leave the remaining copy budget
// intact if another tab or a shared device consumes space during a long take.
// Never queue estimates on the audio or journal path. Ignore late replies.
export function watchRecordingSpace(channels:number,committed:()=>number,stop:(warning:string)=>void) {
  if(!navigator.storage?.estimate) return
  const controller=new AbortController()
  const {signal}=controller
  let pending=false
  const cancel=()=>{
    clearInterval(timer)
    controller.abort()
  }
  const timer=window.setInterval(async()=>{
    if(pending || signal.aborted) return
    pending=true
    let warning:string|undefined
    try{
      const space=await spaceBeforeWrite('Recording stopped to protect the local copy.',signal)
      if(signal.aborted || space?.quota===undefined || space.usage===undefined) return
      const reserve=journalReserve+Math.ceil(committed()*channels*4*1.2)
      if(space.quota-space.usage<=reserve)
        warning='Storage running low. Recording stopped to keep room for the local copy.'
    }catch(error){
      if(!signal.aborted) warning=error instanceof Error?error.message:'Storage unavailable. Recording stopped.'
    }finally{pending=false}
    if(warning && !signal.aborted){
      cancel()
      stop(warning)
    }
  },1000)
  return cancel
}

export function resetShift({ device, deviceLabel, mode, separate, patch, safe, requireUnprocessed }: InputRoute): InputRoute {
  if(patch?.extra && (mode!=='stereo' || !separate || !patch.extra.length)) {
    patch={width:patch.width,left:patch.left,right:patch.right}
  }
  return { device, mode, ...(device && deviceLabel && {deviceLabel}), ...(safe&&{safe}), ...(requireUnprocessed&&{requireUnprocessed}), ...(patch && mode!=='mono' && {patch}), ...(mode==='stereo' && separate && {separate}) }
}

export function withShift(route: InputRoute, ms: number): InputRoute {
  if (!Number.isInteger(ms) || ms < 0 || ms > 500) throw Error('Use a delay of 0–500 ms.')
  return ms ? { ...route, correction: { ...resetShift(route), ms } } : resetShift(route)
}

export function matchesShift(route?:InputRoute) {
  const shift=route?.correction
  return shift && shift.requireUnprocessed===route.requireUnprocessed && shift.separate===route.separate && shift.safe===route.safe && shift.device === route.device && shift.mode === route.mode &&
    shift.patch?.width===route.patch?.width && shift.patch?.left===route.patch?.left && shift.patch?.right===route.patch?.right &&
    shift.patch?.extra?.join()===route.patch?.extra?.join() &&
    Number.isInteger(shift.ms) && shift.ms >= 0 && shift.ms <= 500
}

export function deviceShift(route?:InputRoute) {
  return matchesShift(route)?route!.correction!.ms:0
}

export function readyForInput(ctx: AudioContext, stream?: MediaStream) {
  if (ctx.state !== 'running') return false
  if (!stream) return true
  const track = stream.getAudioTracks()[0]
  return !!track && track.readyState === 'live' && track.enabled && !track.muted
}

export class InputUnavailable extends Error {}
const unconfirmed='The browser could not confirm that input processing is off. Check the device or turn off “Require browser processing off”.'

// Bind the track and settings at the instant getUserMedia is validated.
// A replacement between permission and the caller's next microtask must not
// become the baseline for a take or a new loopback measurement.
const approvedInputs=new WeakMap<MediaStream,{
  track:MediaStreamTrack;label:string;settings:MediaTrackSettings;released?:boolean
}>()
export const approvedInput=(stream:MediaStream)=>approvedInputs.get(stream)

// The lease can close before final input cleanup. Stop the approved track
// once per permission grant, even if the browser reports it live a bit longer.
export function stopApprovedInput(stream:MediaStream, fallback?:MediaStreamTrack) {
  const approved=approvedInput(stream)
  if (approved?.released) return
  const track=approved?.track??fallback
  if (track && track.readyState!=='ended') track.stop()
  if (approved) approved.released=true
}

// Removing a track from a stream does not release the microphone. An abort
// can arrive between permission and lease creation, or during device lookup.
// Release the originally approved input as well as any replacement tracks.
export function releaseInput(stream?:MediaStream) {
  if (!stream) return
  const approved=approvedInput(stream)?.track
  const current=stream.getTracks()
  stopApprovedInput(stream)
  for (const track of current) if (track!==approved && track.readyState!=='ended') track.stop()
}

// Permission prompts may outlive the editor action that caused them.
// Always close late streams. The UI can start another action in the meantime.
export function microphone(signal: AbortSignal, route: InputRoute = { mode:'mono' }): Promise<MediaStream> {
  signal.throwIfAborted()
  const patch=route.patch??defaultPatch
  if(route.mode!=='mono') checkPatch(patch)
  if(patch.extra?.length && (route.mode!=='stereo' || !route.separate))
    throw Error('Choose separate mono tracks for additional inputs.')
  if(route.requireUnprocessed && !controlsAvailable()) throw new InputUnavailable(unconfirmed)
  const off=route.requireUnprocessed?{exact:false}:false
  const request = navigator.mediaDevices.getUserMedia({ audio: {
    ...(route.device && { deviceId:{ exact:route.device } }),
    channelCount: route.mode === 'mono' ? 1 : { exact:patch.width },
    autoGainControl:off, echoCancellation:off, noiseSuppression:off,
  } })
  return new Promise<MediaStream>((resolve, reject) => {
    const abort = () => reject(signal.reason)
    signal.addEventListener('abort', abort, { once:true })
    request.then(stream => {
      signal.removeEventListener('abort', abort)
      if (signal.aborted) stream.getTracks().forEach(track => track.stop())
      else {
        try {
          const tracks=stream.getAudioTracks()
          if(tracks.length!==1) throw new InputUnavailable('Choose one recording interface with a shared sample clock.')
          const actual = tracks[0].getSettings?.()
          if (route.device && actual?.deviceId !== route.device)
            throw new InputUnavailable('The selected input is unavailable. Choose a different input.')
          if (route.mode !== 'mono' && actual?.channelCount !== patch.width)
            throw new InputUnavailable('This input did not confirm '+(patch.width===2?'two':patch.width)+' channels. Choose Mono or check the interface width.')
          if(route.requireUnprocessed && !processingOff(actual)) throw new InputUnavailable(unconfirmed)
          approvedInputs.set(stream,{track:tracks[0],label:tracks[0].label,settings:{...actual}})
          resolve(stream)
        } catch (error) {
          stream.getTracks().forEach(track => track.stop())
          reject(error)
        }
      }
    }, error => {
      signal.removeEventListener('abort', abort)
      if(error?.name==='OverconstrainedError' && route.requireUnprocessed &&
          ['autoGainControl','echoCancellation','noiseSuppression'].includes(error.constraint)) reject(new InputUnavailable(unconfirmed))
      else if(error?.name==='OverconstrainedError' && route.mode!=='mono' && error.constraint==='channelCount')
        reject(new InputUnavailable('The browser could not open '+patch.width+' channels. Choose a supported Interface channel count under Interface inputs or select Mono.'))
      else if(error?.name==='OverconstrainedError' || error?.name==='NotFoundError')
        reject(new InputUnavailable(route.mode==='mono'?'Check Recording input and reconnect the device.':
          'Could not open the selected input with '+patch.width+' channels. Check Recording input and Interface channel count under Interface inputs.'))
      else reject(error)
    })
  })
}

// Best effort only. A browser may revoke this on battery or visibility changes.
export function keepAwake(signal: AbortSignal) {
  if (!navigator.wakeLock || signal.aborted) return
  void navigator.wakeLock.request('screen').then(lock => {
    const release = () => { void lock.release().catch(() => {}) }
    if (signal.aborted) release()
    else signal.addEventListener('abort', release, { once:true })
  }).catch(() => {})
}
