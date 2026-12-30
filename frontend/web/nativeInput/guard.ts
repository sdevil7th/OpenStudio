import {selectedOutput} from '../live/output'

interface GuardChannel {
  postMessage(command: string): void
  onmessage: ((event: MessageEvent<string>) => void) | null
}
declare global { interface Window { OpenStudioInput?: GuardChannel } }

let active = false

function warning(reason: string) {
  switch (reason) {
    case 'route': return 'Android audio route changed. Check the cable and try again.'
    case 'headphones': return monitoringOutputWarning()??'Android could not verify wired headphones. Select one wired headset for media, or turn off input monitoring.'
    case 'loopback-older': return 'Wired delay measurement needs Android 13 or newer to check the output. Use manual delay.'
    case 'loopback-unavailable': return 'Android could not verify a single wired or USB output for measurement. Check the loopback and media output or use manual delay.'
    case 'older': return 'This Android version cannot check the editor headphone route. Use Quick recorder for wired monitoring.'
    case 'hot': return 'Android reports a critical device temperature. Let the device cool before continuing.'
    case 'warm': return 'Android reports thermal throttling. Turn off input monitoring or let the device cool.'
    case 'memory': return 'Android reports low memory. Close other apps before recording.'
    case 'space': return 'Device storage is low. Free space before recording.'
    case 'unknown': return 'Android could not check available storage. Check device storage and try again.'
    case 'timeout': return 'Android recording checks stopped responding. Check the microphone and reopen Studio.'
    case 'inactive': return 'Studio lost focus. Check microphone permission and keep Studio in the foreground.'
    default: return 'Android could not confirm recording readiness. Reopen Studio and try again.'
  }
}

// Keep the machine-readable cause separate from translated user guidance.
// A storage/thermal interruption does not establish a changed audio route.
export class NativeInputError extends Error {
  constructor(readonly reason:string){super(warning(reason))}
}

// Use only the private main-frame channel installed in our offline APK. No
// labels, microphone data, app storage paths or model choices cross the bridge.
export const privateAndroid=()=>typeof window!=='undefined'&&location.origin==='https://appassets.androidplatform.net'
// Browser output IDs are opaque. Native route prediction describes the
// system media target only, never a separately selected WebView sink.
export function monitoringOutputWarning(){
  if(privateAndroid()&&selectedOutput())return 'Android cannot verify headphones for this selected output. Choose System default and check wired headphones, or record without monitoring.'
}

export async function protectCapture(monitor: boolean | {loopback:()=>void}, signal: AbortSignal,
    interrupt: (message: string, error:NativeInputError) => void): Promise<() => void> {
  signal.throwIfAborted()
  if (!privateAndroid())return () => {}
  if(monitor===true&&monitoringOutputWarning())throw new NativeInputError('headphones')
  const renew=typeof monitor==='object'?monitor.loopback:undefined
  const channel = window.OpenStudioInput
  if (!channel || active) throw Error(warning('busy'))
  const id = crypto.randomUUID() + ':'
  return new Promise<() => void>((resolve, reject) => {
    let started = false, released = false
    let timeout = window.setTimeout(() => stop('timeout'), 5000)
    function release() {
      if (released) return
      released = true
      window.clearTimeout(timeout)
      signal.removeEventListener('abort', abort)
      active = false
      try { channel!.onmessage = null } catch { /* Retired WebView. */ }
      try { channel!.postMessage(id + 'done') } catch { /* The Activity also expires grants on pause. */ }
    }
    function abort() {
      release()
      if (!started) reject(signal.reason)
    }
    function stop(reason: string) {
      if (released) return
      release()
      const error=new NativeInputError(reason)
      if (started) interrupt(error.message,error)
      else reject(error)
    }
    signal.addEventListener('abort', abort, { once: true })
    function receive({data}:MessageEvent<string>) {
      if (released || typeof data !== 'string' || !data.startsWith(id)) return
      const result = data.slice(id.length)
      if (result !== 'ok') return stop(result)
      if(monitor===true&&monitoringOutputWarning())return stop('headphones')
      // Android rechecks every 200 ms for loopback, 750 ms while
      // monitoring and 2 s for a dry input check or recording.
      try {renew?.()} catch {return stop('timeout')}
      // Losing all subsequent replies must not leave a permanent input lease.
      window.clearTimeout(timeout)
      timeout=window.setTimeout(()=>stop('timeout'),renew?500:8000)
      if (started) return
      started = true
      resolve(release)
    }
    active = true
    try {
      channel.onmessage=receive
      channel.postMessage(id + (renew?'loopback':monitor?'monitor':'dry'))
    } catch { stop('missing') }
  })
}
