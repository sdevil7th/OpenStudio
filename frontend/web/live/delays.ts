import { baseFrames,processingOff,sameFormat,type CaptureFormat } from './captureFormat'
import { defaultPatch, deviceShift, matchesShift, resetShift, type InputRoute } from './input'
import { validMeasurement, type Measurement } from './measure'

export interface Calibration extends Measurement {
  format?:CaptureFormat
  baseSamples?:number
  measuredAt:number
  route:string
  inputGroup?:string
  inputLabel?:string
  channels?:number
  rate:number
  inputRate?:number
  output?:string
  device?:string
  resolvedDevice?:string
}

export function calibrationRoute(route:InputRoute) {
  const {width,left,right,extra}=route.patch??defaultPatch
  return JSON.stringify([48000,!!route.safe,!!route.requireUnprocessed,route.mode,!!route.separate,width,left,right,extra])
}

export function validCalibration(reading:Calibration,route:InputRoute,output?:string) {
  return reading.rate===48000 && reading.output===output && reading.device===route.device &&
    (!route.device || reading.resolvedDevice===route.device) && reading.route===calibrationRoute(route) &&
    Number.isSafeInteger(reading.measuredAt) && reading.measuredAt>0 && reading.measuredAt<=Date.now() &&
    validMeasurement(reading) &&
    (!route.requireUnprocessed || processingOff(reading.format)) &&
    (reading.baseSamples===undefined || Number.isSafeInteger(reading.baseSamples) && reading.baseSamples>=0) &&
    (route.mode==='mono' ? reading.channels===undefined || Number.isInteger(reading.channels) && reading.channels>0 :
      reading.channels===(route.patch?.width??defaultPatch.width)) &&
    (reading.inputRate===undefined || Number.isInteger(reading.inputRate) && reading.inputRate>=8000 && reading.inputRate<=384000)
}

function measured(route:InputRoute,calibration:Calibration):InputRoute {
  const clean=resetShift(route)
  return {...clean,correction:{...clean,ms:Math.round(calibration.samples/48),calibration}}
}

// No persistence of routing IDs. Only remember measurements for two explicit,
// confirmed devices. A system default can silently follow another interface.
function key(route:InputRoute,output?:string) {
  if(!route.device || !output || ['default','communications'].includes(route.device) ||
    ['default','communications'].includes(output)) return
  return JSON.stringify([route.device,output,calibrationRoute(route)])
}

export function reusableCalibration(reading:Calibration,route:InputRoute) {
  return !!(key(route,reading.output) && reading.inputRate && validCalibration(reading,route,reading.output))
}

export class DelayProfiles {
  private saved=new Map<string,Calibration>()
  apply(route:InputRoute,reading:Calibration,output?:string) {
    if(!validCalibration(reading,route,output)) throw Error('Recording route changed. Measure again.')
    const id=key(route,output)
    if(id) this.saved.delete(id)
    if(id && reading.inputRate) {
      if(this.saved.size>=16) this.saved.delete(this.saved.keys().next().value!)
      this.saved.set(id,reading)
    }
    return measured(route,reading)
  }
  restore(route:InputRoute,output?:string) {
    const id=key(route,output)
    const reading=id && this.saved.get(id)
    return reading && validCalibration(reading,route,output)?measured(route,reading):resetShift(route)
  }
  forget(route:InputRoute,output?:string) {
    const id=key(route,output)
    if(id) this.saved.delete(id)
  }
  clear() {this.saved.clear()}
}

// Round only the manual milliseconds field. Punch placement and external clock
// compensation retain every sample of the measured median.
export function delayFrames(route?:InputRoute,output?:string) {
  const reading=route?.correction?.calibration
  const ms=deviceShift(route)
  if(!reading || !route) return ms*48
  if(!matchesShift(route) || !validCalibration(reading,route,output) || ms!==Math.round(reading.samples/48))
    throw Error('Recording route changed. Measure again.')
  return reading.samples
}

export function verifyRate(route:InputRoute|undefined,track:MediaStreamTrack,ctx?:Pick<AudioContext,'sampleRate'|'baseLatency'>) {
  const reading=route?.correction?.calibration
  const current=track.getSettings?.()
  // A silent input-only meter uses the system sink, so it checks only
  // the capture side. Actual takes also compare the routed context.
  if(reading && ctx && reading.baseSamples!==baseFrames(ctx))
    throw Error('Browser audio latency changed. Measure recording delay again.')
  if(route?.requireUnprocessed && !processingOff(current))
    throw Error('The browser could not confirm that input processing is off.')
  if(reading && !sameFormat(reading.format,current))
    throw Error('Input processing or bit depth changed. Measure recording delay again.')
  if(reading && (current?.sampleRate!==reading.inputRate || current?.channelCount!==reading.channels ||
      current?.groupId!==reading.inputGroup || current?.deviceId!==reading.resolvedDevice ||
      reading.inputLabel!==undefined && reading.inputLabel!==track.label)) throw Error('Input rate or device changed. Measure recording delay again.')
}
