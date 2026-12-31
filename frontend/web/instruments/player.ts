import { currentOutput, resumeOutput } from '../live/output'
import { patternFrames, sampleRate, stereoModel, stereoPattern, type Pattern, type Voice } from './pattern'
import { loadVoices, previewTiming } from './render'
import { starters } from './starters'

type Planes=Float32Array[]
function validOutput(value:unknown,channels?:number,frames?:number):value is Planes{
  if(!Array.isArray(value) || (value.length!==1 && value.length!==2))return false
  if(channels!==undefined && value.length!==channels)return false
  const [left,right]=value
  if(!(left instanceof Float32Array) || !left.length || (frames!==undefined && left.length!==frames))return false
  // Array.every would skip sparse entries. Independent transferred planes
  // are required before a worker reply may become a project asset.
  return value.length===1 || (right instanceof Float32Array && right.buffer!==left.buffer && right.length===left.length)
}

type Sound=Pick<Pattern,'voice'|'starter'|'synth'|'kit'|'acoustic'|'studio'>

// Created on first interaction, owned only by the instrument dialog.
export class Player {
  private context?: AudioContext
  private bank?: ReturnType<typeof loadVoices>
  private pending?: { worker: Worker; reject: (error: Error) => void }
  private ambient?:Worker
  private previews:{channels:number;frames:number;resolve(samples:Planes|undefined):void;reject(error:Error):void}[]=[]
  private fallback=0
  private sources = new Set<AudioBufferSourceNode>()
  private frame = 0
  private generation = 0

  private async ready() {
    if (this.context?.state==='closed') this.context=undefined
    const ctx = this.context ??= new AudioContext({ latencyHint: 'interactive' })
    await resumeOutput(ctx)
    return ctx
  }

  private play(context: AudioContext, samples: Float32Array|Planes, loop: boolean, limit=8) {
    if(context.state!=='running' || !currentOutput(context)) throw Error('Check your playback output before auditioning again.')
    const planes=samples instanceof Float32Array?[samples]:samples
    if(!validOutput(planes))throw Error('The instrument returned incomplete audio.')
    const buffer=context.createBuffer(planes.length,planes[0].length,sampleRate)
    planes.forEach((p,i)=>buffer.getChannelData(i).set(p))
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

  // Only the active live surface needs a short response on hosts without
  // worklets. Explicit auditions in Browse and Tone hear the complete rise.
  shortPreviews() {
    this.fallback++
    return ()=>{ this.fallback-- }
  }

  private retirePreviews(error?:Error) {
    this.ambient?.terminate()
    this.ambient=undefined
    for (const item of this.previews) {
      if (error) item.reject(error)
      else item.resolve(undefined)
    }
    this.previews=[]
  }

  private async strike(sound:Sound,pitch:number,velocity:number) {
    const {voice,starter,synth,kit,acoustic,studio}=sound
    if (starter && starters[starter]?.studio && !this.fallback && typeof Worker!=='undefined') {
      // A single FIFO worker keeps simultaneous Tone previews bounded.
      if (this.previews.length>=4) throw Error('Four previews are playing. Use Play to hold a larger chord.')
      if (!this.ambient) {
        const worker=this.ambient=new Worker(new URL('./studioLivePreview.worker.ts',import.meta.url),{type:'module'})
        worker.onmessage=({data})=>{
          if (this.ambient!==worker) return
          const next=this.previews.shift()
          if (next && validOutput(data,next.channels,next.frames)) next.resolve(data)
          else next?.reject(Error(typeof data==='string'?data.slice(0,200):'Incomplete instrument preview.'))
        }
        worker.onerror=worker.onmessageerror=()=>{
          if (this.ambient===worker) this.retirePreviews(Error('Cannot preview this instrument.'))
        }
      }
      const worker=this.ambient
      return new Promise<Planes|undefined>((resolve,reject)=>{
        worker.postMessage({starter,pitch,velocity,studio})
        this.previews.push({resolve,reject,channels:stereoModel(starters[starter].studio!.model)?2:1,
          frames:previewTiming(starter,pitch,studio).frames})
      })
    }
    const generation=this.generation
    const bank=await (this.bank??=loadVoices().catch(error=>{this.bank=undefined;throw error}))
    if (generation!==this.generation) return
    if(starter && starters[starter]?.studio)
      return bank.studioPreview(starter,pitch,velocity,studio,true)
    return [bank.audition(voice,pitch,velocity,starter,synth,kit,acoustic,studio)]
  }

  async audition(voice: Voice, pitch: number, velocity: number, starter?:string, synth?:Pattern['synth'], kit?:Pattern['kit'], acoustic?:Pattern['acoustic'], studio?:Pattern['studio']) {
    const generation = this.generation
    const ctx = await this.ready()
    if (generation!==this.generation) return
    const hit=await this.strike({voice,starter,synth,kit,acoustic,studio},pitch,velocity)
    if (hit && generation===this.generation) this.play(ctx,hit,false)
  }

  // Reserve the same headroom on every strike to retain velocity differences.
  // The patch panel stops a running pattern before starting any audition.
  async trySound(pattern:Pattern,pitch:number,velocity:number) {
    const generation=this.generation
    const ctx=await this.ready()
    if (generation!==this.generation) return
    const hit=await this.strike(pattern,pitch,velocity)
    if (!hit || generation!==this.generation) return
    const voices=4
    // Studio voices include gain and protection in the shared DSP. Match
    // grid strikes exactly when listening to original vs edited settings.
    if (!pattern.starter || !starters[pattern.starter]?.studio)
      for(const p of hit)for (let i=0;i<p.length;i++) p[i]=Math.max(-.94,Math.min(.94,p[i]))/voices
    this.play(ctx,hit,false,voices)
  }

  async render(pattern:Pattern) {
    return (await this.renderChannels(pattern,false))[0]
  }

  renderChannels(pattern: Pattern,wide=true): Promise<Planes> {
    this.stop()
    const channels=wide && stereoPattern(pattern)?2:1
    const frames=patternFrames(pattern)
    const worker = new Worker(new URL('./render.worker.ts', import.meta.url), { type: 'module' })
    return new Promise<Planes>((resolve, reject) => {
      this.pending = { worker, reject }
      worker.onerror = worker.onmessageerror = () => reject(Error('Could not render this pattern. Your notes are still here.'))
      worker.onmessage = ({ data }) => {
        const planes=!wide && data instanceof Float32Array?[data]:data
        if (validOutput(planes,channels,frames)) resolve(planes)
        else reject(Error(typeof data==='string'?data.slice(0,200):'Incomplete instrument audio.'))
      }
      worker.postMessage(wide?{pattern,channels:true}:pattern)
    }).finally(() => {
      if (this.pending?.worker === worker) this.pending = undefined
      worker.terminate()
    })
  }

  async loop(pattern: Pattern, step: (step: number) => void, range?:{offset:number;length:number}) {
    const ready = this.ready()
    const audio = this.renderChannels(pattern)
    const generation = this.generation
    const [ctx, samples] = await Promise.all([ready, audio])
    if (generation !== this.generation) return
    const offset = range?.offset ?? 0
    const part = range ? samples.map(p=>p.subarray(offset,offset+range.length)) : samples
    this.play(ctx, part, true)
    const start = ctx.currentTime
    let previous = -1
    const tick = () => {
      if(generation!==this.generation) return
      if(ctx.state!=='running' || !currentOutput(ctx)) { this.stop();step(-1);return }
      const time = offset + ((ctx.currentTime - start) * sampleRate) % part[0].length
      const next = Math.floor(time * 16 * pattern.bars / samples[0].length)
      if (next !== previous) step(previous = next)
      this.frame = requestAnimationFrame(tick)
    }
    tick()
  }

  async loopAudio(samples: Float32Array|Planes, signal: AbortSignal, stopped?:()=>void) {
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
    if (this.previews.length) this.retirePreviews()
    cancelAnimationFrame(this.frame)
    this.pending?.reject(new DOMException('Stopped', 'AbortError'))
    this.pending = undefined
    for (const source of this.sources) source.stop()
    this.sources.clear()
  }

  dispose() {
    this.stop()
    this.retirePreviews()
    if(this.context && this.context.state!=='closed') void Promise.resolve(this.context.close()).catch(()=>{})
    this.context = undefined
  }
}
