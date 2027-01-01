import {NativeInputError,protectCapture} from '../nativeInput/guard'
import {verifyRate} from './delays'
import {inputPin,microphone,releaseInput,patchPins,type InputRoute} from './input'
import {awaitRoute} from './output'
import {watchInputStream,routeStatus} from './routeStatus'
import url from './pinProbe.ts?worker&url'

export class InputRouteChanged extends Error {}
export interface PinLevels {label:string; format:string; pins:number[]; peaks:Float32Array}
export async function checkPins(input:InputRoute,signal:AbortSignal,report:(levels:PinLevels)=>void){
  signal.throwIfAborted()
  if(!navigator.mediaDevices?.getUserMedia || document.hidden)
    throw Error('Keep Studio visible and allow microphone access to check inputs.')
  const width=input.mode==='mono'?1:input.patch?.width??2
  const pins=input.mode==='mono'?[1]:input.mode==='stereo'?patchPins(input.patch):[inputPin(input)]
  const ctx=new AudioContext({sampleRate:48000,latencyHint:input.safe?'playback':'interactive'})
  const ctrl=new AbortController()
  const cancel=()=>ctrl.abort(signal.reason)
  const fail=(message:string)=>ctrl.abort(Error(message))
  const changed=()=>ctrl.abort(new InputRouteChanged('The audio route changed. Recheck your input and channel assignments.'))
  const hidden=()=>{if(document.hidden) changed()}
  const paused=()=>{if(ctx.state!=='running') changed()}
  const deadline=window.setTimeout(()=>fail('Input check timed out. Check microphone access.'),20000)
  let mic:MediaStream|undefined, probe:AudioWorkletNode|undefined, source:MediaStreamAudioSourceNode|undefined
  let lease:ReturnType<typeof watchInputStream>|undefined
  let release:(()=>void)|undefined, check:number|undefined, duration:number|undefined
  signal.addEventListener('abort',cancel)
  document.addEventListener('visibilitychange',hidden)
  window.addEventListener('pagehide',changed)
  navigator.mediaDevices.addEventListener('devicechange',changed)
  try{
    await awaitRoute(ctx.resume(),ctrl.signal)
    if(ctx.sampleRate!==48000 || !ctx.audioWorklet) throw Error('This input check needs a 48 kHz audio worklet.')
    ctx.addEventListener('statechange',paused)
    await awaitRoute(ctx.audioWorklet.addModule(url),ctrl.signal)
    mic=await microphone(ctrl.signal,input)
    ctrl.signal.throwIfAborted()
    const track=mic.getAudioTracks()[0]
    lease=watchInputStream(mic,track,changed)
    try {verifyRate(input,track)}
    catch(error) {throw new InputRouteChanged(error instanceof Error ? error.message : 'Input changed. Check the recording device.')}
    const {valid}=lease
    release=await protectCapture(false,ctrl.signal,(message,error)=>error.reason==='route'?changed():fail(message))
    ctrl.signal.throwIfAborted()
    if(!valid() || document.hidden) throw new InputRouteChanged('Input is unavailable. Recheck the selected route.')
    const {input:label,format}=routeStatus(ctx.sampleRate,undefined,undefined,input,track,ctx)
    source=ctx.createMediaStreamSource(mic)
    // Zero outputs is intentional. No gain, monitoring, sink or speaker path.
    const node=probe=new AudioWorkletNode(ctx,'studio-input-check',{
      numberOfInputs:1,numberOfOutputs:0,channelCount:width,
      channelCountMode:input.mode==='mono'?'explicit':'max',processorOptions:{width,pins},
    })
    await awaitRoute(new Promise<void>(resolve=>{
      let last=performance.now()
      node.onprocessorerror=()=>fail('Input check stopped. Check the selected channels.')
      node.port.onmessageerror=()=>fail('Input meter stopped responding. Try again.')
      node.port.onmessage=({data})=>{
        if(ctrl.signal.aborted) return
        if(!valid() || data==='input-lost') return changed()
        if(!(data instanceof Float32Array) || data.length!==pins.length ||
            data.some(v=>!Number.isFinite(v)||v<0)) return fail('Invalid meter reading. Check the selected channels and retry.')
        last=performance.now()
        report({pins,peaks:data,label:label!,format:format!})
      }
      check=window.setInterval(()=>{
        if(!valid()) changed()
        else if(performance.now()-last>2500) fail('Input meter stopped responding. Try again.')
      },250)
      duration=window.setTimeout(resolve,10000)
      clearTimeout(deadline)
      source!.connect(node)
    }),ctrl.signal)
    if(!valid()) changed()
    ctrl.signal.throwIfAborted()
  }catch(error){
    if(error instanceof NativeInputError && error.reason==='route') throw new InputRouteChanged(error.message)
    throw error
  }finally{
    clearInterval(check)
    clearTimeout(deadline)
    clearTimeout(duration)
    signal.removeEventListener('abort',cancel)
    document.removeEventListener('visibilitychange',hidden)
    window.removeEventListener('pagehide',changed)
    navigator.mediaDevices.removeEventListener('devicechange',changed)
    ctx.removeEventListener('statechange',paused)
    lease?.close()
    releaseInput(mic)
    probe?.port.close()
    source?.disconnect()
    release?.()
    void ctx.close().catch(()=>{})
  }
}
