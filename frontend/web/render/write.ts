import { aiffHeader } from './aiff'
import { flacWriter } from './flac'
import { converter, encodedFrames } from './rate'
import type { Session } from '../session'
import { crc32, storedZip, waveHeader } from '../stream/containers'
import type { PageMixer } from '../stream/render'
import type { Span } from '../stream/range'
import { defaults, plan, type RenderItem } from './plan'

interface FileSink {
  tailFrames?:number
  masterGain?:()=>number
  completed:number
  gain?:number
  checksum?:boolean
  written?:number
  append(index:number,blob:Blob,crc:number,gain:number):Promise<void>
}

// Only the encoded payload scales with duration. Read immutable sources again
// for the second pass rather than buffering the entire unnormalized mix.
export async function writeAudio(doc: Session, mixer: PageMixer,
  progress?: (fraction: number) => void, range?: Span, options = defaults,masterGain?:()=>number,tailFrames=0) {
  const { items, batch } = plan(doc,range,options,tailFrames)
  const zip=batch?storedZip():undefined
  let single:Blob|undefined
  const bytes=await renderFiles(doc,mixer,progress,range,options,{
    completed:0,masterGain,tailFrames,
    async append(i,blob,crc) {
      if(zip) zip.append(items[i].name,blob,crc)
      else single=blob
    },
  })
  const result=zip?.finish()??single
  if(!result || result.size!==bytes) throw Error('Incomplete audio render.')
  return result
}

// Queue writes are acknowledged one file at a time. A saved prefix always
// has the normalization gain from the entire original, unmodified batch.
export async function renderFiles(doc:Session,mixer:PageMixer,progress:((fraction:number)=>void)|undefined,
                                  range:Span|undefined,options:typeof defaults,sink:FileSink) {
  const { depth, channels, normalizeDb, dither } = options
  const { items, batch, bytes } = plan(doc, range, options,sink.tailFrames)
  const prefix=items.slice(0,sink.completed).reduce((total,item)=>total+item.bytes,0)
  let exactBytes=bytes-prefix+(sink.written??0)
  const adapt=converter(options.rate??48000)
  const frames=items.reduce((n,item)=>n+encodedFrames(item.to-item.from,options.rate),0)
  const work = frames * (normalizeDb === undefined ? 1 : 2)
  let done = 0, reported = -1
  async function visit(item: RenderItem, consume: (left: Float32Array, right: Float32Array) => void) {
    await adapt(mixer,item,(left,right)=>{
      if (channels === 1) {
        for (let i = 0; i < left.length; i++) left[i] = (left[i] + right[i]) * 0.5
      }
      consume(left, right)
      done += left.length
      const percent = Math.floor(done * 100 / work)
      if (percent > reported) {
        progress?.(done / work)
        reported = percent
      }
    })
  }

  // A single gain across every channel and file keeps stems in balance.
  let gain = sink.gain??1
  if(sink.completed && (sink.completed>=items.length || !Number.isInteger(sink.completed) ||
      sink.completed<0 || !Number.isFinite(sink.gain) || gain<=0)) throw Error('Invalid render checkpoint.')
  if(normalizeDb!==undefined && sink.completed) done=frames
  else if (normalizeDb !== undefined) {
    let peak = 0
    for (const item of items) {
      await visit(item, (left, right) => {
        for (let i = 0; i < left.length; ++i) {
          peak = Math.max(peak, Math.abs(left[i]))
          if (channels === 2) peak = Math.max(peak, Math.abs(right[i]))
        }
      })
    }
    if (peak > 0) gain = Math.pow(10, normalizeDb / 20) / peak
    if(sink.masterGain){
      if(batch||options.source!=='master'||channels!==2||depth!==24||(options.rate??48000)!==48000||(options.codec && options.codec!=='wav'))
        throw Error('Master measurement requires a stereo 48 kHz 24-bit WAV.')
      gain=sink.masterGain()
      if(!Number.isFinite(gain)||gain<=0||gain*peak>1)throw Error('Invalid master gain.')
    }
  }

  const fullScale = 2 ** (depth - 1)
  for (const [index,item] of items.entries()) {
    if(index<sink.completed) {
      done+=encodedFrames(item.to-item.from,options.rate)
      continue
    }
    const parts: Blob[] = []
    let checksum = 0
    function append(bytes: Uint8Array<ArrayBuffer>) {
      if(batch || sink.checksum) checksum = crc32(bytes, checksum)
      parts.push(new Blob([bytes]))
    }
    const outputFrames=encodedFrames(item.to-item.from,options.rate)
    const flac = options.codec === 'flac' ? flacWriter(options.rate ?? 48000,channels,depth,outputFrames,append) : undefined
    const aiff=options.codec==='aiff'
    if (aiff) append(aiffHeader(channels,outputFrames,depth,options.rate))
    else if (!flac) append(waveHeader(channels, outputFrames, depth, options.rate))
    await visit(item, (left, right) => {
      const bytes = new Uint8Array(left.length * channels * depth / 8)
      const view = new DataView(bytes.buffer)
      let at = 0
      for (let i = 0; i < left.length; ++i) {
        for (let c = 0; c < channels; ++c) {
          const sample = (c ? right[i] : left[i]) * gain
          if (depth === 32) {
            view.setFloat32(at, sample, true)
          } else {
            const scaled = sample * (sample < 0 ? fullScale : fullScale - 1)
            const rounded = Math.round(scaled + (dither ? Math.random() - Math.random() : 0))
            const value = Math.max(-fullScale, Math.min(fullScale - 1, rounded))
            if (depth === 24) {
              view.setInt8(aiff ? at : at + 2, value >> 16)
              view.setInt16(aiff ? at + 1 : at, value, !aiff)
            } else view.setInt16(at,value,!aiff)
          }
          at += depth / 8
        }
      }
      if (flac) flac.push(bytes)
      else append(bytes)
    })
    if (flac) flac.finish()
    else if (depth === 24 && channels === 1 && outputFrames % 2) append(new Uint8Array(1))
    const result = new Blob(parts, { type: flac ? 'audio/flac' : aiff ? 'audio/aiff' : 'audio/wav' })
    if (flac) {
      if (result.size > item.bytes) throw Error('FLAC render exceeded the estimated limit.')
      exactBytes -= item.bytes - result.size
    } else if (result.size !== item.bytes) throw Error(aiff ? 'Incomplete AIFF render.' : 'Incomplete WAV render.')
    await sink.append(index,result,checksum,gain)
  }
  return exactBytes
}
