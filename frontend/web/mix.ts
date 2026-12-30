import {DuckFollower,duckRoutes,type DuckRoute} from './ducking'
import {AssistedStrip,type ChannelStripSettings} from '../src/utils/assistedStrip'
import {StereoFinish} from '../src/utils/masterFinish'
import {ToneFilter,toneGains} from './render/tone'
import { rampAt, type Level } from './clipLevel'
import { channelSample, type Inserts } from './channels'
import type { SendLines } from './sendAutomation'
import { signalPath } from './groups'
import { end, type Session, type Media, type Sound, type Source, type Point } from './session'

interface Input<T> { detector?:number; follower?:number; duck?:DuckRoute; strip?:ChannelStripSettings; layerBus?:number; sendLines?:SendLines; inserts?:Inserts; level?:Level; origin?:number; mono?:boolean; panLine?:Point[]; start: number; stop: number; offset: number; sound: T; gain: number; left?: number; right?: number; busPan?: number; pan?: number; automation?: Point[] }
export type Voice = Input<Sound>
export type SourceVoice = Input<Source> & { clipId: string }

export function sourceVoices(session: Session, media: Media): SourceVoice[] {
  const solo = session.tracks.some(t => t.soloed)
  const ducks=duckRoutes(session.tracks)
  const keys=new Set(ducks.map(route=>route?.input))
  // Key-only voices are silent. The read cache shares their pages with
  // audible main and send paths, even when rendering selected tracks.
  const detectors:SourceVoice[]=session.tracks.flatMap((t,i)=>keys.has(i)?t.clips.filter(c=>!c.level?.muted).map(c=>({
    detector:i,clipId:c.id,start:c.start,origin:c.start,stop:c.start+c.length,offset:c.offset,
    sound:media.get(c.asset)!,level:c.level,gain:0
  })):[])
  const output:SourceVoice[]=session.tracks.flatMap((t,channel) => [undefined,...t.sends??[]].flatMap((send,route)=>{
    const path=signalPath(session,t,solo,send)
    if (!path.gain) return []
    const inserts=!send?.preFx && t.inserts && !t.inserts.bypass && t.inserts.mix ? t.inserts : undefined
    // Preserve the dry sum seen by the live channel insert. Saturating
    // individual layers before adding them changes the transfer curve.
    const strip=send?.preFx?undefined:t.assistedMix?.strip
    const needsSum=strip || t.layers && inserts && t.clips.some((c,i)=>i>0 &&
      t.clips[i-1].start+t.clips[i-1].length>c.start)
    const layerBus=needsSum ? 5*channel+route : undefined
    const bypass=path.pre || t.bypassAutomation
    const sendLines=send && !t.bypassAutomation?t.sendLines?.find(b=>b.bus===send.bus):undefined
    return t.clips.map(c => ({
      clipId: c.id, start: c.start, stop: c.start + c.length, offset: c.offset, sound: media.get(c.asset)!,
      origin:c.start, level:c.level, inserts, sendLines, layerBus, strip,
      ...(!send?.preFx && ducks[channel] && {duck:ducks[channel],follower:channel}),
      gain: c.level?.muted && layerBus===undefined ? 0 : (inserts||strip ? 1 : c.level?.gain ?? 1) * path.gain,
      mono:session.masterMono, left:path.left, right:path.right,
      automation: bypass ? undefined : t.automation,
      panLine: bypass ? undefined : t.panLine,
    }))
  }))
  return detectors.concat(output)
}

// A synchronous mix is only valid with already resident PCM. Never silently
// discard unprepared audio when a user opens a streamed project.
export function voices(session: Session, media: Media): Voice[] {
  return sourceVoices(session, media).map(voice => {
    const sound = voice.sound
    if (!Array.isArray(sound)) throw Error('This source needs the streaming renderer.')
    return { ...voice, sound }
  })
}

// Piecewise linear, held outside endpoints. No state left over from a seek.
export function valueAt(points: Point[], frame: number) {
  if (!points.length) return 1
  let lo = 0, hi = points.length
  while (lo < hi) {
    const mid = (lo + hi) >> 1
    if (points[mid].frame <= frame) lo = mid + 1
    else hi = mid
  }
  if (!lo) return points[0].gain
  const a = points[lo - 1], b = points[lo]
  return b ? a.gain + (b.gain - a.gain) * ((frame - a.frame) / (b.frame - a.frame)) : a.gain
}

interface Kernel {
  memory: WebAssembly.Memory
  planes(): number
  clear(n: number): void
  mix(start: number, count: number, gain: number): void
}

const BLOCK = 1024
export class Mixer {
  private readonly dsp: Kernel
  private readonly planes: Float32Array[]
  private readonly dryL=new Float32Array(BLOCK)
  private readonly dryR=new Float32Array(BLOCK)
  private readonly keys:({left:Float32Array;right:Float32Array}|undefined)[]=[]
  private readonly taps:{left:Float32Array;right:Float32Array}[]=[]
  private readonly followers:{key:{left:Float32Array;right:Float32Array};processor:DuckFollower;gain:Float32Array}[]=[]
  private readonly duckGains:Float32Array[]=[]
  private detectorFrame=-1
  private readonly strips:{filter:AssistedStrip;next:number}[]=[]
  constructor(wasm: WebAssembly.Module, readonly voices: Voice[], inputs:ReadonlyArray<Input<unknown>>=voices) {
    // One prepared strip per post-insert path, shared by its clip layers.
    for(const v of inputs){
      if(v.duck && v.follower!==undefined && !this.duckGains[v.follower]){
        let key=this.keys[v.duck.input]
        if(!key){
          key=this.keys[v.duck.input]={left:new Float32Array(BLOCK),right:new Float32Array(BLOCK)}
          this.taps.push(key)
        }
        const gain=this.duckGains[v.follower]=new Float32Array(BLOCK)
        this.followers.push({key,processor:new DuckFollower(v.duck),gain})
      }
      if(v.strip && v.layerBus!==undefined && !this.strips[v.layerBus])
        this.strips[v.layerBus]={filter:new AssistedStrip(v.strip),next:-1}
    }
    this.dsp = new WebAssembly.Instance(wasm).exports as unknown as Kernel
    this.planes = [0, 1, 2, 3].map(i =>
      new Float32Array(this.dsp.memory.buffer, this.dsp.planes() + i * BLOCK * 4, BLOCK))
  }

  resetStrips(){
    this.detectorFrame=-1
    for(const strip of this.strips)if(strip)strip.next=-1
  }

  // Page selection, seek and crop can remove individual voices. The retained
  // voices are still adjacent in routing order. Always sum in that order,
  // applying per-clip trims before channel processing and automation.
  private accumulate(voice:Voice,cursor:number,count:number,left:Float32Array=this.dryL,right:Float32Array=this.dryR) {
    if(voice.level?.muted) return
    const start=Math.max(cursor,voice.start)
    const end=Math.min(cursor+count,voice.stop)
    const a=voice.sound[0], b=voice.sound[1]??a
    const gain=Math.fround(voice.level?.gain??1)
    for(let frame=start;frame<end;frame++){
      const pos=frame-voice.start+voice.offset
      const ramp=voice.level?rampAt(voice.level,frame-(voice.origin??voice.start)):1
      left[frame-cursor]+=Math.fround(Math.fround(a[pos]*ramp)*gain)
      right[frame-cursor]+=Math.fround(Math.fround(b[pos]*ramp)*gain)
    }
  }

  // No allocations or I/O in the block loop. Read the actual worklet quantum size.
  render(start: number, left: Float32Array, right: Float32Array, clipOutput = true) {
    const planes = this.planes
    for (let block = 0; block < left.length; block += BLOCK) {
      const count = Math.min(BLOCK, left.length - block)
      this.dsp.clear(count)
      const cursor = start + block
      for(let i=0;i<this.taps.length;i++){
        this.taps[i].left.fill(0,0,count)
        this.taps[i].right.fill(0,0,count)
      }
      let v=0
      while(v<this.voices.length && this.voices[v].detector!==undefined){
        const voice=this.voices[v++]
        const key=this.keys[voice.detector!]
        if(key)this.accumulate(voice,cursor,count,key.left,key.right)
      }
      for(let i=0;i<this.followers.length;i++){
        const {processor,key,gain}=this.followers[i]
        if(this.detectorFrame!==cursor)processor.reset()
        for(let j=0;j<count;j++)gain[j]=processor.sample(key.left[j],key.right[j])
      }
      this.detectorFrame=cursor+count
      for (; v < this.voices.length; ++v) {
        const voice = this.voices[v]
        const layered=voice.layerBus!==undefined
        const first = layered?cursor:Math.max(cursor, voice.start)
        const frames = layered?count:Math.min(cursor + count, voice.stop) - first
        if (frames <= 0) continue
        if(layered) {
          this.dryL.fill(0,0,count)
          this.dryR.fill(0,0,count)
          this.accumulate(voice,cursor,count)
          while(v+1<this.voices.length && this.voices[v+1].layerBus===voice.layerBus) {
            this.accumulate(this.voices[++v],cursor,count)
          }
        }
        const from = layered?0:first - voice.start + voice.offset
        const a = layered?this.dryL:voice.sound[0], b = layered?this.dryR:voice.sound[1] ?? a
        const pan = voice.pan ?? 0
        const group = voice.busPan ?? 0
        const l = voice.left ?? (1 - Math.max(0, pan)) * (1 - Math.max(0,group))
        const r = voice.right ?? (1 + Math.min(0, pan)) * (1 + Math.min(0,group))
        const fx=voice.inserts
        const duck=voice.follower!==undefined?this.duckGains[voice.follower]:undefined
        const strip=voice.strip ? this.strips[voice.layerBus!] : undefined
        if(strip){
          if(strip.next!==cursor)strip.filter.reset()
          strip.next=cursor+frames
        }
        for (let i = 0; i < frames; ++i) {
          let scale = voice.automation?.length ? valueAt(voice.automation, first + i) : 1
          let x=a[from+i], y=b[from+i]
          if (fx) {
            // The same pre-insert clip signal as the packed worklet channel.
            const trim=!layered && voice.level ? voice.level.gain*rampAt(voice.level,first+i-(voice.origin??voice.start)) : 1
            const l0=x*trim, r0=y*trim
            x=channelSample(l0,r0,fx.width,fx.drive,fx.mix)
            y=channelSample(r0,l0,fx.width,fx.drive,fx.mix)
          } else if (!layered && voice.level) scale *= rampAt(voice.level,first+i-(voice.origin ?? voice.start))
          if(strip){
            strip.filter.sample(x,y)
            x=strip.filter.left
            y=strip.filter.right
          }
          // Absolute-frame automation stays aligned across cuts, seeks and disk pages.
          if(duck)scale*=duck[first-cursor+i]
          const balance = voice.panLine?.length ? valueAt(voice.panLine,first + i) : 0
          const send=voice.sendLines
          const sendPan=send?.panLine ? valueAt(send.panLine,first+i) : 0
          if (send?.automation) scale*=valueAt(send.automation,first+i)
          const leftSample = x * l * (1 - Math.max(0,balance)) * scale * (1-Math.max(0,sendPan))
          const rightSample = y * r * (1 + Math.min(0,balance)) * scale * (1+Math.min(0,sendPan))
          if (voice.mono) planes[0][i] = planes[1][i] = (leftSample + rightSample) * .5
          else { planes[0][i] = leftSample; planes[1][i] = rightSample }
        }
        this.dsp.mix(first - cursor, frames, voice.gain)
      }
      // Playback is limited as before. Offline exports need original headroom
      // for linked normalization, mono fold-down and IEEE float files.
      if (!clipOutput) {
        left.set(planes[2].subarray(0, count), block)
        right.set(planes[3].subarray(0, count), block)
        continue
      }
      for (let i = 0; i < count; ++i) {
        left[block + i] = Math.max(-1, Math.min(1, planes[2][i]))
        right[block + i] = Math.max(-1, Math.min(1, planes[3][i]))
      }
    }
  }
}

export function mixdown(wasm: WebAssembly.Module, session: Session, media: Media) {
  const count = end(session)
  const stereo = [new Float32Array(count), new Float32Array(count)]
  const tone=session.tone&&!session.tone.bypass?toneGains(session.tone):undefined
  new Mixer(wasm, voices(session, media)).render(0, stereo[0], stereo[1],!tone)
  if(tone&&session.tone?.finish){
    const finish=new StereoFinish(session.tone.finish,session.tempo??120)
    for(let i=0;i<count;i++){
      finish.sample(stereo[0][i],stereo[1][i],tone[2])
      stereo[0][i]=finish.left;stereo[1][i]=finish.right
    }
  }else if(tone) for(const pcm of stereo){
    const filter=new ToneFilter()
    for(let i=0;i<pcm.length;i++) pcm[i]=Math.max(-1,Math.min(1,filter.sample(pcm[i],tone)))
  }
  return stereo
}
