import { FRAME_LIMIT, RATE } from '../session'

// One byte per 128 project frames. Stored only during the take, never in Undo,
// the recording journal or a project. Analysis runs after each successful
// journal append on the main thread, outside the worklet's audio callback.
const stride=128
export class TakeEnvelope {
  private readonly peaks=new Uint8Array(Math.ceil(FRAME_LIMIT/stride))
  frames=0
  append(left:Float32Array,right?:Float32Array,timing?:Uint16Array,extra?:Float32Array[]){
    const start=this.frames
    let peak=0
    for(let from=0;from<left.length;from+=stride){
      const stop=Math.min(left.length,from+stride)
      let value=0
      for(let i=from;i<stop;i++){
        value=Math.max(value,Math.abs(left[i]))
        if(right)value=Math.max(value,Math.abs(right[i]))
      }
      if(extra) for(const plane of extra)
        for(let i=from;i<stop;i++) value=Math.max(value,Math.abs(plane[i]))
      peak=Math.max(peak,value)
      // Follow-mode packets use cumulative project frames for this block.
      const end=Math.min(FRAME_LIMIT,start+(timing?.[from/stride]??stop))
      const magnitude=Math.min(255,Math.round(value*255))
      for(let j=Math.floor(this.frames/stride);j<Math.ceil(end/stride);j++)
        this.peaks[j]=Math.max(this.peaks[j],magnitude)
      this.frames=end
    }
    return peak
  }

  // Only project the visible horizontal window. Keep peaks on both sides of a
  // fractional pixel boundary so sharp transients cannot disappear on zoom.
  path(left:number,right:number,scale:number){
    const step=RATE/scale/stride
    const stop=Math.min(right,Math.ceil(this.frames*scale/RATE))
    let d=''
    for(let x=Math.max(0,left);x<stop;x++){
      let value=0
      const last=Math.min(this.peaks.length,Math.ceil((x+1)*step))
      for(let j=Math.floor(x*step);j<last;j++)value=Math.max(value,this.peaks[j])
      const level=Math.max(1,Math.round(value*48/255))
      d+='M'+(x-left+.5)+' '+(50-level)+'v'+(level*2)
    }
    return d
  }
}
