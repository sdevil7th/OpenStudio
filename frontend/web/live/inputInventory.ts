import {microphone,releaseInput} from './input'
import {awaitRoute} from './output'

class DiscoveryTimeout extends Error {}

// The OS may never settle a device scan. A timeout is not a request for
// permission, and a late result must not replace a newer route.
export async function scanDevices(signal:AbortSignal,kind:'Input'|'Output'){
  signal.throwIfAborted()
  let timer:ReturnType<typeof setTimeout>|undefined
  try {
    const timeout=new Promise<never>((_,reject)=>{
      timer=setTimeout(()=>reject(new DiscoveryTimeout(kind+' discovery timed out. Check the audio device and try again.')),5000)
    })
    return await awaitRoute(Promise.race([navigator.mediaDevices.enumerateDevices(),timeout]),signal)
  } finally {
    clearTimeout(timer)
  }
}

// An existing grant can expose a usable picker without ever opening the
// system microphone. Default/communications aliases alone are not a picker.
export async function inputInventory(signal:AbortSignal,selected?:string):Promise<MediaDeviceInfo[]> {
  let listed:MediaDeviceInfo[]|undefined
  try {
    listed=await scanDevices(signal,'Input')
  } catch (error) {
    if(error instanceof DiscoveryTimeout)throw error
    // Some engines only permit enumeration once a stream is active.
  }
  signal.throwIfAborted()
  const inputs=listed?.filter(d=>d.kind==='audioinput'&&d.deviceId)
  if(listed&&inputs?.some(d=>d.deviceId!=='default'&&d.deviceId!=='communications'&&d.label?.trim()))
    return listed

  // A stale selection must not prevent a fresh permission request. If the
  // browser still exposes that ID, prefer it over an unrelated microphone.
  const device=inputs?.find(d=>d.deviceId===selected)?.deviceId
  const stream=await microphone(signal,{mode:'mono',device})
  try {
    return await scanDevices(signal,'Input')
  } finally {
    releaseInput(stream)
  }
}
