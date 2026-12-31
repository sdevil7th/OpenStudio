import {RATE,FRAME_LIMIT} from '../session'
import {waveHeader} from '../stream/containers'

// A narrow ISO BMFF writer for WebCodecs raw AAC-LC and a single optional
// AVC cover frame. One contiguous chunk per track, all times in session frames.
// No WebM data or ADTS headers are accepted as an MP4.
const bytes=(...n:number[])=>Uint8Array.from(n)
const u16=(n:number)=>bytes(n>>>8,n)
const u32=(n:number)=>bytes(n>>>24,n>>>16,n>>>8,n)
const ascii=(s:string)=>new TextEncoder().encode(s)
const zeros=(n:number)=>new Uint8Array(n)
function join(...parts:Uint8Array[]){
  const out=zeros(parts.reduce((n,b)=>n+b.length,0))
  let offset=0
  for(const p of parts){out.set(p,offset);offset+=p.length}
  return out
}
function box(type:string,...parts:Uint8Array[]){
  return join(u32(8+parts.reduce((n,p)=>n+p.length,0)),ascii(type),...parts)
}
const full=(t:string,...p:Uint8Array[])=>box(t,u32(0),...p)
const matrix=join(u32(65536),zeros(12),u32(65536),zeros(12),u32(1<<30))
const media=box('dinf',full('dref',u32(1),box('url ',u32(1))))
const aacConfig:AudioEncoderConfig={codec:'mp4a.40.2',sampleRate:RATE,numberOfChannels:2,bitrate:192000}
const aacDecoderConfig=():AudioDecoderConfig=>({codec:aacConfig.codec,sampleRate:RATE,numberOfChannels:2,description:bytes(0x11,0x90)})
const side=720
const avc:VideoEncoderConfig={codec:'avc1.42001f',width:side,height:side,bitrate:2000000,framerate:1,avc:{format:'avc'}}
function description(data:AllowSharedBufferSource,maximum:number){
  if(!data.byteLength || data.byteLength>maximum) throw Error('Invalid codec settings.')
  return ArrayBuffer.isView(data)
    ? new Uint8Array(data.buffer,data.byteOffset,data.byteLength).slice():new Uint8Array(data).slice()
}

// Accept only the length-prefixed AVC stream requested above. The still is
// a single independent frame. Do not package an empty or partial NAL unit.
function validStill(config:Uint8Array,frame:Uint8Array) {
  if(config.length<7 || config[0]!==1 || !(config[5]&31)) return false
  const width=1+(config[4]&3)
  if(width===3) return false
  let offset=6
  function parameterSets(count:number,type:number) {
    if(!count) return false
    for(let i=0;i<count;i++){
      if(offset+2>config.length) return false
      const length=config[offset]*256+config[offset+1]
      offset+=2
      if(!length || offset+length>config.length || (config[offset]&31)!==type) return false
      offset+=length
    }
    return true
  }
  if(!parameterSets(config[5]&31,7) || !parameterSets(config[offset++],8)) return false
  let independent=false
  for(let at=0;at<frame.length;){
    if(at+width>frame.length) return false
    let length=0
    for(let j=0;j<width;j++) length=256*length+frame[at++]
    if(!length || at+length>frame.length) return false
    if((frame[at]&31)===5) independent=true
    at+=length
  }
  return independent
}

const badAudio='The encoder returned incomplete or incompatible AAC. Save a WAV instead.'
// The MP4 sample table below assumes one 1024-frame AAC-LC access unit per
// callback. Detect missing, duplicate and reordered packets before publishing.
// Some devices start their timeline at zero, others at minus the priming delay.
function audioPacket(data:EncodedAudioChunk,previous:number|undefined,delay?:number) {
  if(!Number.isSafeInteger(data.byteLength) || data.byteLength<1 || data.byteLength>8192 ||
      data.type!=='key' || !Number.isSafeInteger(data.timestamp)) throw Error(badAudio)
  const frames=data.timestamp*RATE/1e6
  if(previous===undefined) {
    if(frames>1 || frames < -4097 || frames < -1 && delay!==undefined && Math.abs(frames+delay)>1)
      throw Error(badAudio)
  } else if(Math.abs((data.timestamp-previous)*RATE/1e6-1024)>1) throw Error(badAudio)
}

function audioSettings(config:AudioDecoderConfig,previous?:Uint8Array) {
  if(config.codec!=='mp4a.40.2' || config.numberOfChannels!==2 || config.sampleRate!==RATE) throw Error(badAudio)
  if(!config.description) return previous
  const next=description(config.description,64)
  // GASpecificConfig's frameLengthFlag must be zero for the fixed 1024
  // samples per packet. Core coder dependency and extension are unsupported.
  if(next.length<2 || next[0]!==17 || next[1]!==0x90 ||
      previous && (next.length!==previous.length || previous.some((v,i)=>next[i]!==v))) throw Error(badAudio)
  return next
}

function adts(packet:Uint8Array) {
  if(packet.length<7 || packet[0]!==255 || (packet[1]&0xf6)!==0xf0) return false
  const header=packet[1]&1?7:9
  const length=((packet[3]&3)<<11)|(packet[4]<<3)|(packet[5]>>5)
  return length>=header && length===packet.length
}

// Native codec calls can stall indefinitely even after close(). Limit each
// wait independently of the length of the recording. The caller owns cleanup.
function codecWait<T>(job:Promise<T>,signal:AbortSignal,timeout='Encoder did not respond. Save WAV or FLAC and the cover separately.') {
  return new Promise<T>((resolve,reject)=>{
    function dispose(){
      signal.removeEventListener('abort',abort)
      clearTimeout(timer)
    }
    function abort(){dispose();reject(signal.reason)}
    const timer=setTimeout(()=>{
      dispose()
      reject(Error(timeout))
    },10000)
    signal.addEventListener('abort',abort,{once:true})
    if(signal.aborted) abort()
    job.then(value=>{dispose();resolve(value)},reason=>{dispose();reject(reason)})
  })
}

// Some encoders timestamp their first AAC packet at zero despite adding
// priming samples. Measure the exact raw packet delay with a separate, silent
// (never played) local impulse probe. Never send project data to this probe.
async function priming(signal:AbortSignal){
  const unsupported='Cannot verify AAC encoder timing on this device. Save a WAV instead.'
  if(typeof AudioDecoder==='undefined')throw Error(unsupported)
  const impulse=1536,frames=8192
  let peak=0,index=-1,decoded=0,packets=0,failed=false
  let timestamp:number|undefined,config:Uint8Array|undefined
  const decoder=new AudioDecoder({error:()=>{failed=true},output:frame=>{
    try{
      if(frame.sampleRate!==RATE||frame.numberOfFrames!==1024||frame.numberOfChannels!==2)throw Error(unsupported)
      const samples=new Float32Array(frame.numberOfFrames)
      frame.copyTo(samples,{planeIndex:0,format:'f32-planar'})
      for(let i=0;i<samples.length;i++){
        const level=Math.abs(samples[i])
        if(level>peak){peak=level;index=decoded+i}
      }
      decoded+=samples.length
    }catch{failed=true}finally{frame.close()}
  }})
  let encoder:AudioEncoder|undefined
  try {
    signal.throwIfAborted()
    encoder=new AudioEncoder({error:()=>{failed=true},output:(data,meta)=>{
      if(failed) return
      try{
        if(packets>=16) throw Error(unsupported)
        audioPacket(data,timestamp)
        timestamp=data.timestamp
        if(meta?.decoderConfig) config=audioSettings(meta.decoderConfig,config)
        if(decoder.state==='unconfigured'){
          decoder.configure(meta?.decoderConfig??aacDecoderConfig())
        }
        decoder.decode(data)
        packets++
      }catch{failed=true}
    }})
    encoder.configure(aacConfig)
    const data=new Int16Array(frames*2)
    data[impulse*2]=data[impulse*2+1]=28000
    const input=new AudioData({format:'s16',sampleRate:RATE,numberOfChannels:2,numberOfFrames:frames,timestamp:0,data})
    try{encoder.encode(input)}finally{input.close()}
    await codecWait(encoder.flush(),signal)
    await codecWait(decoder.flush(),signal)
    const delay=index-impulse
    if(failed||decoded!==packets*1024||peak<.1||delay<0||delay>4096)throw Error(unsupported)
    return delay
  }catch{
    signal.throwIfAborted()
    throw Error(unsupported)
  }finally{
    if(encoder && encoder.state!=='closed') encoder.close()
    if(decoder.state!=='closed') decoder.close()
  }
}

async function videoCover(canvas:HTMLCanvasElement,signal:AbortSignal){
  let config:Uint8Array|undefined,chunk:Uint8Array|undefined,error:Error|undefined
  const encoder=new VideoEncoder({output:(data,meta)=>{
    if(error)return
    try {
      const settings=meta?.decoderConfig
      if(chunk || data.type!=='key' || data.timestamp!==0 || !data.byteLength || data.byteLength>8*1024*1024 ||
          !settings?.description || !/^avc1\./i.test(settings.codec) ||
          settings.codedWidth!==undefined && settings.codedWidth!==side ||
          settings.codedHeight!==undefined && settings.codedHeight!==side)
        throw Error('Invalid AVC cover frame.')
      config=description(settings.description,65536)
      chunk=zeros(data.byteLength)
      data.copyTo(chunk)
    } catch {error=Error('No AVC cover frame.')}
  },error:e=>{error=e}})
  try{
    signal.throwIfAborted()
    encoder.configure(avc)
    const picture=new VideoFrame(canvas,{timestamp:0})
    try{encoder.encode(picture,{keyFrame:true})}finally{picture.close()}
    await codecWait(encoder.flush(),signal)
    signal.throwIfAborted()
    if(error||!chunk||!config||!validStill(config,chunk)) throw Error('No AVC cover frame.')
    const entry=box('avc1',zeros(6),u16(1),zeros(16),u16(side),u16(side),u32(72<<16),u32(72<<16),
      u32(0),u16(1),zeros(32),u16(24),u16(65535),box('avcC',config))
    return {entry,chunk}
  }finally{if(encoder.state!=='closed')encoder.close()}
}

function track(audio:boolean,offset:number,entry:Uint8Array,sizes:number[],frames:number,delay=0){
  const length=audio?sizes.length*1024:frames
  const dimension=u32(audio?0:side<<16)
  const tkhd=box('tkhd',u32(7),zeros(8),u32(audio?1:2),u32(0),u32(frames),zeros(12),
    u16(audio?256:0),u16(0),matrix,dimension,dimension)
  const edits=box('edts',full('elst',u32(1),u32(frames),u32(delay),u32(65536)))
  const mdhd=full('mdhd',zeros(8),u32(RATE),u32(length),u16(0x55c4),u16(0))
  const hdlr=full('hdlr',u32(0),ascii(audio?'soun':'vide'),zeros(13))
  const header=audio?full('smhd',u32(0)):box('vmhd',u32(1),zeros(8))
  const table=zeros(sizes.length*4)
  const view=new DataView(table.buffer)
  sizes.forEach((s,i)=>view.setUint32(i*4,s))
  const stbl=box('stbl',full('stsd',u32(1),entry),full('stts',u32(1),u32(sizes.length),u32(audio?1024:frames)),
    full('stsc',u32(1),u32(1),u32(sizes.length),u32(1)),full('stsz',u32(0),u32(sizes.length),table),
    full('stco',u32(1),u32(offset)))
  return box('trak',tkhd,edits,box('mdia',mdhd,hdlr,box('minf',header,media,stbl)))
}

export class CodecUnavailable extends Error {
  readonly format:'aac'|'mp4'
  constructor(format:'aac'|'mp4',message:string){super(message);this.format=format}
}

// Probe capability and packet alignment before rendering potentially long mixes.
// Check availability without starting an encoder. Recheck on actual export.
async function supportsCompression(video:boolean,signal:AbortSignal){
  try{
    if(signal.aborted)return false
    if(video)return typeof VideoEncoder!=='undefined' && typeof VideoFrame!=='undefined' &&
      !!(await codecWait(VideoEncoder.isConfigSupported(avc),signal)).supported
    if(typeof AudioEncoder==='undefined'||typeof AudioDecoder==='undefined'||typeof AudioData==='undefined')return false
    // The delay probe requires a raw AAC-LC decoder as well as an encoder.
    // Ask about the same configuration before enabling either file type.
    const [encode,decode]=await codecWait(Promise.all([
      Promise.resolve().then(()=>AudioEncoder.isConfigSupported(aacConfig)),
      Promise.resolve().then(()=>AudioDecoder.isConfigSupported(aacDecoderConfig())),
    ]),signal)
    return encode.supported===true&&decode.supported===true
  }catch{return false}
}
export async function availableCompression(signal:AbortSignal){
  const [aac,video]=await Promise.all([supportsCompression(false,signal),supportsCompression(true,signal)])
  return {aac,mp4:aac&&video}
}

// Only a synthetic impulse and the optional still are sent to local WebCodecs.
export async function prepareCompression(signal:AbortSignal,canvas?:HTMLCanvasElement) {
  signal.throwIfAborted()
  if(!await supportsCompression(false,signal)){
    signal.throwIfAborted()
    throw new CodecUnavailable('aac','AAC encoder or timing checks unavailable. Save WAV or FLAC instead.')
  }
  let picture:Awaited<ReturnType<typeof videoCover>>|undefined
  if(canvas) {
    try {
      if(!await supportsCompression(true,signal))throw Error('No AVC encoder.')
      signal.throwIfAborted()
      picture=await videoCover(canvas,signal)
    } catch {
      signal.throwIfAborted()
      throw new CodecUnavailable('mp4','AVC encoder unavailable. Save PNG and audio separately.')
    }
  }
  try{return {picture,delay:await priming(signal)}}
  catch{
    signal.throwIfAborted()
    throw new CodecUnavailable('aac','Cannot verify AAC encoder timing on this device. Save a WAV instead.')
  }
}

export async function compressMix(wav:Blob,signal:AbortSignal,progress:(ratio:number)=>void,
    prepared:Awaited<ReturnType<typeof prepareCompression>>){
  const {picture,delay}=prepared
  signal.throwIfAborted()
  const read=(from:number,to:number)=>codecWait(wav.slice(from,to).arrayBuffer(),signal,
    'Reading the mix timed out. Try again or save a WAV instead.')
  const header=new Uint8Array(await read(0,44))
  const frames=(wav.size-44)/4
  if(!Number.isSafeInteger(frames)||frames<1||frames>FRAME_LIMIT||
      !waveHeader(2,frames,16).every((value,i)=>header[i]===value)) throw Error('Expected the stereo 48 kHz mix.')
  if(!Number.isSafeInteger(delay)||delay<0||delay>4096) throw Error(badAudio)
  signal.throwIfAborted()
  const chunks:Blob[]=[]
  const sizes:number[]=[]
  let config:Uint8Array|undefined,error:Error|undefined,timestamp:number|undefined
  let batch:Uint8Array<ArrayBuffer>[]=[]
  const maxPackets=Math.ceil((frames+delay*2)/1024)+1
  const encoder=new AudioEncoder({error:e=>{error=e},output:(data,meta)=>{
    if(error || signal.aborted)return
    try {
      if(sizes.length>=maxPackets)throw Error(badAudio)
      audioPacket(data,timestamp,delay)
      timestamp=data.timestamp
      if(meta?.decoderConfig) config=audioSettings(meta.decoderConfig,config)
      const packet=zeros(data.byteLength)
      data.copyTo(packet)
      if(adts(packet))throw Error(badAudio)
      batch.push(packet)
      sizes.push(packet.length)
      if(batch.length===256){chunks.push(new Blob(batch));batch=[]}
    } catch {error=Error(badAudio)}
  }})
  try{
    encoder.configure(aacConfig)
    for(let from=0;from<frames;from+=32768){
      signal.throwIfAborted()
      const length=Math.min(32768,frames-from)
      const data=await read(44+4*from,44+4*(from+length))
      signal.throwIfAborted()
      const input=new AudioData({format:'s16',sampleRate:RATE,numberOfChannels:2,numberOfFrames:length,
        timestamp:Math.round(from*1e6/RATE),data})
      try{encoder.encode(input)}finally{input.close()}
      const deadline=performance.now()+10000
      while(encoder.encodeQueueSize>6 && !error){
        if(performance.now()>deadline) throw Error('AAC encoder stalled. Save WAV or FLAC instead.')
        signal.throwIfAborted()
        await new Promise(resolve=>setTimeout(resolve,5))
      }
      if(error)throw error
      // Input completion is not delivery: flush can still stall or reject,
      // and only then can we validate the edit duration and construct moov.
      progress(.98*((from+length)/frames))
      signal.throwIfAborted()
    }
    // Flush a silent guard through encoders that omit their delayed tail.
    // The edit list hides both guard and priming, retaining exactly frames.
    if(delay){
      const tail=new AudioData({format:'s16',sampleRate:RATE,numberOfChannels:2,numberOfFrames:delay,
        timestamp:Math.round(frames*1e6/RATE),data:new Int16Array(delay*2)})
      try{encoder.encode(tail)}finally{tail.close()}
    }
    await codecWait(encoder.flush(),signal)
    signal.throwIfAborted()
    if(error)throw error
  }finally{if(encoder.state!=='closed')encoder.close()}
  if(sizes.length*1024<frames+delay)throw Error(badAudio)
  config??=bytes(0x11,0x90)
  const payload=new Blob([...chunks,...batch])
  const es=full('esds',bytes(3,23+config.length,0,1,0,4,15+config.length,0x40,0x15,0,24,0),
    u32(320000),u32(192000),bytes(5,config.length),config,bytes(6,1,2))
  const entry=box('mp4a',zeros(6),u16(1),zeros(8),u16(2),u16(16),u32(0),u32(RATE*65536),es)
  const ftyp=box('ftyp',ascii('isom'),u32(512),ascii('isomiso2mp41'))
  const offset=ftyp.length+8
  const moov=box('moov',full('mvhd',zeros(8),u32(RATE),u32(frames),u32(65536),u16(256),zeros(10),matrix,zeros(24),u32(3)),
    track(true,offset,entry,sizes,frames,delay),...(picture?[track(false,offset+payload.size,picture.entry,[picture.chunk.length],frames)]:[]))
  const file=new Blob([ftyp,u32(8+payload.size+(picture?.chunk.length??0)),ascii('mdat'),payload,
    ...(picture?[picture.chunk.slice()]:[]),moov],{type:picture?'video/mp4':'audio/mp4'})
  progress(1)
  return file
}

// Chromium can indefinitely defer an idle toBlob callback after a file
// download. Only encode our fixed-size graphic here, never imported media.
export function coverPng(canvas:HTMLCanvasElement){
  if(canvas.width!==side||canvas.height!==side) throw Error('Invalid cover size.')
  const prefix='data:image/png;base64,'
  const url=canvas.toDataURL('image/png')
  if(!url.startsWith(prefix)) throw Error('Could not create the cover.')
  const png=Uint8Array.from(atob(url.slice(prefix.length)),char=>char.charCodeAt(0))
  return new Blob([png],{type:'image/png'})
}

export function coverArt(title:string,color:string){
  const canvas=document.createElement('canvas')
  canvas.width=canvas.height=side
  const ctx=canvas.getContext('2d')!
  const bg=ctx.createLinearGradient(0,0,side,side)
  bg.addColorStop(0,'#081123');bg.addColorStop(1,color)
  ctx.fillStyle=bg;ctx.fillRect(0,0,side,side)
  ctx.fillStyle='#ffffffc0';ctx.font='bold 22px system-ui'
  ctx.fillText('OpenStudio',52,76)
  for(let i=0;i<60;i++){
    const h=15+Math.sin(.053*i)**2*(70+145*Math.cos(.41*i)**2)
    ctx.fillRect(62+10*i,320-h/2,5,h)
  }
  ctx.fillStyle='white';ctx.font='bold 44px system-ui'
  ctx.fillText(title,52,615,616)
  return canvas
}
