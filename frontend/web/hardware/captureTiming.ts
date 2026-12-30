import {PitchStream} from './stretch'
import type {DiskSound} from '../session'

export type CaptureSpeed='pitch'|'tape'
export const resolution=128
export const marks=8192/resolution
export interface ClockBlock {audio:Float32Array[];timing:Uint16Array}

// Input latency is measured in real device samples. Delay the project cursor,
// not the microphone or its monitor. An advance of zero is valid at slow rates.
export class CaptureCursor {
  private ring:Int32Array
  private index=0
  constructor(delay:number){
    this.ring=new Int32Array(delay+1)
    this.ring.fill(-1)
  }
  next(frame:number){
    this.ring[this.index]=frame
    this.index=(this.index+1)%this.ring.length
    return this.ring[this.index]
  }
}

export function validClockBlock(block:ClockBlock,channels:number){
  if(!block || !Array.isArray(block.audio) || block.audio.length!==channels ||
      !(block.timing instanceof Uint16Array) || !block.audio.every(p=>p instanceof Float32Array &&
        p.length>0 && p.length<=8192 && p.length===block.audio[0].length && p.every(Number.isFinite))) return false
  const n=block.audio[0].length
  if(block.timing.length!==Math.ceil(n/resolution)) return false
  let prior=0
  for(let i=0;i<block.timing.length;i++){
    const count=Math.min(resolution,n-i*resolution)
    const span=block.timing[i]-prior
    if(span<Math.floor(.29*count) || span>Math.ceil(2.23*count)) return false
    prior+=span
  }
  return true
}

// Offline, shared by seal and crash recovery. Keep one previous raw block for
// lookahead. Each durable block owns its timing, so no separate map can lag it.
export class TakeConformer {
  private stream:PitchStream
  private pending?:ClockBlock
  private source=0
  private frames=0
  private parts:Blob[][]
  constructor(private channels:number,private mode:CaptureSpeed,private limit:number){
    if(!Number.isInteger(channels) || channels<1 || channels>8) throw Error('Invalid recording channel count.')
    if(mode!=='pitch' && mode!=='tape') throw Error('Unknown recording speed mode.')
    this.stream=new PitchStream(channels,32768)
    this.parts=Array.from({length:channels},()=>[])
  }
  push(block:ClockBlock){
    if(!validClockBlock(block,this.channels) || this.pending && this.pending.audio[0].length!==8192)
      throw Error('Invalid recording timing. The original journal was retained.')
    this.stream.push(block.audio,block.audio[0].length)
    if(this.pending) this.emit(this.pending)
    this.pending=block
  }
  private emit({audio,timing}:ClockBlock){
    const duration=timing[timing.length-1]
    if(this.frames+duration>this.limit) throw Error('Recording exceeds the available timeline.')
    const out=Array.from({length:this.channels},()=>new Float32Array(duration))
    let dest=0
    for(let i=0;i<timing.length;i++){
      const n=Math.min(resolution,audio[0].length-resolution*i)
      const count=timing[i]-dest
      if(count){
        if(this.mode==='pitch') this.stream.render(out,dest,count,this.source,n/count)
        else this.stream.resample(out,dest,count,this.source,n/count)
      }
      this.source+=n
      dest+=count
    }
    out.forEach((plane,c)=>this.parts[c].push(new Blob([plane])))
    this.frames+=duration
  }
  finish():DiskSound{
    if(this.pending) this.emit(this.pending)
    this.pending=undefined
    if(!this.frames) throw Error('No timed recording blocks available.')
    return {kind:'pcm-f32',frames:this.frames,planes:this.parts.map(list=>new Blob(list))}
  }
}
