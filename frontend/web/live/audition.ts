import { RATE, readFrames, type Clip, type Source, type Sound } from '../session'
import { InputMonitor, type MonitorSetup } from './monitor'
import { QUANTUM } from './nam'
import { vocalDelay } from './vocal'
import { previewNam, type PreviewFiles } from './namCheck'
import { awaitRoute, currentOutput, OutputUnavailable, resumeOutput } from './output'

// Audition only the selected dry source. No recording device, live session,
// inserts, undo history or journal are involved. Both buttons read this span.
export interface Passage { clip:Clip; source:Source; cursor:number }
export const passageLimit=RATE*4
export function passageWindow({clip,cursor}:Passage) {
  const at=cursor>=clip.start && cursor<clip.start+clip.length?cursor-clip.start:0
  return {offset:clip.offset+at,count:Math.min(clip.length-at,passageLimit)}
}

// Use the same mono/stereo channel processors and 128-frame cabinet boundary
// as the worklet. Yield between short batches even for expensive amp models.
export async function renderMonitor(source:Sound,setup:MonitorSetup,signal:AbortSignal,timing:'live'|'passage'='live') {
  signal.throwIfAborted()
  const count=source[0]?.length
  if(!count || count>passageLimit || source.length>2 || source.some(plane=>plane.length!==count))
    throw Error('Choose a short mono or stereo passage.')
  // Keep the live timing contract for monitoring tests. A bounded clip
  // comparison instead flushes the vocal delay with zeros and crops its lead.
  // Never read samples outside the selected source interval.
  const latency=timing==='passage' && setup.tuning?vocalDelay:0
  const rendered:Sound=[]
  for(const plane of source) {
    const processor=new InputMonitor(setup)
    const pcm=new Float32Array(count)
    const input=new Float32Array(QUANTUM),output=new Float32Array(QUANTUM)
    let started=performance.now()
    for(let at=0;at<count+latency;at+=QUANTUM) {
      const n=Math.min(count+latency-at,QUANTUM)
      if(at+QUANTUM>count) input.fill(0)
      if(at<count) input.set(plane.subarray(at,at+n))
      output.fill(0)
      if(!processor.mix(input,output,undefined,n)) throw Error('Monitor preview was muted. Check the selected effects.')
      const skip=Math.max(0,latency-at)
      if(skip<n) pcm.set(output.subarray(skip,n),at+skip-latency)
      if(performance.now()-started>6) {
        await new Promise(resolve=>setTimeout(resolve,0))
        signal.throwIfAborted()
        started=performance.now()
      }
    }
    for(let i=0;i<Math.min(count,480);i++) {
      // The original live fade was spent on the cropped silent lead.
      if(latency)pcm[i]*=(i+1)/480
      pcm[count-1-i]*=i/480
    }
    rendered.push(pcm)
  }
  return rendered
}

export async function audition(passage:Passage,stereo:boolean,setup:MonitorSetup,signal:AbortSignal,offline?:PreviewFiles) {
  signal.throwIfAborted()
  const context=new AudioContext({sampleRate:RATE})
  let player:AudioBufferSourceNode|undefined
  let check:ReturnType<typeof setInterval>|undefined
  const stop=()=>{player?.disconnect();void context.close().catch(()=>{})}
  const interruption=new AbortController()
  const changed=()=>interruption.abort(currentOutput(context)
    ? Error('Check your headphones and try again.') : new OutputUnavailable())
  const cancel=()=>interruption.abort(signal.reason)
  signal.addEventListener('abort',cancel,{once:true})
  interruption.signal.addEventListener('abort',stop,{once:true})
  function routeChanged(){if(!currentOutput(context)) changed()}
  function interrupted(){if(context.state!=='running') changed()}
  try {
    await awaitRoute(resumeOutput(context),interruption.signal)
    context.addEventListener('sinkchange',routeChanged)
    context.addEventListener('statechange',interrupted)
    if(context.sampleRate!==RATE || document.hidden) throw Error('A foreground 48 kHz audio route is required.')
    const {offset,count}=passageWindow(passage)
    const source=await awaitRoute(readFrames(passage.source,offset,count),interruption.signal)
    const selected=offline?[await previewNam(offline,source[0],interruption.signal)]:stereo?source:[source[0]]
    const planes=await renderMonitor(selected,setup,interruption.signal,'passage')
    interruption.signal.throwIfAborted()
    if(!currentOutput(context)) throw new OutputUnavailable()
    if(context.state!=='running' || document.hidden) throw Error('Check your headphones and try again.')
    const buffer=context.createBuffer(planes.length,count,RATE)
    planes.forEach((plane,i)=>buffer.getChannelData(i).set(plane))
    player=context.createBufferSource()
    player.buffer=buffer
    player.connect(context.destination)
    const done=new Promise<void>(resolve=>{player!.onended=()=>resolve()})
    // A browser can change sinkId without raising sinkchange. Never let
    // the remaining vocal comparison run on a known fallback device.
    check=setInterval(()=>{
      if(document.hidden||!currentOutput(context)||context.state!=='running')changed()
    },100)
    player.start()
    await awaitRoute(done,interruption.signal)
    if(document.hidden||!currentOutput(context)||context.state!=='running')changed()
    interruption.signal.throwIfAborted()
  } finally {
    clearInterval(check)
    signal.removeEventListener('abort',cancel)
    context.removeEventListener('sinkchange',routeChanged)
    context.removeEventListener('statechange',interrupted)
    if(!interruption.signal.aborted) stop()
  }
}
