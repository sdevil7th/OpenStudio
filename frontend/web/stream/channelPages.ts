import type { Snapshot } from '../library'
import { validate } from '../session'
import { PAGE_FRAMES, type Page } from './reader'
import { PageMixer } from './render'
import { projectFrame, checkSpan, type Span } from './range'

// Keep all channels available for solo/unmute, even at a zero bus or master
// setting. The worker bakes only clip settings. The worklet reads track automation.
// Each direction uses one transferable store, with the first plane as its
// ordinary frame-length view so page credits and seeking remain unchanged.
export class ChannelPages {
  private readonly mixer: PageMixer
  private readonly ids: Set<string>[]
  constructor(wasm:WebAssembly.Module,snapshot: Snapshot) {
    const {doc,media}=snapshot
    validate(doc,media)
    if (!doc.tracks.length) throw Error('Live mixing needs a channel.')
    this.ids=doc.tracks.map(t=>new Set(t.clips.map(c=>c.id)))
    this.mixer=new PageMixer(wasm,{media,doc:{...doc,tone:undefined,buses:undefined,master:1,masterMuted:false,masterMono:false,
      tracks:doc.tracks.map(t=>({...t,duck:undefined,mainOff:false,volume:1,sends:undefined,inserts:undefined,assistedMix:undefined,muted:false,soloed:false,phase:false,pan:0,bus:undefined,bypassAutomation:true}))}})
  }
  async page(start:number,stop:number,loop?:Span):Promise<Page> {
    if (loop) checkSpan(loop,Number.MAX_SAFE_INTEGER)
    const frames=Math.min(PAGE_FRAMES,stop-start)
    const left=new Float32Array(frames*this.ids.length)
    const right=new Float32Array(left.length)
    for(let at=0;at<frames;) {
      const from=projectFrame(loop,start+at)
      const to=Math.min(loop?.to??stop,from+frames-at)
      if (to<=from) throw Error('Invalid live channel range.')
      for (let index=0;index<this.ids.length;index++) {
        const part=await this.mixer.page(from,to,{from,to,name:'',bytes:0,ids:this.ids[index]})
        left.set(part.left,index*frames+at)
        right.set(part.right,index*frames+at)
      }
      at+=to-from
    }
    return {type:'mix-page',start,final:start+frames===stop,left:left.subarray(0,frames),
      right:right.subarray(0,frames),channels:{left,right}}
  }
}
