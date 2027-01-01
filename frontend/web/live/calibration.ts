import {OutputUnavailable, currentOutput, resumeOutput, selectedOutput, awaitRoute} from './output'
import probeURL from './probe.ts?worker&url'
import {baseFrames,captureFormat} from './captureFormat'
import {type InputRoute, inputPin, microphone, releaseInput} from './input'
import {calibrationRoute, type Calibration, validCalibration} from './delays'
import type {Measurement} from './measure'
import {watchInputStream} from './routeStatus'
import {NativeInputError,privateAndroid,protectCapture} from '../nativeInput/guard'

export class CalibrationRouteChanged extends Error {}

export function calibrationUnavailable() {
  // WebView sink IDs cannot be matched to Android audio port IDs.
  if(privateAndroid()&&selectedOutput())return 'Select System default and check Android’s wired media output before measuring. Or use manual delay.'
  if (!navigator.mediaDevices?.getUserMedia) return 'Microphone access is unavailable. Use HTTPS and allow microphone access.'
  if (typeof AudioContext==='undefined' || typeof AudioWorkletNode==='undefined' || typeof Worker==='undefined')
    return 'This device cannot run the local loopback test. Use manual delay instead.'
}

export async function calibrate(signal: AbortSignal, input:InputRoute={mode:'mono'}):Promise<Calibration> {
  signal.throwIfAborted()
  const unavailable=calibrationUnavailable()
  if(unavailable)throw Error(unavailable)
  const output=selectedOutput()?.id
  const route=calibrationRoute(input)
  const ctx=new AudioContext({sampleRate:48000,latencyHint:input.safe?'playback':'interactive'})
  const cancel=new AbortController()
  let mic:MediaStream|undefined, node:AudioWorkletNode|undefined
  let lease:ReturnType<typeof watchInputStream>|undefined,routeCheck:number|undefined
  let release:(()=>void)|undefined,worker:Worker|undefined
  const stop=()=>cancel.abort(Error('Measurement stopped. Keep Studio in front and try again.'))
  const changed=()=>cancel.abort(new CalibrationRouteChanged('Audio route changed during measurement. Check both devices and measure again.'))
  const sink=()=>{if(!output || !currentOutput(ctx))changed()}
  const interrupted=()=>{if(document.hidden || ctx.state!=='running')stop()}
  const timeout=window.setTimeout(()=>cancel.abort(Error('Measurement timed out. Check the line input and try again.')),20000)
  signal.addEventListener('abort',stop)
  window.addEventListener('pagehide',stop)
  document.addEventListener('visibilitychange',interrupted)
  navigator.mediaDevices.addEventListener('devicechange',changed)
  try {
    await awaitRoute(resumeOutput(ctx),cancel.signal)
    ctx.addEventListener('statechange',interrupted)
    ctx.addEventListener('sinkchange',sink)
    if (ctx.sampleRate!==48000 || document.hidden || !ctx.audioWorklet)
      throw Error('A foreground 48 kHz audio worklet is required. Use manual delay on this device.')
    await awaitRoute(ctx.audioWorklet.addModule(probeURL),cancel.signal)
    mic=await microphone(cancel.signal,input)
    cancel.signal.throwIfAborted()
    const track=mic.getAudioTracks()[0]
    lease=watchInputStream(mic,track,changed,ctx)
    // The next burst requires a live Android grant even when the main
    // thread is blocked and cannot immediately disconnect the worklet.
    let validThrough:number|undefined
    const loopback=()=>{
      validThrough=Math.floor(ctx.currentTime*48000)+19200
      node?.port.postMessage(validThrough)
    }
    release=await protectCapture({loopback},cancel.signal,(_,error)=>cancel.abort(error))
    if(!lease.valid() || !currentOutput(ctx))changed()
    cancel.signal.throwIfAborted()
    // A system route can move without devicechange or sinkchange. Check
    // throughout the three pulses, including the gaps between them.
    routeCheck=window.setInterval(()=>{
      if(!lease?.valid()||!currentOutput(ctx))changed()
    },100)
    const baseSamples=baseFrames(ctx)
    // Keep the full interface width visible to the probe. A splitter
    // silently pads a missing pin and can hide a different graph width.
    const width=input.mode==='mono'?1:input.patch?.width??2
    const pin=input.mode==='mono'?1:inputPin(input)
    const worklet=node=new AudioWorkletNode(ctx,'wired-probe',{
      processorOptions:{width,pin,...(validThrough!==undefined && {validThrough})},
      channelCount:width,channelCountMode:input.mode==='mono'?'explicit':'max',outputChannelCount:[1],
    })
    const captured=new Promise<Float32Array>((resolve,reject)=>{
      worklet.onprocessorerror=()=>reject(Error('Measurement failed.'))
      worklet.port.onmessageerror=()=>reject(Error('Incomplete loopback signal.'))
      worklet.port.onmessage=e=>{
        if(!lease?.valid()||!currentOutput(ctx)||e.data==='input-lost')changed()
        else if(e.data==='expired')reject(new NativeInputError('timeout'))
        else if(e.data==='clipped')reject(Error('Loopback clipped. Lower the input or output level and measure again.'))
        else if(e.data instanceof Float32Array)resolve(e.data)
        else reject(Error('Incomplete loopback signal.'))
      }
      ctx.createMediaStreamSource(mic!).connect(worklet)
      worklet.connect(ctx.destination)
    })
    const data=await awaitRoute(captured,cancel.signal)
    if(!lease.valid() || !currentOutput(ctx))changed()
    cancel.signal.throwIfAborted()
    const settings=lease.settings
    const inputLabel=track.label
    const measuredAt=Date.now()
    clearInterval(routeCheck)
    release()
    lease.close()
    worklet.disconnect()
    // Correlation evaluates more than 36 million products. Release the mic
    // first and keep analysis cancellable, away from UI and audio callbacks.
    const task=worker=new Worker(new URL('./measure.worker.ts',import.meta.url),{type:'module'})
    const result=await awaitRoute(new Promise<Measurement>((resolve,reject)=>{
      task.onerror=task.onmessageerror=()=>reject(Error('Measurement analysis failed.'))
      task.onmessage=({data})=>data?.error?reject(Error(data.error)):resolve(data)
      task.postMessage(data,[data.buffer])
    }),cancel.signal)
    if(!currentOutput(ctx) || baseFrames(ctx)!==baseSamples)changed()
    cancel.signal.throwIfAborted()
    const reading={...result,measuredAt,route,baseSamples,format:captureFormat(settings),rate:ctx.sampleRate,inputRate:settings?.sampleRate,
      inputLabel,inputGroup:settings?.groupId,channels:settings?.channelCount,resolvedDevice:settings?.deviceId,
      output,device:input.device}
    if(!validCalibration(reading,input,selectedOutput()?.id)) throw Error('Could not verify this measurement. Measure again.')
    return reading
  } catch(error) {
    if(error instanceof OutputUnavailable)throw new CalibrationRouteChanged(error.message)
    if(error instanceof NativeInputError && (error.reason==='route'||error.reason==='loopback-unavailable'))throw new CalibrationRouteChanged(error.message)
    throw error
  } finally {
    worker?.terminate()
    clearTimeout(timeout)
    clearInterval(routeCheck)
    signal.removeEventListener('abort',stop)
    window.removeEventListener('pagehide',stop)
    document.removeEventListener('visibilitychange',interrupted)
    navigator.mediaDevices.removeEventListener('devicechange',changed)
    ctx.removeEventListener('statechange',interrupted)
    ctx.removeEventListener('sinkchange',sink)
    release?.()
    lease?.close()
    node?.disconnect()
    node?.port.close()
    releaseInput(mic)
    void ctx.close().catch(()=>{})
  }
}
