import {nativeBridge,type FinishWindowRequest} from '../services/NativeBridge'
import {stripParameters} from './assistedStrip'
import {finishParameters,type Finish} from './masterFinish'
import {MasterMeter} from './masterMeter'
import {filter,locate,resample} from './uncompressedWave'
import {proposal,type Suggestion} from './mixProposal'

const rate=48000
export interface Passage {start:number;end:number}
export function previewPassage(end:number,cursor:number,range?:Passage|null):Passage {
  if(!(end>0&&Number.isFinite(end))) return {start:0,end:0}
  const useRange=range && range.start>=0 && range.start<end && range.end>range.start
  const start=useRange?range.start:Math.max(0,Math.min(cursor,end-8))
  return {start,end:Math.min(useRange?range.end:end,end,start+8)}
}

// Start both renders before the audition point so dynamics and returns can
// settle. The export renderer owns latency alignment. Trim on exact frames.
export function finishRequests(passage:Passage,bpm:number,finish:Finish|undefined,
    rows:Suggestion[],clarity:boolean) {
  const startFrame=Math.round(passage.start*rate)
  const from=Math.max(0,startFrame-rate*2)
  const endFrame=Math.round(passage.end*rate)
  if(!Number.isSafeInteger(startFrame) || !Number.isSafeInteger(endFrame) ||
    startFrame<0||endFrame-startFrame<1||endFrame-startFrame>rate*8)throw Error('Select up to eight seconds of audio.')
  const dry:FinishWindowRequest={start:from/rate,end:endFrame/rate}
  const tracks=rows.flatMap((t,i)=>{
    const next=proposal(t,clarity,i)
    if(t.pin||!next.changed)return []
    return [{id:next.id,db:next.db,pan:next.pan,strip:stripParameters(next.strip)}]
  })
  const wet:FinishWindowRequest={...dry,finish:finishParameters(finish,bpm),tracks}
  return {dry,wet,skip:startFrame-from,frames:endFrame-startFrame}
}

// At most three independent native reads per channel strip. Don't count a
// short clip three times or weight the second of two clips twice by accident.
export function analysisWindows<T extends {duration:number}>(clips:readonly T[]){
  if(!clips.length)return []
  const window=(clip:T,n:number)=>Array.from({length:n},(_,i)=>{
    const length=Math.min(2,clip.duration/n)
    const start=n===1?(clip.duration-length)/2:i*(clip.duration-length)/(n-1)
    return {clip,start,length}
  })
  if(clips.length===1)return window(clips[0],Math.min(3,Math.ceil(clips[0].duration/2)))
  if(clips.length===2){
    const extra=clips[0].duration>clips[1].duration?0:1
    return clips.flatMap((c,i)=>window(c,i===extra&&c.duration>2?2:1))
  }
  return [0,1,2].flatMap(i=>window(clips[Math.floor((i+.5)*clips.length/3)],1))
}

interface Measured {integrated?:number;rms:number;peakDb?:number}
export function previewLevels(a:Measured,b:Measured){
  if(!(a.rms>0||b.rms>0))throw Error('No sound in this passage. Choose another start position.')
  const relative=10**(-Math.max(0,a.peakDb??0,b.peakDb??0)/20)
  if(!(a.rms>0 && b.rms>0)){
    return {dry:relative,wet:relative,relative,label:'One side is silent · match unavailable'}
  }
  const weighted=a.integrated!==undefined && b.integrated!==undefined
  const x=weighted?a.integrated!:20*Math.log10(a.rms)
  const y=weighted?b.integrated!:20*Math.log10(b.rms)
  // Only attenuate. If either render is above full scale use the same
  // additional safety margin for both, preserving relative loudness.
  const target=Math.min(x,y)
  const margin=Math.max(0,(a.peakDb??0)+target-x,(b.peakDb??0)+target-y)
  return {dry:10**((target-x-margin)/20),wet:10**((target-y-margin)/20),relative,
    label:(weighted?'LUFS':'Short passage · RMS')+' · '+Math.abs(x-y).toFixed(1)+' dB difference'}
}

interface Clip extends Measured {buffer:AudioBuffer}
interface Voice {node:AudioBufferSourceNode;gain:GainNode}
const fade=.025

// The native queue admits one cancellable render at a time. A quick edit,
// close or reopen must drain the old request before starting the next one.
let renderTail=Promise.resolve()
export function finishQueueIdle(){return renderTail}
export function renderSerial(request:FinishWindowRequest,signal:AbortSignal){
  const next=renderTail.then(()=>{
    signal.throwIfAborted()
    return nativeBridge.renderFinishWindow(request,signal)
  })
  renderTail=next.then(()=>{},()=>{})
  return next
}

export function previewDecoder(){
  return typeof OfflineAudioContext==='function'?new OfflineAudioContext(2,1,rate):undefined
}

type PreviewSamples=Pick<AudioBuffer,'numberOfChannels'|'sampleRate'|'length'|'getChannelData'>
export async function decodePreview(decode:OfflineAudioContext|undefined,wav:string,signal:AbortSignal):Promise<PreviewSamples>{
  signal.throwIfAborted()
  if(wav.length>6*1024*1024)throw Error('Preview exceeds the audio buffer limit.')
  const raw=atob(wav)
  const bytes=new Uint8Array(raw.length)
  for(let i=0;i<bytes.length;i++)bytes[i]=raw.charCodeAt(i)
  if(decode)return decode.decodeAudioData(bytes.buffer)

  // Some WebViews provide no offline context. Read the bounded native WAV
  // directly, without creating a live output or requiring microphone access.
  const wave=await locate(new Blob([bytes]),signal)
  if(!wave)throw Error('Unsupported preview audio. Use an uncompressed WAV.')
  const {channels,frames,rate:sourceRate,stride,start,sample}=wave
  const length=Math.round(frames*rate/sourceRate)
  if(!length || frames>rate*10 || length>rate*10)throw Error('Invalid preview duration.')
  const kernel=sourceRate===rate?undefined:filter(sourceRate/rate)
  const view=new DataView(bytes.buffer)
  const planes:Float32Array<ArrayBuffer>[]=[]
  for(let ch=0;ch<channels;ch++){
    const input=new Float32Array(frames)
    for(let i=0;i<frames;i++){
      input[i]=sample(view,start+i*stride+ch*stride/channels)
      if(!Number.isFinite(input[i]))throw Error('Non-finite preview samples.')
    }
    if(!kernel){planes.push(input);continue}
    const plane=new Float32Array(length)
    for(let at=0;at<length;at+=16384){
      if(at)await new Promise(resolve=>setTimeout(resolve,0))
      signal.throwIfAborted()
      plane.set(resample(input,0,at,Math.min(length-at,16384),sourceRate,kernel,rate),at)
    }
    planes.push(plane)
  }
  return {numberOfChannels:channels,length,sampleRate:rate,getChannelData:ch=>planes[ch]}
}

async function excerpt(output:AudioContext,request:FinishWindowRequest,skip:number,frames:number,signal:AbortSignal):Promise<Clip>{
  const wav=await renderSerial(request,signal)
  signal.throwIfAborted()
  const audio=await decodePreview(previewDecoder(),wav,signal)
  signal.throwIfAborted()
  if(audio.numberOfChannels!==2 || audio.sampleRate!==rate || audio.length!==skip+frames)
    throw Error('The render window changed. Start the comparison again.')
  const buffer=output.createBuffer(2,frames,rate)
  const left=buffer.getChannelData(0),right=buffer.getChannelData(1)
  left.set(audio.getChannelData(0).subarray(skip))
  right.set(audio.getChannelData(1).subarray(skip))
  const meter=new MasterMeter()
  let sum=0
  for(let i=0;i<frames;i++){
    if(i>0 && i%32768===0){
      await new Promise(resolve=>setTimeout(resolve,0))
      signal.throwIfAborted()
    }
    const a=left[i],b=right[i]
    if(!Number.isFinite(a)||!Number.isFinite(b))throw Error('Non-finite preview samples. Check the effects chain.')
    sum+=a*a+b*b
    meter.read(a,b)
  }
  return {buffer,rms:Math.sqrt(sum/(2*frames)),...meter.finish()}
}

export class FinishPreview {
  private ctx=new AudioContext()
  private request?:AbortController
  private active?:{dry:Voice;wet:Voice;levels:ReturnType<typeof previewLevels>;origin:number}
  private cached?:{dry:Clip;key:string}
  private closed=false
  private original=false
  private match=true
  constructor(private interrupted:()=>void){}
  async resume(){
    await this.ctx.resume()
    if(this.closed)return
    this.ctx.onstatechange=()=>{
      if(!this.closed && this.ctx.state!=='running')this.interrupted()
    }
    if(this.ctx.state!=='running')throw Error('Cannot open the preview output.')
  }
  cancel(){
    this.request?.abort()
    this.request=undefined
  }
  close(){
    this.cancel()
    if(this.closed)return
    this.closed=true
    this.ctx.onstatechange=null
    this.active=undefined
    this.cached=undefined
    void this.ctx.close().catch(()=>{})
  }
  compare(original:boolean,match:boolean){
    this.original=original
    this.match=match
    if(!this.active)return
    const {dry,wet,levels,origin}=this.active
    const time=Math.max(origin,this.ctx.currentTime)
    this.ramp(dry,original?(match?levels.dry:levels.relative):0,time)
    this.ramp(wet,original?0:(match?levels.wet:levels.relative),time)
  }
  private ramp(voice:Voice,level:number,time:number){
    const param=voice.gain.gain
    param.cancelScheduledValues(time)
    param.setTargetAtTime(level,time,.005)
  }
  private voice(buffer:AudioBuffer,time:number,position:number):Voice{
    const gain=this.ctx.createGain(),node=this.ctx.createBufferSource()
    gain.gain.value=0
    node.buffer=buffer
    node.loop=true
    node.connect(gain).connect(this.ctx.destination)
    node.onended=()=>{node.disconnect();gain.disconnect()}
    node.start(time,position)
    return {node,gain}
  }
  async update(requests:ReturnType<typeof finishRequests>,valid:()=>boolean){
    this.cancel()
    const {signal}=this.request=new AbortController()
    const key=requests.dry.start+'/'+requests.skip+'/'+requests.frames
    const same=key===this.cached?.key
    const dry=same?this.cached!.dry:await excerpt(this.ctx,requests.dry,requests.skip,requests.frames,signal)
    signal.throwIfAborted()
    if(!valid())throw Error('The session changed. Restart the comparison.')
    const wet=await excerpt(this.ctx,requests.wet,requests.skip,requests.frames,signal)
    signal.throwIfAborted()
    if(!valid())throw Error('The session changed. Restart the comparison.')
    const levels=previewLevels(dry,wet)
    // Schedule both voices on one clock. Keep phase across draft edits and
    // reset only on a deliberate seek to another part of the song.
    const time=this.ctx.currentTime+.035
    const origin=same&&this.active?this.active.origin:time
    if(this.active){
      for(const v of [this.active.dry,this.active.wet]){
        this.ramp(v,0,time)
        v.node.stop(time+fade)
      }
    }
    const offset=(time-origin)%dry.buffer.duration
    this.cached={dry,key}
    this.active={dry:this.voice(dry.buffer,time,offset),wet:this.voice(wet.buffer,time,offset),origin,levels}
    this.compare(this.original,this.match)
    return levels.label+(levels.relative<1?' · Peak protection':'')
  }
}
