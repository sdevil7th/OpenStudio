import { afterEach, expect, it, vi } from 'vitest'
import { availableCompression, compressMix, prepareCompression } from './shareMedia'
import {waveHeader} from '../stream/containers'

afterEach(()=>{
  vi.unstubAllGlobals()
  vi.useRealTimers()
})

function simulate() {
  const release=vi.fn()
  const supports=vi.fn(async()=>({supported:true}))
  const flushing=vi.fn(()=>new Promise<void>(()=>{}))
  class Codec {
    static isConfigSupported=supports
    configure(){}
    encode(){}
    flush=flushing
    close=release
  }
  vi.stubGlobal('AudioData',class {close(){}})
  vi.stubGlobal('VideoFrame',class {close(){}})
  for(const name of ['VideoEncoder','AudioEncoder','AudioDecoder']) vi.stubGlobal(name,Codec)
  return {release,supports,flushing}
}

it('cancels stalled AAC delay probes and frees both codecs',async()=>{
  const {flushing,release}=simulate()
  const owner=new AbortController()
  const ready=prepareCompression(owner.signal)
  await vi.waitFor(()=>expect(flushing).toHaveBeenCalledOnce())
  owner.abort()
  await expect(ready).rejects.toMatchObject({name:'AbortError'})
  expect(release).toHaveBeenCalledTimes(2)
})

it('stops a stalled still-cover encoder and offers separate local files',async()=>{
  vi.useFakeTimers()
  const {release}=simulate()
  const rejected=expect(prepareCompression(new AbortController().signal,{} as HTMLCanvasElement))
    .rejects.toThrow(/PNG and audio/)
  await vi.advanceTimersByTimeAsync(11000)
  await rejected
  expect(release).toHaveBeenCalledOnce()
})

it('screens unsupported devices before rendering or reading any project audio',async()=>{
  const {supports,flushing}=simulate()
  supports.mockResolvedValue({supported:false})
  await expect(prepareCompression(new AbortController().signal)).rejects.toThrow('WAV or FLAC')
  expect(flushing).not.toHaveBeenCalled()
})

// Deterministic packet and metadata fixtures. These exercise muxing and failure
// handling, not the audio quality or interoperability of a physical encoder.
function packets(fault='') {
  const close=vi.fn()
  const supported=async()=>({supported:true})
  const impulse=1536,delay=1024
  vi.stubGlobal('AudioData',class {
    numberOfFrames:number
    constructor(input:AudioDataInit){this.numberOfFrames=input.numberOfFrames}
    close(){}
  })
  vi.stubGlobal('AudioEncoder',class {
    static isConfigSupported=supported
    close=close
    frames=0
    encodeQueueSize=0
    constructor(private init:AudioEncoderInit){}
    configure(){}
    encode(input:AudioData){this.frames+=input.numberOfFrames}
    async flush(){
      const n=Math.ceil((this.frames+delay)/1024)
      for(let i=0;i<n;i++){
        const index=i===2 && fault==='duplicate'?1:i
        const timestamp=Math.round((index*1024-(fault==='zero'?0:delay))*1e6/48000)
        const description=Uint8Array.of(17,fault==='960'?148:144)
        const description2=fault==='config' && i===2?Uint8Array.of(17,144,1):description
        const adts=fault==='adts' || fault==='adts-crc'
        const packet={byteLength:fault==='empty' && i===2?0:adts?12:4,timestamp,type:'key',
          copyTo(bytes:Uint8Array){
            if(fault==='copy')throw Error('Copy interrupted')
            if(adts)bytes.set([0xff,fault==='adts'?0xf1:0xf0,0x4c,0x80,1,0x9f,0xfc])
            else bytes.set([0x22,0x10,0x31,i])
          }}
        this.init.output(packet as unknown as EncodedAudioChunk,{decoderConfig:{
          codec:'mp4a.40.2',numberOfChannels:fault==='mono'?1:2,sampleRate:48000,description:description2,
        }})
      }
    }
  })
  vi.stubGlobal('AudioDecoder',class{
    static isConfigSupported=supported
    state='unconfigured'
    close=close
    start=0
    constructor(private init:AudioDecoderInit){}
    configure(){this.state='configured'}
    decode(){
      const at=impulse+delay-this.start
      this.init.output({numberOfFrames:1024,numberOfChannels:2,sampleRate:48000,
        copyTo(data:Float32Array){if(at>=0 && at<data.length)data[at]=.5},close(){},
      } as unknown as AudioData)
      this.start+=1024
    }
    async flush(){}
  })
  vi.stubGlobal('VideoFrame',class{close(){}})
  vi.stubGlobal('VideoEncoder',class{
    static isConfigSupported=supported
    close=close
    constructor(private init:VideoEncoderInit){}
    configure(){}
    encode(){
      const config=Uint8Array.of(1,66,0,31,255,225,0,2,103,0,1,0,2,104,0)
      const frame=Uint8Array.of(0,0,0,fault==='truncated'?8:2,fault==='dependent'?1:101,65)
      const send=()=>this.init.output({type:fault==='delta'?'delta':'key',byteLength:frame.length,
        timestamp:0,copyTo:(bytes:Uint8Array)=>bytes.set(frame),
      } as unknown as EncodedVideoChunk,{decoderConfig:{codec:'avc1.42001f',
        codedWidth:fault==='width'?1280:720,codedHeight:720,description:fault==='config'?config.slice(0,-1):config}})
      send()
      if(fault==='twice')send()
    }
    async flush(){}
  })
  return close
}

const signal=new AbortController().signal
const canvas={width:720,height:720} as HTMLCanvasElement
const frames=48001
const audio=(header=waveHeader(2,frames,16))=>new Blob([header,new Uint8Array(frames*4)])

it.each([0,44])('cancels a stalled WAV read at byte %i and ignores late completion',async from=>{
  const close=packets(), owner=new AbortController(), progress=vi.fn()
  const source=audio(), slice=source.slice.bind(source)
  let resume!:(bytes:ArrayBuffer)=>void
  const held=new Promise<ArrayBuffer>(resolve=>{resume=resolve})
  const read=vi.fn(()=>held)
  vi.spyOn(source,'slice').mockImplementation((start,end)=>{
    const part=slice(start,end)
    if(start===from) vi.spyOn(part,'arrayBuffer').mockImplementation(read)
    return part
  })
  const task=compressMix(source,owner.signal,progress,{delay:1024,picture:undefined})
  await vi.waitFor(()=>expect(read).toHaveBeenCalledTimes(1))
  owner.abort()
  await expect(task).rejects.toMatchObject({name:'AbortError'})
  resume(await slice(from,from+44).arrayBuffer())
  await held
  expect(progress).not.toHaveBeenCalled()
  expect(close).toHaveBeenCalledTimes(from?1:0)
})

it.each([false,true])('writes exact AAC edit, offset and optional cover duration (video=%s)',async video=>{
  const close=packets(video?'zero':'')
  const prepared=await prepareCompression(signal,video?canvas:undefined)
  expect(prepared.delay).toBe(1024)
  const file=await compressMix(audio(),signal,vi.fn(),prepared)
  expect(close).toHaveBeenCalledTimes(video?4:3)
  expect(file.type).toBe(video?'video/mp4':'audio/mp4')
  const bytes=Buffer.from(await file.arrayBuffer())
  const first=bytes.indexOf('elst')
  expect(bytes.readUInt32BE(first+12)).toBe(frames)
  expect(bytes.readUInt32BE(first+16)).toBe(1024)
  expect(bytes.readUInt32BE(bytes.indexOf('stco')+12)).toBe(bytes.indexOf('mdat')+4)
  const second=bytes.indexOf('elst',first+4)
  if(!video)expect(second).toBe(-1)
  else {
    expect(bytes.readUInt32BE(second+12)).toBe(frames)
    expect(bytes.readUInt32BE(second+16)).toBe(0)
    const entry=bytes.indexOf('avc1')
    expect(bytes.readUInt16BE(entry+28)).toBe(720)
    expect(bytes.readUInt16BE(entry+30)).toBe(720)
    const address=bytes.readUInt32BE(bytes.lastIndexOf('stco')+12)
    expect([...bytes.subarray(address,address+6)]).toEqual([0,0,0,2,101,65])
  }
})

it.each(['twice','delta','dependent','config','truncated','width'])('rejects malformed AVC %s before encoding project audio',async fault=>{
  const close=packets(fault)
  await expect(prepareCompression(signal,canvas)).rejects.toThrow(/PNG and audio/)
  expect(close).toHaveBeenCalledOnce()
})

it.each(['duplicate','config','mono','empty','copy','960','adts','adts-crc'])('rejects incomplete or inconsistent AAC %s and closes the encoder',async fault=>{
  const close=packets(fault)
  await expect(compressMix(audio(),signal,vi.fn(),{delay:1024,picture:undefined})).rejects.toThrow(/WAV instead/)
  expect(close).toHaveBeenCalledOnce()
})

it('checks every canonical WAV field before running the encoder',async()=>{
  const close=packets()
  for(const byte of [4,8,12,16,28,32,40]) {
    const header=waveHeader(2,frames,16)
    header[byte]^=1
    await expect(compressMix(audio(header),signal,vi.fn(),{delay:1024,picture:undefined})).rejects.toThrow(/stereo 48 kHz/)
  }
  expect(close).not.toHaveBeenCalled()
})

it('keeps AAC packet order through multiple batches and reports completion only after the edited tail is ready',async()=>{
  const frames=1024*540+13
  const source=new Blob([waveHeader(2,frames,16),new Uint8Array(frames*4)])
  const prepared={delay:1024,picture:undefined}
  const progress:number[]=[]
  const close=packets()
  const file=await compressMix(source,signal,n=>{
    if(n===1)expect(close).toHaveBeenCalledOnce()
    progress.push(n)
  },prepared)
  expect(progress.at(-1)).toBe(1)
  expect(progress.at(-2)).toBeCloseTo(.98)
  const data=Buffer.from(await file.arrayBuffer())
  const first=data.indexOf('mdat')+4
  const count=data.readUInt32BE(data.indexOf('stsz')+12)
  expect(count).toBe(Math.ceil(frames/1024)+2)
  for(const index of [0,255,256,257,511,512,count-1])
    expect(data[first+index*4+3]).toBe(index&255)
  expect(data.readUInt32BE(data.indexOf('elst')+12)).toBe(frames)
  const failed:number[]=[]
  packets('duplicate')
  await expect(compressMix(source,signal,n=>failed.push(n),prepared)).rejects.toThrow(/WAV instead/)
  expect(failed.at(-1)).toBeCloseTo(.98)
})

it('cancels the final AAC input before flushing or reporting 100%',async()=>{
  const close=packets('duplicate')
  const owner=new AbortController()
  const last:number[]=[]
  await expect(compressMix(audio(),owner.signal,n=>{
    last.push(n)
    if(n>=.98)owner.abort()
  },{delay:1024,picture:undefined})).rejects.toMatchObject({name:'AbortError'})
  expect(last.at(-1)).toBeCloseTo(.98)
  expect(close).toHaveBeenCalledOnce()
})

it('does not promise M4A or MP4 if AAC timing decode rejects raw 48 kHz stereo packets',async()=>{
  const {release}=simulate()
  const supported=vi.fn(async()=>({supported:false}))
  vi.stubGlobal('AudioDecoder',class{static isConfigSupported=supported})
  const signal=new AbortController().signal
  expect(await availableCompression(signal)).toEqual({aac:false,mp4:false})
  expect(supported).toHaveBeenCalledWith(expect.objectContaining({codec:'mp4a.40.2',
    sampleRate:48000,numberOfChannels:2,description:Uint8Array.of(17,144)}))
  await expect(prepareCompression(signal)).rejects.toThrow(/Save WAV or FLAC/)
  expect(release).not.toHaveBeenCalled()
})

it('rechecks lost decoder support before starting AVC or encoding any audio',async()=>{
  const {release}=simulate()
  const capable=vi.fn().mockResolvedValueOnce({supported:true}).mockRejectedValue(new Error('decoder retired'))
  vi.stubGlobal('AudioDecoder',class{static isConfigSupported=capable})
  const signal=new AbortController().signal
  expect(await availableCompression(signal)).toEqual({aac:true,mp4:true})
  await expect(prepareCompression(signal,{} as HTMLCanvasElement)).rejects.toThrow(/AAC encoder or timing/)
  expect(release).not.toHaveBeenCalled()
})

it('keeps both codec checks interruptible when a decoder capability request hangs',async()=>{
  const {release}=simulate()
  vi.stubGlobal('AudioDecoder',class{static isConfigSupported=()=>new Promise(()=>{})})
  const controller=new AbortController()
  const waiting=availableCompression(controller.signal)
  controller.abort()
  expect(await waiting).toEqual({aac:false,mp4:false})
  expect(release).not.toHaveBeenCalled()
})
