import {baseFrames,captureFormat,formatLabel,sameFormat,timingLabel} from './captureFormat'
import { approvedInput, stopApprovedInput, InputUnavailable, inputName, type InputRoute } from './input'
import type { OutputChoice } from './output'
import type { outputs } from '../hardware/routing'

// Display only. No device IDs, project data, history or persistent preferences.
export interface RouteStatus { input?:string; output:string; rate:number; format?:string; timing?:string }
export function routeStatus(rate:number,output?:OutputChoice,patch?:ReturnType<typeof outputs>,
    input?:InputRoute,track?:MediaStreamTrack,ctx?:Pick<AudioContext,'baseLatency'>):RouteStatus {
  const additional=new Set<number>()
  if(patch) {
    for(const pins of [patch.left,patch.right]) for(const index of pins)
      if(index>=2) additional.add(index+1)
    const first=Math.abs(patch.click)*2
    if(first) { additional.add(first+1); additional.add(first+2) }
  }
  const cue=additional.size?' · Assigned '+[...additional].sort((a,b)=>a-b).join(', '):''
  const out=output?.label || 'System output (device unknown)'
  const status:RouteStatus={output:out+' · Main 1 + 2'+cue,rate}
  if(ctx) status.timing=timingLabel(ctx)
  if(track) {
    const settings=track.getSettings?.()
    if(ctx) status.format=formatLabel(captureFormat(settings))
    const label=track.label || (input?.device?'Selected input':'System input (device unknown)')
    const mode=input && input.mode!=='mono'?inputName(input):'Mono'
    const channels=settings?.channelCount
    const width=channels?' · '+channels+(channels===1?' channel':' channels'):''
    const sourceRate=settings?.sampleRate?' · '+settings.sampleRate+' Hz':''
    status.input=label+' · '+mode+width+sourceRate
  }
  return status
}

// Validate the browser's reported route periodically on the host thread.
// Some browsers change capture settings without emitting devicechange.
type CaptureClock=Pick<AudioContext,'baseLatency'|'sampleRate'>
export function observeInput(track:MediaStreamTrack,initial={...track.getSettings?.()},label=track.label,clock?:CaptureClock) {
  const rate=clock?.sampleRate,latency=clock && baseFrames(clock)
  return ()=>{
    try {
      const current=track.getSettings?.()
      return sameFormat(initial,current) && initial.channelCount===current?.channelCount && initial.sampleRate===current?.sampleRate &&
        initial.deviceId===current?.deviceId && initial.groupId===current?.groupId && label===track.label &&
        track.readyState==='live' && track.enabled && !track.muted &&
        (!clock || rate===clock.sampleRate && latency===baseFrames(clock))
    } catch {return false}
  }
}

// Bind to the actual track acquired for this take. Removing a track from a
// MediaStream need not end it, and a replacement can report the same settings.
export function watchInputStream(stream:MediaStream,track:MediaStreamTrack,changed:()=>void,clock?:CaptureClock) {
  const approved=approvedInput(stream)
  if(!track || approved && approved.track!==track) {
    stopApprovedInput(stream)
    throw new InputUnavailable('Input changed before startup. Check the device and try again.')
  }
  const settings=approved?.settings??{...track.getSettings?.()}
  const validTrack=observeInput(track,settings,approved?.label,clock)
  let closed=false,retired=false
  function lost() {
    if(!closed && !retired) {retired=true;changed()}
  }
  track.addEventListener('mute',lost)
  track.addEventListener('ended',lost)
  stream.addEventListener('addtrack',lost)
  stream.addEventListener('removetrack',lost)
  stream.addEventListener('inactive',lost)
  return {
    settings,
    valid() {
      if(closed || retired || !validTrack()) return false
      try {
        const tracks=stream.getAudioTracks()
        return stream.active!==false && tracks.length===1 && tracks[0]===track
      } catch { return false }
    },
    close() {
      if(closed)return
      closed=true
      track.removeEventListener('mute',lost)
      track.removeEventListener('ended',lost)
      stream.removeEventListener('addtrack',lost)
      stream.removeEventListener('removetrack',lost)
      stream.removeEventListener('inactive',lost)
      stopApprovedInput(stream,track)
    },
  }
}
