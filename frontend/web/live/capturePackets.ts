import {marks, resolution} from '../hardware/captureTiming'
import type {DiskSound} from '../session'

interface Packet {
  type:'pcm'
  block:number
  through:number
  buffer:Float32Array
  count:number
  rightOffset:number
  timingOffset:number
}

// The worklet already transfers a fixed-capacity buffer. Validate its exact
// layout and sequence before slicing. A malformed length must never shorten a
// take silently, overlap two pins or reinterpret spare samples as timing data.
const capacity=marks*resolution
export class CapturePackets {
  private blocks=0
  private short=false
  private frames=0
  constructor(private channels:number, private following:boolean, private limit:number) {}

  accept(data:Packet) {
    const {buffer,count,timingOffset}=data
    const width=capacity*this.channels
    if(this.short || data.block!==this.blocks || !Number.isSafeInteger(count) || count<1 || count>capacity ||
      data.through!==this.blocks*capacity+count || !(buffer instanceof Float32Array) ||
      buffer.length!==width+(this.following?marks:0) || data.rightOffset!==(this.channels>1?capacity:0) ||
      timingOffset!==(this.following?width:0)) return false
    // The audio thread never scans a packet. On the receiving thread check
    // just the declared samples, including every secondary pin. A bad plane
    // must stop this whole packet before any part reaches the journal.
    for(let base=0;base<width;base+=capacity)
      for(let i=base;i<base+count;i++) if(!Number.isFinite(buffer[i])) return false
    let elapsed=count
    if(this.following) {
      const end=timingOffset+Math.ceil(count/resolution)
      for(let i=timingOffset;i<end;i++) {
        const value=buffer[i]
        // Check before converting to Uint16. That conversion truncates and wraps.
        if(!Number.isSafeInteger(value) || value<0 || value>65535) return false
      }
      elapsed=buffer[end-1]
    }
    if(!elapsed || this.frames+elapsed>this.limit) return false
    this.frames+=elapsed
    this.short=count<capacity
    this.blocks++
    return true
  }

  complete(blocks:unknown) { return blocks===this.blocks }
}

export function sealedDuration(pcm:DiskSound, channels:number, frames:number) {
  return frames>0 && Number.isSafeInteger(frames) && pcm.frames===frames &&
    pcm.planes.length===channels && pcm.planes.every(plane=>plane.size===frames*Float32Array.BYTES_PER_ELEMENT)
}
