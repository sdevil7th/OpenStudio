import {PitchStream,lookahead} from './stretch'
import {QUARTER,tempoAt,unitsAt,type TempoMap} from '../metronome/tempoMap'
import {projectFrame,type Span} from '../stream/range'

export interface Follow {id:string; name:string; start:'transport'|'pulse'; varispeed?:boolean}
export interface Pulse {type:'pulse'; tick:number; period:number; sample:number}
const tickUnits=QUARTER/24

// Use the event timestamp rather than the dispatch interval. Estimate across
// a short moving window, allowing batched events with identical timestamps.
export class ClockTracker{
  private count=0
  private stamps=new Float64Array(6)
  private last=-1
  private running:boolean
  constructor(start:Follow['start']){this.running=start==='pulse'}
  receive(code:number,stamp:number){
    if(code===252) return 'stop'
    if(code===250 || code===251){
      if(this.count) return 'restart'
      this.running=true
    }
    if(!this.running || code!==248) return
    if(!Number.isFinite(stamp)||stamp<this.last||this.last>=0&&stamp-this.last>420)
      throw Error('External MIDI clock interrupted.')
    this.last=stamp
    const tick=this.count++,slot=tick%6
    const first=this.stamps[tick<6?0:slot]
    this.stamps[slot]=stamp
    if(!tick) return
    const ms=(stamp-first)/Math.min(tick,6)
    if(ms<7 || ms>270){
      if(tick<6) return
      throw Error('External clock is outside the supported range.')
    }
    return {tick,period:ms*48,bpm:2500/ms}
  }
}

// Continuous unwrapped musical phase, including loops with non-grid edges.
export function phase(map:TempoMap,frame:number,loop?:Span){
  if(!loop) return unitsAt(map,frame)/tickUnits
  const length=loop.to-loop.from
  return (unitsAt(map,projectFrame(loop,frame))+
    Math.floor((frame-loop.from)/length)*(unitsAt(map,loop.to)-unitsAt(map,loop.from)))/tickUnits
}

export class FollowHead{
  pulse?:Pulse
  private initial:number
  private rate=0
  private fraction=0
  private ahead=0
  readonly buffers:Float32Array[]
  private carry:Float32Array
  private stretch?:PitchStream
  constructor(private map:TempoMap,private start:number,channels:number,private loop?:Span,preserve=false){
    if(preserve) this.stretch=new PitchStream(channels)
    this.initial=phase(map,start,loop)
    this.buffers=Array.from({length:channels},()=>new Float32Array(preserve?4096:2304))
    this.carry=new Float32Array(channels*2)
  }
  speed(sample:number,frame:number,block:number){
    const pulse=this.pulse
    if(!pulse) return 0
    const age=sample-pulse.sample
    if(age>Math.max(12000,3*pulse.period)) return -1
    const base=120000/(tempoAt(this.map,projectFrame(this.loop,frame))*pulse.period)
    if(!Number.isFinite(base)||base<.48||base>2.04||block>1024) return -2
    const error=this.initial+pulse.tick+age/pulse.period-phase(this.map,frame+this.fraction,this.loop)
    // Correct phase over roughly 160 ms. Never jump the sequential reader.
    const demand=base+Math.max(-.18,Math.min(.18,error*pulse.period*base/7680))
    const slew=block/9600
    this.rate=this.rate?this.rate+Math.max(-slew,Math.min(slew,demand-this.rate)):base
    return this.rate
  }
  position(frame:number){return frame+this.fraction}
  sourceAt(frame:number){return this.stretch?this.start+this.stretch.end:frame+this.ahead}
  private projected(block:number){
    const end=this.fraction+this.rate*block
    // Suppress sub-nanosample phase noise before both the read and advance.
    const near=Math.round(end)
    return Math.abs(end-near)<1e-9?near:end
  }
  need(block:number){return Math.floor(this.projected(block))+(this.stretch?lookahead:2)-this.ahead}
  // The page reader advances monotonically. Retain the two adjacent samples
  // for the fractional cursor instead of reading across a retired page.
  write(out:Float32Array[],available:number,frames=out[0].length){
    const length=out[0].length
    const end=this.projected(length)
    const advance=Math.floor(end)
    if(this.stretch){
      const at=this.stretch.end-this.ahead+this.fraction
      this.stretch.push(this.buffers,available)
      this.stretch.render(out,0,frames,at,this.rate)
      this.ahead+=available-advance
      this.fraction=end-advance
      return advance
    }
    for(let c=0;c<out.length;c++){
      const src=this.buffers[c],dst=out[c]
      const left=this.carry[2*c],right=this.carry[2*c+1]
      for(let i=0;i<frames;i++){
        const x=this.fraction+i*this.rate
        const whole=Math.floor(x),j=whole-this.ahead
        const a=j===-2?left:j===-1?right:j<available?src[j]:0
        const b=j===-2?right:j+1<available?src[j+1]:0
        dst[i]=Math.max(-1,Math.min(1,a+(b-a)*(x-whole)))
      }
      const tail=advance-this.ahead
      this.carry[2*c]=tail===-2?left:tail===-1?right:tail<available?src[tail]:0
      this.carry[2*c+1]=tail===-2?right:tail+1<available?src[tail+1]:0
    }
    this.fraction=end-advance
    this.ahead=2
    return advance
  }
}
