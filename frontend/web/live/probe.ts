import { burst, duration, offsets } from './measure'
declare const currentFrame:number
declare class AudioWorkletProcessor { port: MessagePort }
declare function registerProcessor(name: string, processor: typeof Loopback): void

class Loopback extends AudioWorkletProcessor {
  private input = new Float32Array(duration)
  private retired = false
  private frame = 0
  private index = 0
  private validThrough = Infinity
  private readonly width:number
  private readonly channel:number
  constructor(options?:AudioWorkletNodeOptions){
    super()
    const {width=1,pin=1,validThrough:initial}=options?.processorOptions??{}
    this.width=width
    this.channel=pin-1
    if(initial!==undefined){
      this.validThrough=Number.isSafeInteger(initial)?initial:0
      this.port.onmessage=({data})=>{
        if(Number.isSafeInteger(data)&&data>this.validThrough)this.validThrough=data
      }
    }
  }
  process(inputs: Float32Array[][], outputs: Float32Array[][]) {
    const channels=inputs[0], out=outputs[0][0]
    // Some engines can call process again while a live input is connected,
    // even after false. Do not emit more pulses or a second terminal reply.
    if (this.retired) {out.fill(0);return false}
    // An Android probe needs a renewal between pulses. Absolute audio
    // frames prevent queued messages from extending a stalled UI's lease.
    if(this.validThrough!==Infinity && currentFrame+out.length>this.validThrough)
      return this.stop(out,'expired')
    if (!channels?.length && this.frame===0) return true
    const source=channels?.[this.channel]
    if (channels?.length!==this.width || !source) return this.stop(out,'input-lost')
    // Inspect the whole quantum before emitting even its first sample.
    const count=Math.min(out.length,duration-this.frame)
    for(let i=0;i<count;i++){
      if(!Number.isFinite(source[i]))return this.stop(out,null)
      if(Math.abs(source[i])>=1)return this.stop(out,'clipped')
    }
    for (let i = 0; i < out.length && this.frame < duration; i++, this.frame++) {
      this.input[this.frame] = source[i]
      const at = this.frame - offsets[this.index]
      if (at >= 0 && at < burst.length) {
        out[i] = burst[at]
        if (at === burst.length - 1) this.index++
      }
    }
    if (this.frame < duration) return true
    this.retired=true
    this.port.postMessage(this.input, [this.input.buffer])
    return false
  }
  private stop(out:Float32Array,reason:'input-lost'|'clipped'|'expired'|null){
    this.retired=true
    out.fill(0)
    this.port.postMessage(reason)
    return false
  }
}
registerProcessor('wired-probe', Loopback)
