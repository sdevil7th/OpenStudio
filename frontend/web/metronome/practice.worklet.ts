import { mixClicks, type ClickPlan } from './clock'
declare class AudioWorkletProcessor { port: MessagePort }
declare function registerProcessor(name: string, processor: typeof Practice): void

// No mixer, sources, microphone, or timeline cursor. Elapsed time is measured
// in rendered frames, including a countdown ending partway through a quantum.
class Practice extends AudioWorkletProcessor {
  private elapsed = 0
  private position = 0
  private paused = false
  private plan: ClickPlan
  private stop: number
  private nextUpdate: number

  constructor({ processorOptions }: { processorOptions: { plan: ClickPlan; frames: number; timed?: boolean } }) {
    super()
    this.plan = processorOptions.plan
    this.stop = processorOptions.frames
    this.nextUpdate = processorOptions.timed === false ? Infinity : 9600
    this.port.onmessage = ({ data }) => {
      if (data.type === 'settings') {
        // Keep a mapped click on the absolute project clock, including after
        // returning from transport. Constant practice keeps its beat phase.
        if (!this.plan.changes && !data.plan.changes)
          this.position = Math.round(this.position * this.plan.beatsPerFourMinutes / data.plan.beatsPerFourMinutes)
        this.plan = data.plan
      } else if (data.type === 'transport' && !this.stop) {
        this.paused = data.follow
        if (!this.paused) this.position = data.frame
      } else if (data.type === 'pause') {
        this.paused = data.value
        this.port.postMessage({ elapsed: this.elapsed, paused: this.paused })
      }
    }
  }

  process(_: Float32Array[][], outputs: Float32Array[][]) {
    if (this.paused) return true
    const out = outputs[0][0]
    const n = this.stop ? Math.min(out.length, this.stop - this.elapsed) : out.length
    mixClicks(this.plan, this.position, n, out)
    this.elapsed += n
    this.position += n
    if (this.elapsed === this.stop) {
      this.port.postMessage({ elapsed: this.elapsed, finished: true })
      return false
    }
    if (this.elapsed >= this.nextUpdate) {
      this.port.postMessage({ elapsed: this.elapsed })
      this.nextUpdate += 9600
    }
    return true
  }
}
registerProcessor('studio-practice', Practice)
