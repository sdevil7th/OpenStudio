import {microphone,releaseInput} from './input'
import {awaitRoute} from './output'

// An existing grant can expose a usable picker without ever opening the
// system microphone. Default/communications aliases alone are not a picker.
export async function inputInventory(signal:AbortSignal,selected?:string):Promise<MediaDeviceInfo[]> {
  signal.throwIfAborted()
  const discover=()=>awaitRoute(navigator.mediaDevices.enumerateDevices(),signal)
  let listed:MediaDeviceInfo[]|undefined
  try {
    listed=await discover()
  } catch {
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
  let timer:ReturnType<typeof setTimeout>|undefined
  try {
    signal.throwIfAborted()
    // Some platforms can leave enumeration pending behind an OS dialog.
    // Bound our live permission stream, independently of manual cancellation.
    const timeout=new Promise<never>((_,reject)=>{
      timer=setTimeout(()=>reject(Error('Input discovery timed out. Check the audio device and try again.')),5000)
    })
    return await awaitRoute(Promise.race([navigator.mediaDevices.enumerateDevices(),timeout]),signal)
  } finally {
    clearTimeout(timer)
    releaseInput(stream)
  }
}
