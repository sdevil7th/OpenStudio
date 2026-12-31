// Live window only. IDs and labels never enter the project, sync, history,
// local storage or logs. Do not acquire a mic just to discover speakers.
export type OutputChoice={id:string;label:string}
type SelectableContext=AudioContext & {sinkId?:unknown;setSinkId?(id:string):Promise<void>}
type DevicePicker=MediaDevices & {selectAudioOutput?():Promise<MediaDeviceInfo>}
let choice:OutputChoice|undefined
const routes=new WeakMap<AudioContext,OutputChoice>()
// A system-default context can reroute headphones to speakers while sinkId
// remains empty. Retire that context on the first explicit change signal.
const defaults=new WeakSet<AudioContext>()
const retired=new WeakSet<AudioContext>()
export const selectedOutput=()=>choice
export function outputSupported() {
  return typeof AudioContext!=='undefined' && typeof (AudioContext.prototype as SelectableContext).setSinkId==='function'
}
export function hasOutputPicker() {
  return typeof (navigator.mediaDevices as DevicePicker|undefined)?.selectAudioOutput==='function'
}
export async function pickOutput() {
  const devices=navigator.mediaDevices as DevicePicker
  if(!devices?.selectAudioOutput) throw Error('Use the system sound settings to change output.')
  const device=await devices.selectAudioOutput()
  if(device.kind!=='audiooutput' || !device.deviceId) throw Error('No selectable output was returned.')
  return device.deviceId==='default'?undefined:{id:device.deviceId,label:device.label||'Selected output'}
}

// Browser permission prompts and driver calls do not accept AbortSignal.
// Detach the editor immediately and consume any late settlement.
export function awaitRoute<T>(task:Promise<T>,signal:AbortSignal):Promise<T> {
  return new Promise((resolve,reject)=>{
    const abort=()=>reject(signal.reason)
    signal.addEventListener('abort',abort,{once:true})
    if(signal.aborted) abort()
    task.then(resolve,reject).finally(()=>signal.removeEventListener('abort',abort))
  })
}

// Distinguish a missing/unconfirmed sink from a cancelled action or a
// blocked AudioContext.resume(). Only the former invalidates route evidence.
export class OutputUnavailable extends Error {
  constructor(){super('Selected output unavailable. Reconnect it or choose System default in Input monitoring & latency.')}
}
async function attach(ctx:SelectableContext,target:OutputChoice) {
  if(!ctx.setSinkId || !target.id) throw new OutputUnavailable()
  try { await ctx.setSinkId(target.id) }
  catch { throw new OutputUnavailable() }
  if(ctx.sinkId!==target.id) throw new OutputUnavailable()
}

// Verify the browser accepted the route using a silent throwaway context.
// Cancellation, unplug or permission denial keeps the previous choice.
export async function selectOutput(target:OutputChoice|undefined,signal:AbortSignal) {
  signal.throwIfAborted()
  if(target) {
    const context=new AudioContext({sampleRate:48000,latencyHint:'interactive'})
    const end=()=>{void context.close().catch(()=>{})}
    signal.addEventListener('abort',end,{once:true})
    // The system picker has already returned. A hung driver must not lock
    // Input Settings, or commit a late change after the user has retried.
    let timer:ReturnType<typeof setTimeout>|undefined
    try {
      const timeout=new Promise<never>((_,reject)=>{
        timer=setTimeout(()=>reject(Error('Output check timed out. Check the device and try again.')),5000)
      })
      await awaitRoute(Promise.race([attach(context,target),timeout]),signal)
    } finally {
      clearTimeout(timer)
      signal.removeEventListener('abort',end)
      if(!signal.aborted) end()
    }
    signal.throwIfAborted()
  }
  choice=target
}

export function currentOutput(ctx:SelectableContext) {
  if(routes.get(ctx)!==choice || retired.has(ctx)) return false
  const sink=ctx.sinkId
  return choice ? sink===choice.id : sink===undefined || sink==='' || sink==='default'
}

// A cached context can lose its sink between runs, without devicechange.
// Switching outputs in Studio already resets the route and monitor approval.
export function lostOutput(ctx:SelectableContext) {
  return routes.get(ctx)===choice && !currentOutput(ctx)
}

// Invoke resume in the original user gesture. Callers wait for BOTH promises
// before connecting any signal. A requested sink must never fall back silently.
export async function resumeOutput(ctx:SelectableContext) {
  if(retired.has(ctx))throw new OutputUnavailable()
  const target=choice
  if(!target && !defaults.has(ctx)) {
    defaults.add(ctx)
    ctx.addEventListener('sinkchange',()=>{
      retired.add(ctx)
      if(ctx.state!=='closed') void ctx.close().catch(()=>{})
    },{once:true})
  }
  const running=ctx.state==='running'?Promise.resolve():ctx.resume()
  if(!target || routes.has(ctx)) {
    await running
  } else {
    await Promise.all([running,attach(ctx,target)])
    if(target!==choice || ctx.sinkId!==target.id) throw new OutputUnavailable()
    if(!routes.has(ctx)) {
      routes.set(ctx,target)
      ctx.addEventListener('sinkchange',()=>{
        // setSinkId can acknowledge asynchronously. Retire only on a
        // mismatch and stay retired while the driver is still closing.
        if(ctx.sinkId===target.id || retired.has(ctx))return
        retired.add(ctx)
        if(ctx.state!=='closed') void ctx.close().catch(()=>{})
      })
    }
  }
  if(!currentOutput(ctx)) throw new OutputUnavailable()
}
