// Browser reports are deliberately small. Do not store a track, device ID or
// the full settings dictionary in a rehearsal report or project settings.
export type CaptureFormat=Pick<MediaTrackSettings,'sampleSize'|'autoGainControl'|'echoCancellation'|'noiseSuppression'>

export function captureFormat(settings?:MediaTrackSettings):CaptureFormat {
  const {sampleSize,autoGainControl,echoCancellation,noiseSuppression}=settings??{}
  return {sampleSize,autoGainControl,echoCancellation,noiseSuppression}
}

export function sameFormat(a?:CaptureFormat,b?:CaptureFormat) {
  return a?.sampleSize===b?.sampleSize && a?.autoGainControl===b?.autoGainControl &&
    a?.echoCancellation===b?.echoCancellation && a?.noiseSuppression===b?.noiseSuppression
}

export function controlsAvailable() {
  try {
    const support=navigator.mediaDevices?.getSupportedConstraints?.()
    return !!(support?.echoCancellation && support.autoGainControl && support.noiseSuppression)
  } catch { return false }
}

export function processingOff(info?:CaptureFormat) {
  return info?.autoGainControl===false && info.echoCancellation===false && info.noiseSuppression===false
}
export function formatLabel(format:CaptureFormat) {
  const state=(value?:boolean)=>value===true?'on':value===false?'off':'unreported'
  const bits=format.sampleSize
  return (bits && Number.isInteger(bits) && bits>0 ? bits+'-bit input':'Input depth unreported')+
    ' · Auto gain '+state(format.autoGainControl)+' · Echo cancellation '+state(format.echoCancellation)+
    ' · Noise suppression '+state(format.noiseSuppression)
}

// Base latency belongs to this audio context. Quantize to one sample for
// profile checks. Output latency is an estimate that can fluctuate in place.
export function baseFrames(ctx:Pick<AudioContext,'sampleRate'|'baseLatency'>) {
  return Number.isFinite(ctx.baseLatency) && ctx.baseLatency>=0?Math.round(ctx.baseLatency*ctx.sampleRate):undefined
}

export function timingLabel(ctx:Pick<AudioContext,'baseLatency'>) {
  const ms=(value:number)=>Number.isFinite(value)&&value>=0?(value*1000).toFixed(1)+' ms':'unreported'
  // Reading outputLatency synchronously stalled Firefox 153 on macOS
  // before the microphone could be connected. Never probe it for status.
  return 'Browser base latency '+ms(ctx.baseLatency)
}
