import { VocalMonitor,type Tuning } from './vocal'
import { LiveNam, QUANTUM, type NamSetup } from './nam'

export type MonitorSetup = { dry?:boolean; db: number; lowCut: boolean; compress: boolean; nam?: NamSetup; tuning?:Tuning }

// Separate from both the dry journal and the project mix. All scratch memory
// belongs to this take and is prepared before the first render quantum.
export class InputMonitor {
  private readonly vocal?:VocalMonitor
  private readonly amp?: LiveNam
  private readonly processed = new Float32Array(QUANTUM)
  private readonly gain: number
  private ramp = 0
  private blend:number
  private wet:number
  private prior = 0
  private high = 0
  private envelope = 0
  constructor(private readonly setup: MonitorSetup) {
    if (!Number.isFinite(setup.db) || setup.db < -42 || setup.db > -6) throw Error('Invalid monitor gain.')
    this.gain = 10 ** (setup.db / 20)
    this.blend=this.wet=setup.dry?0:1
    if(setup.tuning){
      if(setup.nam) throw Error('Choose vocal tuning or NAM.')
      this.vocal=new VocalMonitor(setup.tuning)
    }
    if (setup.nam) this.amp = new LiveNam(setup.nam)
  }
  get voicedPeriod(){return this.vocal?.voicedPeriod??0}
  bypass(dry:boolean) { this.wet=dry?0:1 }
  mix(input: Float32Array, left: Float32Array, right: Float32Array | undefined, count: number) {
    if (this.amp && !this.amp.process(input, this.processed, input.length)) return false
    const source = this.amp ? this.processed : input
    for (let i = 0; i < count; i++) if (!Number.isFinite(source[i])) return false
    for (let i = 0; i < count; i++) {
      let v = this.vocal ? this.vocal.tick(source[i]) : source[i]
      if (this.setup.lowCut) {
        this.high = 0.98958 * (this.high + v - this.prior)
        this.prior = v
        v = this.high
      }
      if (this.setup.compress) {
        const peak = Math.abs(v)
        this.envelope += (peak - this.envelope) * (peak > this.envelope ? .01 : .00025)
        if (this.envelope > .18) v *= .25 + .135 / this.envelope
      }
      this.ramp = Math.min(1, this.ramp + 1 / 480)
      // Keep the processor warm while bypassed and crossfade over 10 ms.
      // The input samples themselves have already been journaled separately.
      if(this.blend!==this.wet) this.blend+=Math.max(-1/480,Math.min(1/480,this.wet-this.blend))
      if(this.blend!==1) {
        // Toggling tuning must not advance the voice by 768 samples or
        // crossfade two different moments of the performance.
        const dry=this.vocal?this.vocal.alignedDry():input[i]
        v=dry+this.blend*(v-dry)
      }
      const wet = this.ramp * this.gain * Math.max(-1, Math.min(1, v))
      left[i] = Math.max(-1, Math.min(1, left[i] + wet))
      if (right) right[i] = Math.max(-1, Math.min(1, right[i] + wet))
    }
    return true
  }
}
