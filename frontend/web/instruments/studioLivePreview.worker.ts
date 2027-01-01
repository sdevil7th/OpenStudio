import {loadVoices} from './render'
import {starters} from './starters'
import type {Pattern} from './pattern'

// A full Rise and Release preview can exceed 900,000 frames.
// Keep it off the UI thread and share a single local voice instance.
type Strike=Pick<Pattern,'voice'|'studio'|'synth'|'acoustic'> & {starter:string;pitch:number;velocity:number}
const worker=self as unknown as {
  onmessage:(event:MessageEvent<Strike>)=>void
  postMessage(data:Float32Array[]|string,transfer?:Transferable[]):void
}
let bank:ReturnType<typeof loadVoices>|undefined
worker.onmessage=async({data:{starter,pitch,velocity,studio,voice,synth,acoustic}})=>{
  try {
    const voices=await (bank??=loadVoices())
    const planes=starters[starter]?.studio?voices.studioPreview(starter,pitch,velocity,studio):
      [voices.audition(voice,pitch,velocity,starter,synth,undefined,acoustic)]
    worker.postMessage(planes,planes.map(p=>p.buffer))
  } catch {
    bank=undefined
    worker.postMessage('Could not audition this instrument.')
  }
}
