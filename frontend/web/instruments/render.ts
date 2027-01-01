import {usesMembers} from './mpe'
import {cc} from './controllerLanes'
import {performed} from './drumTiming'
import { stereoModel, kitDecayMs, localStep, patternFrames, pitchedPatch, sampleRate, validatePattern, type Pattern, type Voice } from './pattern'
import { performanceRuns, sourceLength, mixPerformance } from './expression'
import { factoryStudio,starters } from './starters'
import { ids, readSynth, type Synth } from './synth'
import { matrixFloats, releaseFrames, writeMatrix } from './matrix'
import { articulation, effectiveKit, factoryKit, lanes, pads, readKit, type Kit } from './kit'
import { readAcoustic, type Acoustic } from './acoustic'
import engine from './voices.wasm?url'

const defaultKit=factoryKit('Studio kit')
const voiceId: Record<Voice, number> = { keys: 0, pluck: 1, bass: 2, drums: 3, organ: 4, pad: 5, lead: 6, bell: 7 }

// Events sharing a frame are applied in order: release, controllers,
// attack, then per-note gestures. All timing stays on the output clock.
type StudioEvent=[frame:number,type:number,pitch:number,value:number,pressure:number,slide:number]
const semitones=(bend:number,range:number)=>range*bend/(bend<0?8192:8191)
function studioEvents(pattern:Pattern) {
  const events:StudioEvent[]=[]
  for(const {step,lane,value} of pattern.controls??[]){
    const frame=localStep(pattern,step)
    if(lane==='bend')events.push([frame,2,0,semitones(value,2),0,0])
    else if(lane==='pressure')events.push([frame,6,0,value,0,0])
    else events.push([frame,3,cc[lane],value,0,0])
  }
  for(const note of performed(pattern)){
    const {step,length,pitch,velocity}=note
    const stop=localStep(pattern,step+length)
    events.push([localStep(pattern,step),4,pitch,velocity,0,0])
    if(pattern.voice!=='drums'||note.hit?.gate)events.push([stop,note.hit?.gate?1:0,pitch,0,0,0])
    for(const point of note.mpe??[]){
      const frame=localStep(pattern,step+point.at/4)
      if(frame<stop)events.push([frame,5,pitch,semitones(point.bend,48),point.pressure/127,(point.slide-64)/128])
    }
  }
  const priority=[0,1,2,3,4,5,3] // channel pressure also precedes attack
  return events.sort((a,b)=>a[0]-b[0]||priority[a[1]]-priority[b[1]])
}

// One timing contract for worker admission and synthesis. Percussion owns
// the entire decay, while held tones have a gate followed by a release.
export function previewTiming(starter:string,pitch:number,settings=factoryStudio(starter)){
  const rise=settings.attack
  const gate=rise?Math.round(sampleRate*(1.4+rise/1000)):21600
  const frames=starters[starter].voice==='drums'?Math.round(sampleRate*kitDecayMs(pitch)/1000):
    gate+Math.ceil(sampleRate*settings.release/1000)
  return {gate,frames}
}

// The original Soft pad needs 450 ms to reach its peak. Let
// explicit auditions reach the programmed peak before releasing the key.
// A matrix can extend the envelope to 80 s, so cap just the preview.
export function classicTiming(patch:Synth|Acoustic,short=false) {
  const rise='attackMs' in patch?patch.attackMs:0
  const gate=short?16800:Math.round(sampleRate*(.45+rise/1000))
  const tail=Math.min(releaseFrames(patch),sampleRate*(short ? .15 : 5))
  return {gate,frames:gate+tail}
}

export class VoiceBank {
  private memory: WebAssembly.Memory
  private studioData:(count:number)=>number
  private studioRender:(...args:number[])=>number
  private perNote:(length:number)=>number
  private render: (voice: number, pitch: number, frames: number, velocity: number) => number

  private kitHit: (...args:number[])=>number
  private acousticNote: (...args:number[])=>number
  private synthData: (count:number)=>number
  private synthNote: (pitch:number,velocity:number,gate:number,count:number)=>number

  private matrixNote: VoiceBank['synthNote']

  constructor(module: WebAssembly.Module) {
    const exports = new WebAssembly.Instance(module).exports
    const initialize = exports._initialize as () => void
    initialize()
    this.memory = exports.memory as WebAssembly.Memory
    this.studioData=exports.studioData as typeof this.studioData
    this.studioRender=exports.studioRender as typeof this.studioRender
    this.perNote=exports.perNote as typeof this.perNote
    this.render = exports.render as typeof this.render
    this.kitHit = exports.kitHit as typeof this.kitHit
    this.acousticNote = exports.acousticNote as typeof this.acousticNote
    this.synthData = exports.synthData as typeof this.synthData
    this.synthNote = exports.synthNote as typeof this.synthNote
    this.matrixNote = exports.matrixNote as typeof this.synthNote
  }

  // The WASM scratch buffer is shared between calls. Never return this view to
  // an output device or transfer it. Both consumers copy before the next note.
  private voice(voice: Voice, pitch: number, velocity: number, frames: number) {
    const address = this.render(voiceId[voice], pitch, frames, velocity)
    if (!address) throw Error('This note is outside the instrument range.')
    return new Float32Array(this.memory.buffer, address, frames)
  }

  private pitched(patch:Synth|Acoustic, pitch:number, velocity:number, gate:number, frames:number,
    runs?:ReturnType<typeof performanceRuns>) {
    const address=this.synthData(ids.length)
    if (!address) throw Error('Incompatible Basic Synth version.')
    const data=new Float32Array(this.memory.buffer,address,ids.length+4*128)
    // readValues rebuilds each snapshot in canonical parameter order.
    const synth='attackMs' in patch
    data.set(synth?ids.map(id=>patch[id]):Object.values(patch))
    if (synth && patch.matrix)
      writeMatrix(new Float32Array(this.memory.buffer,address+data.byteLength,matrixFloats),patch.matrix)
    let cursor=ids.length
    let left=frames
    if (runs) {
      for (const {width,ratio,from,to} of runs) {
        if (!left) break
        const n=Math.min(left,width)
        data[cursor++]=n
        data[cursor++]=ratio
        data[cursor++]=from
        data[cursor++]=to
        left-=n
      }
    } else {
      data.set([frames,1,1,1],cursor)
      cursor+=4
      left=0
    }
    if (left) throw Error('Incomplete Basic Synth controller data.')
    const count=(cursor-ids.length)/4
    const source=synth ? (patch.matrix?this.matrixNote:this.synthNote)(pitch,velocity,gate,count) :
      this.acousticNote(pitch,velocity,gate,count,Number('stringDecay' in patch))
    if (!source) throw Error('Invalid instrument note.')
    // Growing the arena detaches the old WASM view. Read back only now.
    return new Float32Array(this.memory.buffer,source,frames)
  }

  private hit(kit:Kit,pitch:number,velocity:number,frames:number) {
    const alias=articulation(pitch)
    const parent=alias?.parent??pitch
    const independent=kit.pieces.length===lanes.length
    const piece=kit.pieces[independent?lanes.indexOf(pitch):pads.indexOf(parent)]
    if (!piece) throw Error('Unknown drum pad.')
    const tuning=!independent&&pitch===50?Math.min(12,piece.pieceTuning+5):piece.pieceTuning
    const decay=!independent&&pitch===44?Math.max(.1,piece.pieceDecay/2):piece.pieceDecay
    const address=this.kitHit(parent,velocity,frames,independent?piece.style:alias?.style??piece.style,kit.tuning,kit.ambience,kit.hihatTightness,
      kit.punch,kit.velocityCurve,kit.outputGain,piece.pieceGain,tuning,decay)
    if (!address) throw Error('Invalid drum kit settings.')
    return new Float32Array(this.memory.buffer,address,frames)
  }

  private studio(starter:string,settings:Pattern['studio'],events:StudioEvent[],frames:number,wide=false) {
    const {colour,vibrato,glide,release,gain,attack=0}=settings??factoryStudio(starter)
    const ptr=this.studioData(events.length)
    if(!ptr)throw Error('Too many expression events.')
    const data=new Float32Array(this.memory.buffer,ptr,events.length*6)
    events.forEach((e,i)=>data.set(e,i*6))
    const model=starters[starter].studio!.model
    const stereo=wide && stereoModel(model)
    const address=this.studioRender(model,colour,vibrato,glide,release,gain,frames,events.length,attack,Number(stereo))
    if(!address)throw Error('Invalid Studio voice settings.')
    // Copy both planes before the next voice can re-use or grow this arena.
    const planes=[new Float32Array(this.memory.buffer,address,frames).slice()]
    if (stereo) planes.push(new Float32Array(this.memory.buffer,address+frames*4,frames).slice())
    return planes
  }

  studioPreview(starter:string,pitch:number,velocity:number,studio?:Pattern['studio'],short=false,wide=true) {
    const voice=starters[starter].voice
    const settings=studio??factoryStudio(starter)
    const rise=settings.attack
    // Unsupported live hosts get a bounded feedback hit. Keep the
    // saved envelope and full browser/Tone previews independent.
    if (short && rise)
      return this.studio(starter,{...settings,attack:Math.min(rise,200),release:Math.min(settings.release,300)},
        [[0,4,pitch,velocity,0,0],[21600,0,pitch,0,0,0]],38400,wide)
    // Tone and Browse hear the preset through the end of its envelope.
    // A drum one-shot ignores finger-up and owns its entire decay.
    const {gate,frames:duration}=previewTiming(starter,pitch,settings)
    const frames=short?Math.min(duration,38400):duration
    return this.studio(starter,studio,voice==='drums'?[[0,4,pitch,velocity,0,0]]:
      [[0,4,pitch,velocity,0,0],[gate,0,pitch,0,0,0]],frames,wide)
  }

  audition(voice: Voice, pitch: number, velocity: number, starter?:string, synth?:Synth, kit?:Kit, acoustic?:Acoustic, studio?:Pattern['studio'], short=false) {
    if (starter && starters[starter]?.studio)
      return this.studioPreview(starter,pitch,velocity,studio,short,false)[0]
    const chosen=effectiveKit(starter,kit?readKit(kit):undefined)
    if (chosen || (voice==='drums' && articulation(pitch)))
      return limit(this.hit(chosen??defaultKit,pitch,velocity,sampleRate)).slice()
    const patch=pitchedPatch(starter,synth&&readSynth(synth),acoustic&&readAcoustic(starter,acoustic))
    if (patch) {
      const {gate,frames}=classicTiming(patch,short)
      const hit=limit(this.pitched(patch,pitch,velocity,gate,frames)).slice()
      // A capped release, resonator or chorus may still carry energy.
      const fade=Math.min(frames-gate,240)
      for(let i=0;i<fade;i++)hit[frames-1-i]*=i/fade
      return hit
    }
    const sample=this.voice(voice, pitch, velocity, voice === 'drums' ? sampleRate : sampleRate / 2)
    return sample.slice()
  }

  renderPattern(input: Pattern) {
    return this.renderChannels(input,false)[0]
  }

  renderChannels(input:Pattern,wide=true) {
    const pattern = validatePattern(input)
    if (!pattern.notes.length) throw Error('Place at least one note to play this pattern.')
    if(pattern.starter && starters[pattern.starter].studio) {
      // SMF export assigns independent member channels to expressive
      // patterns. Use one voice per key in the single-channel print bank,
      // so a second finger never becomes a glide target for the first.
      const settings=pattern.studio??factoryStudio(pattern.starter)
      const independent=settings.glide>0 && pattern.notes.some(usesMembers)
      return this.studio(pattern.starter,independent?{...settings,glide:0}:settings,
        studioEvents(pattern),patternFrames(pattern),wide)
    }
    const samples = new Float32Array(patternFrames(pattern))
    const {voice}=pattern
    const notes=performed(pattern)
    const lanes = pattern.controls && performanceRuns(pattern)
    const nextStrike = new Map<number,number>()
    const patch=pitchedPatch(pattern.starter,pattern.synth,pattern.acoustic)
    const kit=effectiveKit(pattern.starter,pattern.kit)
    const boundaries = patch && new Array<number>(notes.length)
    if (boundaries) for (let i=notes.length-1;i>=0;i--) {
      boundaries[i]=nextStrike.get(notes[i].pitch) ?? samples.length
      nextStrike.set(notes[i].pitch,localStep(pattern,notes[i].step))
    }
    for (let i = 0; i < notes.length; i++) {
      const { step, pitch, length, velocity } = notes[i]
      const start = localStep(pattern, step)
      let end = localStep(pattern, step + length)
      if (voice === 'drums') {
        // One-shot percussion can ring beyond its step. Choke the open hat
        // with the next closed hit, and release at the loop boundary.
        end = Math.min(start + sampleRate * (kit ? 2 : 1), samples.length,notes[i].hit?.gate?end:Infinity)
        for (let j = i + 1; j < notes.length; j++) {
          const next = notes[j]
          if (next.pitch === pitch || (pitch === 46 && (next.pitch === 42 || next.pitch === 44) && next.step > step)) {
            end = Math.min(end, localStep(pattern, next.step))
            break
          }
        }
      }
      if (kit || (voice==='drums' && articulation(pitch))) {
        const source=this.hit(kit??defaultKit,pitch,velocity,end-start)
        for (let j=0;j<source.length;j++) samples[start+j]+=source[j]
        continue
      }
      // Controllers are aligned to grid cells. Fractional attacks and
      // releases must consume just the covered frames of each cell. A
      // patched instrument also needs controllers through its release tail.
      let runs:typeof lanes
      if(lanes){
        const first=Math.floor(step)
        runs=[]
        const limit=patch?samples.length:end
        let cell=localStep(pattern,first)
        for(let index=first;index<lanes.length && cell<limit;index++){
          const run=lanes[index]
          const next=cell+run.width
          const width=Math.min(next,limit)-Math.max(cell,start)
          if(width>0)runs.push(width===run.width?run:{...run,width})
          cell=next
        }
      }
      const gestures=notes[i].mpe
      if(gestures){
        const table=new Float32Array(this.memory.buffer,this.perNote(gestures.length),4*gestures.length)
        let at=0
        for(const g of gestures){
          // Plain voices also apply master bend by resampling. Map the
          // member point into that source clock before rendering.
          let frame=localStep(pattern,step+g.at/4)-start
          if(runs&&!patch){
            let pos=0
            for(const run of runs){
              if(frame<=0)break
              const n=Math.min(frame,run.width)
              pos+=n*run.ratio
              frame-=n
            }
            frame=Math.round(pos)
          }
          table[at++]=frame
          table[at++]=2**(4*g.bend/(g.bend<0?8192:8191))
          table[at++]=g.pressure/127
          table[at++]=(g.slide-64)/64
        }
      }
      try{
        if (patch && boundaries) {
          const gate=end-start
          const frames=Math.min(boundaries[i]-start,gate+releaseFrames(patch))
          const source=this.pitched(patch,pitch,velocity,gate,frames,runs)
          for (let j=0;j<frames;j++) samples[start+j]+=source[j]
          continue
        }
        const source = this.voice(voice, pitch, velocity, runs ? sourceLength(runs) : end-start)
        if (runs) mixPerformance(samples,start,source,runs)
        else for (let j = 0; j < source.length; j++) samples[start + j] += source[j]
      }finally{if(gestures) this.perNote(0)}
    }
    return [limit(samples)]
  }
}

function limit(samples:Float32Array) {
  let peak = 0
  for (let i = 0; i < samples.length; i++) peak = Math.max(peak, Math.abs(samples[i]))
  if (!Number.isFinite(peak)) throw Error('Instrument returned invalid audio.')
  if (peak > 0.94) for (let i = 0; i < samples.length; i++) samples[i] *= 0.94 / peak
  return samples
}

export async function loadVoices() {
  const response = await fetch(engine)
  if (!response.ok) throw Error('The local instruments are unavailable.')
  return new VoiceBank(await WebAssembly.compile(await response.arrayBuffer()))
}
