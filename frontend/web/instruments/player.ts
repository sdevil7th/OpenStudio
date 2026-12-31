import { currentOutput, resumeOutput } from '../live/output'
import { sampleRate, type Pattern, type Voice } from './pattern'
import { loadVoices } from './render'
import { starters } from './starters'

// Created on first interaction, owned only by the instrument dialog.
export class Player {
  private context?: AudioContext
  private bank?: ReturnType<typeof loadVoices>
  private pending?: { worker: Worker; reject: (error: Error) => void }
  private sources = new Set<AudioBufferSourceNode>()
  private frame = 0
  private generation = 0

  private async ready() {
    if (this.context?.state==='closed') this.context=undefined
    const ctx = this.context ??= new AudioContext({ latencyHint: 'interactive' })
    await resumeOutput(ctx)
    return ctx
  }

  private play(context: AudioContext, samples: Float32Array, loop: boolean, limit=8) {
    if(context.state!=='running' || !currentOutput(context)) throw Error('Check your playback output before auditioning again.')
    const buffer = context.createBuffer(1, samples.length, sampleRate)
    buffer.getChannelData(0).set(samples)
    const source = context.createBufferSource()
    source.buffer = buffer
    source.loop = loop
    source.connect(context.destination)
    // Never steal the preview loop when auditioning over it.
    if (this.sources.size >= limit) {
      const oldest = Array.from(this.sources).find(item => !item.loop)
      if (oldest) { oldest.stop(); this.sources.delete(oldest) }
    }
    this.sources.add(source)
    source.onended = () => { source.disconnect(); this.sources.delete(source) }
    source.start()
  }

  async prepareInput() { await this.ready() }

  // Live MIDI shares the verified output and context. The monitor owns its
  // node separately so publishing a step edit can stop loops without
  // silencing the key that just entered the step.
  monitorOutput() { return this.ready() }

  async audition(voice: Voice, pitch: number, velocity: number, starter?:string, synth?:Pattern['synth'], kit?:Pattern['kit'], acoustic?:Pattern['acoustic'], studio?:Pattern['studio']) {
    const generation = this.generation
    const ctx = await this.ready()
    const bank = await (this.bank ??= loadVoices().catch(error => { this.bank = undefined; throw error }))
    if (generation === this.generation) this.play(ctx, bank.audition(voice, pitch, velocity, starter, synth, kit, acoustic, studio), false)
  }

  // Reserve the same headroom on every strike to retain velocity differences.
  // The patch panel stops a running pattern before starting any audition.
  async trySound(pattern:Pattern,pitch:number,velocity:number) {
    const generation=this.generation
    const ctx=await this.ready()
    const bank=await (this.bank ??= loadVoices().catch(error=>{this.bank=undefined;throw error}))
    if (generation!==this.generation) return
    const {voice,starter,synth,kit,acoustic,studio}=pattern
    const hit=bank.audition(voice,pitch,velocity,starter,synth,kit,acoustic,studio)
    const voices=4
    // Studio voices include gain and protection in the shared DSP. Match
    // grid strikes exactly when listening to original vs edited settings.
    if (!starter || !starters[starter]?.studio)
      for (let i=0;i<hit.length;i++) hit[i]=Math.max(-.94,Math.min(.94,hit[i]))/voices
    this.play(ctx,hit,false,voices)
  }

  render(pattern: Pattern): Promise<Float32Array> {
    this.stop()
    const worker = new Worker(new URL('./render.worker.ts', import.meta.url), { type: 'module' })
    return new Promise<Float32Array>((resolve, reject) => {
      this.pending = { worker, reject }
      worker.onerror = () => reject(Error('Could not render this pattern. Your notes are still here.'))
      worker.onmessage = ({ data }) => {
        if (data instanceof Float32Array) resolve(data)
        else reject(Error(String(data)))
      }
      worker.postMessage(pattern)
    }).finally(() => {
      if (this.pending?.worker === worker) this.pending = undefined
      worker.terminate()
    })
  }

  async loop(pattern: Pattern, step: (step: number) => void, range?:{offset:number;length:number}) {
    const ready = this.ready()
    const audio = this.render(pattern)
    const generation = this.generation
    const [ctx, samples] = await Promise.all([ready, audio])
    if (generation !== this.generation) return
    const offset = range?.offset ?? 0
    const part = range ? samples.subarray(offset,offset+range.length) : samples
    this.play(ctx, part, true)
    const start = ctx.currentTime
    let previous = -1
    const tick = () => {
      if(generation!==this.generation) return
      if(ctx.state!=='running' || !currentOutput(ctx)) { this.stop();step(-1);return }
      const time = offset + ((ctx.currentTime - start) * sampleRate) % part.length
      const next = Math.floor(time * 16 * pattern.bars / samples.length)
      if (next !== previous) step(previous = next)
      this.frame = requestAnimationFrame(tick)
    }
    tick()
  }

  async loopAudio(samples: Float32Array, signal: AbortSignal, stopped?:()=>void) {
    const context = await this.ready()
    signal.throwIfAborted()
    this.play(context, samples, true)
    const generation=this.generation
    const check=()=>{
      if(generation!==this.generation) return
      if(signal.aborted || context.state!=='running' || !currentOutput(context)) {
        this.stop()
        stopped?.()
        return
      }
      this.frame=requestAnimationFrame(check)
    }
    check()
  }

  stop() {
    this.generation++
    cancelAnimationFrame(this.frame)
    this.pending?.reject(new DOMException('Stopped', 'AbortError'))
    this.pending = undefined
    for (const source of this.sources) source.stop()
    this.sources.clear()
  }

  dispose() {
    this.stop()
    if(this.context && this.context.state!=='closed') void Promise.resolve(this.context.close()).catch(()=>{})
    this.context = undefined
  }
}
