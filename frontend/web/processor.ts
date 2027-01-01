import {CaptureCursor,marks,resolution} from './hardware/captureTiming'
import {FollowHead} from './hardware/follow'
import type {TempoMap} from './metronome/tempoMap'
import { checkPatch, patchPins, defaultPatch, type InputPatch, type InputMode } from './live/input'
import { InputMonitor, type MonitorSetup } from './live/monitor'
import type { Span } from './stream/range'
import { FollowClick, mixClicks, type ClickPlan } from './metronome/clock'
import { LiveMix, type Levels } from './stream/liveMix'
import { PageReader, type Page } from './stream/reader'
import { Mixer, type Voice } from './mix'
declare const currentFrame:number
declare class AudioWorkletProcessor { port: MessagePort }
declare function registerProcessor(name: string, processor: typeof StudioProcessor): void
const BLOCK_SIZE = marks*resolution
// 48 × 8192 mono frames gives 8.192 s of bounded headroom (1.5 MiB).
// Return a block only after the durable writer acknowledges it.
const POOL_SIZE = 48

export interface Setup {
  wasm: WebAssembly.Module
  pages?: Page[]
  levels?:Levels
  voices: Voice[]
  start: number
  stop: number
  record: boolean
  inputMode?: InputMode
  inputPatch?: InputPatch
  clickEnabled?:boolean
  click?: ClickPlan
  monitor?: MonitorSetup
  loop?: Span
  captureFrom?: number
  intro?:{plan:ClickPlan;frames:number}
  lead?:number
  clickPair?:number
  follow?:{map:TempoMap;channels:number;varispeed?:boolean;delay?:number}
}

class StudioProcessor extends AudioWorkletProcessor {
  private mixer?: Mixer
  private reader?: PageReader
  private live?:LiveMix
  private follow?:FollowHead
  private syncClick?:FollowClick
  private captureCursor?:CaptureCursor
  private punchLead=false
  private recordedTo=0
  private timedFrames=0
  private timingOffset=0
  private capacity:number
  private readonly intro?:Setup['intro']
  private lastBeat=-1
  private lead:number
  private readonly clickPair:number
  private first=true
  private frame: number
  private limit: number
  private record: boolean
  private loop?: Span
  private captureFrom: number
  private monitor?: InputMonitor
  private monitorRight?: InputMonitor
  private mode: InputMode
  private inputWidth:number
  private inputSeen=false
  private readonly selected:number[]
  private stereo: boolean
  private finished = false
  private pending = 0
  private samples = 0
  private blocks = 0
  private tick = 0
  private clickEnabled:boolean
  private click?: ClickPlan
  // A returned buffer can arrive between any two render quanta. Keep the
  // partially written block out of the free pool until it is transferred.
  private active?: Float32Array
  private buffers: Float32Array[]
  constructor({ processorOptions: setup }: { processorOptions: Setup }) {
    super()
    this.intro=setup.intro
    this.lead=setup.lead??0
    if(setup.follow){
      this.follow=new FollowHead(setup.follow.map,setup.start,setup.follow.channels,setup.loop,!setup.follow.varispeed)
      if(setup.click) this.syncClick=new FollowClick(setup.click,setup.clickPair??0,setup.loop)
    }
    this.clickPair=setup.clickPair??0
    if (setup.pages && setup.levels) this.live=new LiveMix(setup.levels,setup.loop)
    if (setup.pages) this.reader = new PageReader(setup.pages, this.port,this.live)
    else this.mixer = new Mixer(setup.wasm, setup.voices)
    this.clickEnabled=setup.clickEnabled??true
    this.click = setup.click
    this.frame = setup.start
    this.limit = setup.stop
    this.loop = setup.loop
    this.captureFrom = setup.captureFrom ?? setup.start
    this.record = setup.record
    this.mode = setup.inputMode ?? 'mono'
    this.stereo = this.mode === 'stereo'
    const patch=setup.inputPatch??defaultPatch
    checkPatch(patch)
    this.inputWidth=patch.width
    this.selected=this.stereo?patchPins(patch).map(i=>i-1):
      [this.mode==='mono'?0:(this.mode==='right'?patch.right:patch.left)-1]
    this.capacity=BLOCK_SIZE*this.selected.length
    if(this.record && setup.follow){
      this.captureCursor=new CaptureCursor(setup.follow.delay??0)
      this.punchLead=setup.start<this.captureFrom
      this.recordedTo=this.captureFrom
      this.timingOffset=this.capacity
      this.capacity+=marks
    }
    this.buffers = Array.from({ length: this.record ? POOL_SIZE : 0 },
      () => new Float32Array(this.capacity))
    if (this.record && setup.monitor) {
      try {
        if (this.stereo && (setup.monitor.nam || setup.monitor.tuning)) throw Error('The amp requires mono input.')
        this.monitor = new InputMonitor(setup.monitor)
        if (this.stereo) this.monitorRight = new InputMonitor(setup.monitor)
      }
      catch { this.port.postMessage({ type: 'monitor-muted' }) }
    }
    this.port.onmessage = event => {
      if (event.data === 'stop') this.finish()
      else if (event.data?.type==='pulse' && this.follow) this.follow.pulse=event.data
      else if (event.data === 'mute-input') this.monitor = this.monitorRight = undefined
      else if(event.data?.type==='monitor-dry' && typeof event.data.dry==='boolean'){
        this.monitor?.bypass(event.data.dry)
        this.monitorRight?.bypass(event.data.dry)
      }
      else if (event.data?.type === 'touch') this.live?.touch(event.data)
      else if(event.data?.type==='playback-click' && !this.record && typeof event.data.enabled==='boolean')
        this.clickEnabled=event.data.enabled
      else if (event.data?.type === 'levels') this.live?.change(event.data.gains)
      else if (event.data?.type === 'mix-page') {
        if (!this.reader?.push(event.data)) this.finish('Invalid playback page. The saved source is unchanged.')
      }
      else if (event.data instanceof Float32Array && event.data.length === this.capacity &&
        this.buffers.length + (this.active ? 1 : 0) < POOL_SIZE) this.buffers.push(event.data)
    }
  }
  private flush() {
    const buffer = this.active
    if (!buffer || !this.pending) return
    if(this.timingOffset) buffer[this.timingOffset+Math.floor((this.pending-1)/resolution)]=this.timedFrames
    this.port.postMessage({ type: 'pcm', block:this.blocks++, through:this.samples, buffer, count: this.pending, rightOffset: this.stereo ? BLOCK_SIZE : 0, timingOffset:this.timingOffset }, [buffer.buffer])
    this.active = undefined
    this.pending = 0
    this.timedFrames=0
  }
  private finish(error?: string,inputLost=false) {
    if (this.finished) return
    this.finished = true
    if (this.pending && (!this.timingOffset || this.timedFrames)) this.flush()
    this.port.postMessage({ type: 'end', frame: this.frame, blocks:this.blocks, error, inputLost })
  }
  // Pair each dry input interval with the compensated cursor that was heard.
  // The last block may be short. A single transfer includes both its PCM and
  // cumulative timing at each 128-sample boundary, before monitor or click.
  private captureTimed(input:Float32Array[],block:number,
    position:number,speed:number,advance:number,frames:number){
    for(let i=0;i<block;i++){
      const boundary=i+1>=frames?this.frame+advance:Math.floor(position+(i+1)*speed)
      const through=this.captureCursor!.next(Math.min(this.limit,boundary))
      if(through<this.captureFrom || (through===this.captureFrom && this.punchLead)) continue
      const target=this.active??=this.buffers.pop()
      if(!target){
        this.finish('Storage fell behind. The complete recording blocks were kept.')
        return
      }
      for(let c=0;c<this.selected.length;c++)
        target[c*BLOCK_SIZE+this.pending]=input[this.selected[c]][i]
      this.samples++
      this.timedFrames+=through-this.recordedTo
      this.recordedTo=through
      if(++this.pending%resolution===0)
        target[this.timingOffset+this.pending/resolution-1]=this.timedFrames
      if(this.pending===BLOCK_SIZE) this.flush()
      if(through>=this.limit) return
    }
  }
  private validInput(input:Float32Array[],block:number){
    // Validate all selected pins before copying any part of the quantum.
    for(let c=0;c<this.selected.length;c++){
      const channel=input[this.selected[c]]
      if(!channel || channel.length<block){
        this.finish('Incomplete microphone block. Previous audio was kept.',!channel)
        return false
      }
      for(let i=0;i<block;i++) if(!Number.isFinite(channel[i])){
        this.finish('Invalid microphone samples. Previous audio was kept.')
        return false
      }
    }
    return true
  }
  private chase(head:FollowHead,out:Float32Array[],input:Float32Array[]){
    const block=out[0].length
    if(this.record){
      if(!this.validInput(input,block)) return false
      if(this.frame>=this.limit){
        this.captureTimed(input,block,this.limit,0,0,0)
        if(this.recordedTo>=this.limit) this.finish()
        return !this.finished
      }
    }
    const speed=head.speed(currentFrame,this.frame,block)
    if(!speed) return true
    if(speed<0){
      this.finish(speed===-1?'Lost external MIDI clock.':'Keep external speed between half and twice the project tempo.')
      return false
    }
    const at=head.sourceAt(this.frame),count=Math.max(0,Math.min(this.limit-at,head.need(block)))
    const scratch=head.buffers
    for(let c=0;c<scratch.length;c++) scratch[c].fill(0,0,count)
    if(count && !this.reader?.render(at,scratch[0],scratch[1],count,scratch)){
      this.finish('Playback could not follow the external clock.')
      return false
    }
    const position=head.position(this.frame)
    const frames=Math.min(block,Math.ceil((this.limit-position)/speed))
    if(this.tick%4===0)
      this.port.postMessage({type:'motion',frame:this.frame,sample:currentFrame,speed})
    const advance=head.write(out,count,frames)
    if(this.record){
      this.captureTimed(input,block,position,speed,advance,frames)
      if(this.finished) return false
      this.monitorInput(input[this.selected[0]],input[this.selected[1]],out,frames)
    }
    if(this.clickEnabled) this.syncClick?.mix(position,speed,frames,out)
    for(let c=0;c<out.length;c++){
      for(let i=0;i<frames;i++) out[c][i]=Math.max(-1,Math.min(1,out[c][i]))
      if(frames<block) out[c].fill(0,frames)
    }
    this.frame=Math.min(this.limit,this.frame+advance)
    if(this.frame>=this.limit && (!this.record || this.recordedTo>=this.limit)) this.finish()
    else if(++this.tick%12===0){
      this.port.postMessage({type:'position',frame:this.frame,voicedPeriod:this.monitor?.voicedPeriod,peaks:this.live?.meterPacket()})
      this.live?.peaks.fill(0)
    }
    return !this.finished
  }
  private monitorInput(source:Float32Array,other:Float32Array|undefined,out:Float32Array[],frames:number){
    if (this.monitor && (!this.monitor.mix(source, out[0], this.stereo ? undefined : out[1], frames) ||
      (other && !this.monitorRight?.mix(other, out[1], undefined, frames)))) {
      this.monitor = undefined
      this.port.postMessage({ type: 'monitor-muted' })
    }
  }
  process(inputs: Float32Array[][], outputs: Float32Array[][]) {
    if (this.finished) return false
    const out = outputs[0]
    const input=inputs[0]
    const source=input?.[this.selected[0]]
    const other=this.stereo?input?.[this.selected[1]]:undefined
    if (this.record && this.mode !== 'mono' && inputs[0]?.length && inputs[0].length !== this.inputWidth) {
      this.finish('The recording input lost a channel. Previous audio was kept.',true)
      return false
    }
    if (this.record) {
      // Only the initial graph connection may wait for the first quantum.
      // The clock and monitor can start before punch-in writes any samples.
      if (!source) {
        if (this.inputSeen || ++this.tick > 800) this.finish('Microphone input was interrupted.',true)
        return !this.finished
      }
      this.inputSeen=true
    }
    if(this.follow) return this.chase(this.follow,out,input)
    if(this.lead>0) {
      if(this.first){
        this.first=false
        // Align to an integer number of actual quanta, even on devices
        // whose worklet block length differs from the usual 128.
        this.lead=Math.ceil(this.lead/out[0].length)*out[0].length
        this.port.postMessage({type:'anchor',sample:currentFrame+this.lead})
      }
      if(this.intro){
        const {plan,frames}=this.intro
        const at=frames-this.lead,size=out[0].length
        if(this.clickPair<=0)mixClicks(plan,at,size,out[0],out[1])
        const ch=Math.abs(this.clickPair)*2
        if(ch)mixClicks(plan,at,size,out[ch],out[ch+1])
        const beats=Math.max(0,Math.ceil((this.lead-size)*plan.beatsPerFourMinutes/(48000*240)))
        if(beats!==this.lastBeat){
          this.lastBeat=beats
          this.port.postMessage({type:'count-in',beats})
        }
      }
      this.lead-=out[0].length
      return true
    }
    const frames = Math.min(this.limit - this.frame, out[0].length)
    if(this.record && !this.validInput(input,frames)) return false
    if (this.reader) {
      if (!this.reader.render(this.frame, out[0], out[1], frames,out)) {
        this.finish('Playback could not keep up. Stopped before the missing audio.')
        return false
      }
    } else this.mixer!.render(this.frame, out[0], out[1])
    if (this.record) {
      let copied = Math.min(frames, Math.max(0, this.captureFrom - this.frame))
      while (copied < frames) {
        const target = this.active ??= this.buffers.pop()
        if (!target) {
          this.frame += copied
          this.finish('Storage fell behind. The complete recording blocks were kept.')
          return false
        }
        const count = Math.min(frames - copied, BLOCK_SIZE - this.pending)
        for(let c=0;c<this.selected.length;c++) {
          const channel=input[this.selected[c]],offset=c*BLOCK_SIZE+this.pending
          for(let i=0;i<count;i++) target[offset+i]=channel[copied+i]
        }
        copied += count
        this.pending += count
        this.samples += count
        if (this.pending === BLOCK_SIZE) this.flush()
      }
    }
    if(this.record) this.monitorInput(source,other,out,frames)
    // The click goes to the monitor only. Neither export nor the mic journal contains it.
    if(this.clickEnabled && this.click){
      if(this.clickPair<=0) mixClicks(this.click,this.frame,frames,out[0],out[1],this.loop)
      const ch=Math.abs(this.clickPair)*2
      if(ch) mixClicks(this.click,this.frame,frames,out[ch],out[ch+1],this.loop)
    }
    for(let c=2;c<out.length;c++){
      const lane=out[c]
      for(let i=0;i<frames;i++) lane[i]=Math.max(-1,Math.min(1,lane[i]))
    }
    for (let i = frames; i < out[0].length; ++i) out[0][i] = out[1][i] = 0
    this.frame += frames
    if (this.frame >= this.limit) this.finish()
    else if (++this.tick % 12 === 0) {
      this.port.postMessage({ type: 'position', frame: this.frame, voicedPeriod:this.monitor?.voicedPeriod, peaks:this.live?.meterPacket() })
      this.live?.peaks.fill(0)
    }
    return !this.finished
  }
}
registerProcessor('studio-mixer', StudioProcessor)
