import {StereoFinish,type Finish} from '../../src/utils/masterFinish'
import {ToneFilter,toneGains} from '../render/tone'
import { Mixer, sourceVoices, type Voice, type SourceVoice } from '../mix'
import { isDisk, readFrames, validate, type DiskSound, type Sound } from '../session'
import type { Snapshot } from '../library'
import { writeAudio } from '../render/write'
import type { RenderOptions, RenderItem } from '../render/plan'
import { checkSpan, projectFrame, type Span } from './range'
import { PAGE_FRAMES, type Page } from './reader'

// One producer per worker. Independent requests use absolute timeline frames,
// including seeks into trimmed sources and across automation points.
export class PageMixer {
  private readonly inputs: SourceVoice[]
  private readonly prepared: Voice[] = []
  private readonly mixer: Mixer
  private active = false
  private readonly tone?:number[]
  private readonly profile?:Finish
  private readonly tempo:number
  private finish?:StereoFinish
  private last?:RenderItem
  private cursor=-1
  private filters=[new ToneFilter(),new ToneFilter()]

  constructor(wasm: WebAssembly.Module, { doc, media }: Snapshot) {
    validate(doc, media)
    this.tempo=doc.tempo??120
    if(doc.tone&&!doc.tone.bypass) {
      this.tone=toneGains(doc.tone)
      this.profile=doc.tone.finish
    }
    this.inputs = sourceVoices(doc, media)
    this.mixer = new Mixer(wasm, this.prepared, this.inputs)
  }

  async loopPage(start: number, range: Span): Promise<Page> {
    checkSpan(range, Number.MAX_SAFE_INTEGER)
    const left = new Float32Array(PAGE_FRAMES), right = new Float32Array(PAGE_FRAMES)
    let written = 0
    while (written < PAGE_FRAMES) {
      const first = projectFrame(range, start + written)
      const part = await this.page(first, Math.min(range.to, first + PAGE_FRAMES - written))
      left.set(part.left, written)
      right.set(part.right, written)
      written += part.left.length
    }
    return { type: 'mix-page', start, left, right, final: false }
  }

  async page(start: number, stop: number, output?: RenderItem): Promise<Page> {
    if (this.active || !Number.isSafeInteger(start) || !Number.isSafeInteger(stop) || start < 0 || stop <= start)
      throw Error('Invalid streaming range or concurrent mix request.')
    const next = Math.min(start + PAGE_FRAMES, stop)
    // A silent path can still own a smoothing envelope or filter decay from
    // the preceding page. Keep one silent placeholder for its dry sum, with
    // no disk read, until the next real span. Preserve route order.
    const spans:SourceVoice[]=[]
    let active:number|undefined
    for(const voice of this.inputs){
      if(voice.detector===undefined && output?.ids && !output.ids.has(voice.clipId)) continue
      if(voice.start<next&&voice.stop>start) spans.push(voice)
      else if(voice.strip&&active!==voice.layerBus)
        spans.push({...voice,sound:[],start,stop:start})
      active=voice.layerBus
    }
    const reads = new Map<DiskSound, Map<number, Promise<Sound>>>()
    // Shared clips read one identical source span. Release the cache with
    // this page, never with the lifetime of the transport or export.
    async function prepare(v: SourceVoice): Promise<Voice> {
      if (!isDisk(v.sound)) return { ...v, sound: v.sound }
      const first = Math.max(start, v.start), last = Math.min(next, v.stop)
      const offset = v.offset + first - v.start
      const length = last - first
      const key = offset * (PAGE_FRAMES + 1) + length
      let cache = reads.get(v.sound)
      if (!cache) { cache = new Map(); reads.set(v.sound, cache) }
      let ready = cache.get(key)
      if (!ready) {
        ready = readFrames(v.sound, offset, length)
        cache.set(key, ready)
      }
      return { ...v, start: first, stop: last, sound: await ready, offset: 0 }
    }

    this.active = true
    try {
      // Limit outstanding Blob reads even if a page holds hundreds of edits.
      // Preserve track order regardless of which storage operation wins.
      for (let i = 0; i < spans.length; i += 8) {
        this.prepared.push(...await Promise.all(spans.slice(i, i + 8).map(prepare)))
      }
      const left = new Float32Array(next - start), right = new Float32Array(next - start)
      const discontinuity=start!==this.cursor||this.last!==output
      if(discontinuity)this.mixer.resetStrips()
      this.cursor=next
      this.last=output
      this.mixer.render(start, left, right, !output && !this.tone)
      if(this.tone&&!(output?.ids&&this.profile)){
        if(discontinuity) {
          this.filters=[new ToneFilter(),new ToneFilter()]
          if(this.profile) this.finish=new StereoFinish(this.profile,this.tempo)
        }
        if(this.finish) {
          for(let i=0;i<left.length;i++){
            this.finish.sample(left[i],right[i],this.tone[2])
            left[i]=this.finish.left;right[i]=this.finish.right
          }
        } else for(const [c,plane] of [left,right].entries()){
          for(let i=0;i<plane.length;i++){
            const sample=this.filters[c].sample(plane[i],this.tone)
            plane[i]=output?sample:Math.max(-1,Math.min(1,sample))
          }
        }
      }
      for (let i = 0; i < left.length; i++) {
        if (!Number.isFinite(left[i]) || !Number.isFinite(right[i])) throw Error('Invalid source samples.')
      }
      return { type: 'mix-page', start, left, right, final: next === stop }
    } finally {
      this.prepared.length = 0
      this.active = false
    }
  }
}

export async function renderWav(wasm: WebAssembly.Module, state: Snapshot,
  progress?: (fraction: number) => void, range?: Span, options?: RenderOptions) {
  const mixer = new PageMixer(wasm, state)
  return writeAudio(state.doc, mixer, progress, range, options)
}
