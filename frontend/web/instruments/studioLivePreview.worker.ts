import {loadVoices} from './render'
import {starters} from './starters'
import type {StudioSettings} from './pattern'

// A full Rise and Release preview can exceed 900,000 frames.
// Keep it off the UI thread and share a single local voice instance.
type Strike={starter:string;pitch:number;velocity:number;studio?:StudioSettings}
const worker=self as unknown as {
  onmessage:(event:MessageEvent<Strike>)=>void
  postMessage(data:Float32Array|string,transfer?:Transferable[]):void
}
let bank:ReturnType<typeof loadVoices>|undefined
worker.onmessage=async({data:{starter,pitch,velocity,studio}})=>{
  try {
    const voices=await (bank??=loadVoices())
    const samples=voices.audition(starters[starter].voice,pitch,velocity,starter,undefined,undefined,undefined,studio)
    worker.postMessage(samples,[samples.buffer])
  } catch {
    bank=undefined
    worker.postMessage('Could not audition this instrument.')
  }
}
