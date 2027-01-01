import { meterAt,sectionStep,type MeterMap } from './meterMap'
import { frameAt, stepAt, type TempoMap } from './tempoMap'
import { projectFrame, type Span } from '../stream/range'

export interface ClickPlan {
  changes?: { map:TempoMap; interval:number; meters?:MeterMap }
  beatsPerFourMinutes: number
  accents: boolean[]
  volume: number
  regular: Float32Array
  accent: Float32Array
}

// Shared by monitoring, practice and print. Schedule from the absolute frame
// using the portable grid’s nearest sample. A loop can wrap mid-quantum. No phase carry,
// heap allocation or accumulated rounding drift across blocks or seeks.
export function mixClicks(plan: ClickPlan, start: number, count: number, left: Float32Array,
  right?: Float32Array, loop?: Span) {
  // Integer tenths keep half-frame ties identical at a late block boundary.
  const beats = Math.round(plan.beatsPerFourMinutes * 10)
  const window = 48000 * 60 * 4 * 10
  const changes=plan.changes
  // A count-in can start partway through the first output quantum.
  let i = Math.max(0,-start)
  while (i < count) {
    const at = projectFrame(loop, start + i)
    const s=changes?.meters && meterAt(changes.meters,at)
    const accents=s?.accents ?? plan.accents
    let beat:number, onset:number, next:number
    if(changes) {
      const interval=s?.beat ?? changes.interval, origin=s?.units ?? 0
      beat=s ? sectionStep(changes.map,s,at,interval) : stepAt(changes.map,at,interval)
      onset=frameAt(changes.map,origin+beat*interval)
      next=Math.min(s?.until ?? Infinity,frameAt(changes.map,origin+(beat+1)*interval))
    } else {
      beat=Math.ceil((at+.5)*beats/window)-1
      onset=Math.round(beat*window/beats)
      next=Math.round((beat+1)*window/beats)
    }
    const offset = at - onset
    const hit = accents[beat % accents.length] ? plan.accent : plan.regular
    const n = Math.min(count - i, next - at, loop ? loop.to - at : count)
    const active = Math.min(n, hit.length - offset)
    for (let j = 0; j < active; j++) {
      const index = i + j
      const value = hit[offset + j] * plan.volume
      left[index] = Math.min(1, Math.max(-1, left[index] + value))
      if (right) right[index] = Math.min(1, Math.max(-1, right[index] + value))
    }
    i += n
  }
}

// Follow moves the transport at a variable rate but plays each original click
// once at 48 kHz. Never let a time-stretch search repeat or skip a downbeat.
export class FollowClick {
  private hit?:Float32Array
  private offset=0
  private next=-1
  constructor(private plan:ClickPlan,private pair:number,private loop?:Span){}
  mix(start:number,speed:number,count:number,out:Float32Array[]){
    const {plan,loop,pair}=this
    for(let i=0;i<count;i++){
      const frame=Math.floor(start+i*speed)
      if(frame>=this.next){
        const at=projectFrame(loop,frame)
        const changes=plan.changes,meter=changes?.meters && meterAt(changes.meters,at)
        let beat:number,onset:number,next:number
        if(changes){
          const origin=meter?.units??0,step=meter?.beat??changes.interval
          beat=meter?sectionStep(changes.map,meter,at,step):stepAt(changes.map,at,step)
          onset=frameAt(changes.map,origin+beat*step)
          next=Math.min(meter?.until??Infinity,frameAt(changes.map,origin+(beat+1)*step))
        }else{
          const beats=Math.round(plan.beatsPerFourMinutes*10),window=48000*60*4*10
          beat=Math.ceil((at+.5)*beats/window)-1
          onset=Math.round(beat*window/beats)
          next=Math.round((beat+1)*window/beats)
        }
        const accents=meter?.accents??plan.accents
        this.hit=accents[beat%accents.length]?plan.accent:plan.regular
        this.offset=this.next>=0 && at-onset<speed?0:at-onset
        this.next=frame+Math.min(next,loop?.to??Infinity)-at
      }
      if(this.hit && this.offset<this.hit.length){
        const value=this.hit[this.offset++]*plan.volume
        if(pair<=0){out[0][i]+=value;out[1][i]+=value}
        if(pair){
          const ch=Math.abs(pair)*2
          out[ch][i]+=value;out[ch+1][i]+=value
        }
      }
    }
  }
}
