import { RATE, type Sound } from '../session'
import { PreviewOutput } from '../live/previewOutput'

interface Voice { sound:Sound; gain:AudioParam; node:AudioBufferSourceNode }

// WebKit can resume a just-started buffer even after AudioContext.close()
// has resolved. Silence the source independently of output retirement.
export function silencePreview(node:AudioBufferSourceNode){
  node.onended=null
  try{node.disconnect()}catch{ /* A detached node is already silent. */ }
  try{node.stop()}catch{ /* The node may not have started yet. */ }
}

// Keep a maximum of two decoded voices. Use the same start time for both
// so rapid comparisons and phrase loops retain the same source position.
export class ClipComparison {
  private readonly output:PreviewOutput
  private ctx?:AudioContext
  private voices:Voice[]=[]
  private start=0
  constructor(interrupted:()=>void) { this.output=new PreviewOutput(interrupted) }
  close(){
    const playing=this.voices.length>0
    for(const v of this.voices)silencePreview(v.node)
    this.voices=[]
    this.ctx=undefined
    this.output.close(playing)
  }
  async begin(sound:Sound,other:Sound|undefined,from:number,to:number,loop:boolean,ended:()=>void) {
    const ctx=await this.output.resume()
    if(!ctx) return false
    return this.startVoices(ctx,sound,other,from,to,loop,ended)
  }
  // Request the output in the gesture, before waiting for Blob-backed
  // sources. Closing during the read must not start either voice later.
  async beginPrepared(prepare:()=>Promise<{sound:Sound;other?:Sound}>,ended:()=>void){
    const [ctx,{sound,other}]=await Promise.all([this.output.resume(),prepare()])
    if(!ctx || !this.output.active()) return false
    return this.startVoices(ctx,sound,other,0,sound[0].length,false,ended)
  }
  private startVoices(ctx:AudioContext,sound:Sound,other:Sound|undefined,from:number,to:number,loop:boolean,ended:()=>void){
    this.ctx=ctx
    const copy=(pcm:Sound,active:boolean)=>{
      if(pcm.some(c=>c.length<to)) throw Error('Incomplete clip preview.')
      const buffer=ctx.createBuffer(pcm.length,to-from,RATE)
      pcm.forEach((plane,i)=>buffer.getChannelData(i).set(plane.subarray(from,to)))
      const node=ctx.createBufferSource(), gain=ctx.createGain()
      node.buffer=buffer
      node.loop=loop
      gain.gain.value=active?1:0
      node.connect(gain).connect(ctx.destination)
      this.voices.push({sound:pcm,node,gain:gain.gain})
    }
    copy(sound,true)
    if(other&&other!==sound) copy(other,false)
    this.start=ctx.currentTime+.015
    this.voices[0].node.onended=ended
    for(const v of this.voices) v.node.start(this.start)
    return true
  }
  // The dry voice is the transport. Keep it running while a preset is
  // rendered off-thread, then attach the new voice at the same sample time.
  replaceWet(dry:Sound,wet:Sound){
    const ctx=this.ctx, anchor=this.voices.find(v=>v.sound===dry)
    if(!ctx||!anchor||anchor.node.loop||!this.output.active()) return false
    if(ctx.currentTime+.015-this.start>=dry[0].length/RATE||wet.some(p=>p.length!==dry[0].length)) return false
    const buffer=ctx.createBuffer(wet.length,wet[0].length,RATE)
    wet.forEach((plane,i)=>buffer.getChannelData(i).set(plane))
    const at=Math.max(this.start,ctx.currentTime+.015),offset=at-this.start
    if(offset>=buffer.duration) return false
    const node=ctx.createBufferSource(), gain=ctx.createGain()
    node.buffer=buffer
    gain.gain.value=0
    node.connect(gain).connect(ctx.destination)
    const ended=this.voices[0].node.onended
    for(const v of this.voices){
      v.node.onended=null
      v.gain.cancelScheduledValues(at)
      v.gain.setTargetAtTime(0,at,.004)
      if(v!==anchor)v.node.stop(at+.025)
    }
    anchor.node.onended=ended
    this.voices=[anchor,{sound:wet,node,gain:gain.gain}]
    gain.gain.setTargetAtTime(1,at,.004)
    node.start(at,offset)
    return true
  }
  switchTo(sound:Sound) {
    if(!this.ctx || !this.voices.some(v=>v.sound===sound)) return false
    if(!this.output.active()) return false
    const at=Math.max(this.ctx.currentTime,this.start)
    for(const v of this.voices) {
      v.gain.cancelScheduledValues(at)
      v.gain.setTargetAtTime(v.sound===sound?1:0,at,.004)
    }
    return true
  }
}
