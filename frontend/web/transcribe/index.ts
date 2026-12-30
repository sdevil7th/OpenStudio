import type { Passage } from '../instruments/passage'
import { checkSource, type Detection,type Transcription } from './analysis'
import { checkLength, readLimit, type SongNotes } from './song'
import { framesOf, readFrames, type Clip, type Source } from '../session'

interface Options { signal?: AbortSignal; progress?(fraction: number): void }
interface Response { result?: Transcription; progress?: number; error?: string }

/** Transcribe a mono or stereo 48 kHz selection, preserving all caller-owned buffers. */
export async function transcribe(samples: Float32Array[], tempo: number, { signal, progress }: Options = {}) {
  checkSource(samples, tempo)
  if (signal?.aborted) throw new DOMException('Transcription cancelled.', 'AbortError')
  const worker = new Worker(new URL('./pitch.worker.ts', import.meta.url), { type: 'module' })
  let abort: () => void
  try {
    return await new Promise<Transcription>((resolve, reject) => {
      abort = () => reject(new DOMException('Transcription cancelled.', 'AbortError'))
      signal?.addEventListener('abort', abort, { once: true })
      worker.onmessage = ({ data }: MessageEvent<Response>) => {
        if (data.error) reject(Error(data.error))
        else if (data.result) resolve(data.result)
        else if (data.progress !== undefined) progress?.(data.progress)
      }
      worker.onerror = () => reject(Error('The local transcription worker stopped.'))
      const copies = samples.map(channel => channel.slice())
      worker.postMessage({ samples: copies, tempo }, copies.map(channel => channel.buffer))
    })
  } finally {
    signal?.removeEventListener('abort', abort!)
    worker.terminate()
  }
}

interface SongResponse<T> {
  result?:T
  progress?:number
  read?:{offset:number;count:number}
  error?:string
}

// Send just one requested window to the worker. Both resident and Blob-backed
// audio remain owned by the original snapshot, including on abort or failure.
export async function transcribeSong(source:Source, clip:Pick<Clip,'length'|'offset'>, tempo:number, { signal, progress, passage }:Options & {passage?:Passage}={}) {
  const {length,offset} = clip
  checkLength(length,tempo,passage)
  return readSong<SongNotes>(source,length,offset,{tempo,passage},{signal,progress})
}

export function detectPitches(source:Source,{length,offset}:Pick<Clip,'length'|'offset'>,options:Options) {
  if(!Number.isSafeInteger(length) || length<1 || length>180*48000)
    throw Error('Choose up to three minutes for note separation.')
  return readSong<Detection[]>(source,length,offset,{tempo:120,raw:true},options)
}

async function readSong<T>(source:Source,length:number,offset:number,
    job:{tempo:number;passage?:Passage;raw?:boolean},{signal,progress}:Options) {
  if (!Number.isSafeInteger(offset) || offset<0 || offset+length>framesOf(source)) throw Error('Invalid source selection.')
  signal?.throwIfAborted()
  const worker = new Worker(new URL('./pitch.worker.ts',import.meta.url), { type:'module' })
  let abort: () => void
  try {
    return await new Promise<T>((resolve,reject) => {
      abort = () => reject(new DOMException('Transcription cancelled.', 'AbortError'))
      signal?.addEventListener('abort',abort,{once:true})
      worker.onerror = worker.onmessageerror = () => reject(Error('The local transcription worker stopped.'))
      worker.onmessage = async ({ data }:MessageEvent<SongResponse<T>>) => {
        try {
          if (data.error) throw Error(data.error)
          if (data.result) resolve(data.result)
          else if (data.progress !== undefined) progress?.(data.progress)
          else if (data.read) {
            const { offset:start,count } = data.read
            if (!Number.isSafeInteger(start) || !Number.isSafeInteger(count) || start<0 ||
                count<1 || count>readLimit || start+count>length) throw Error('Invalid pitch analysis window.')
            const samples = await readFrames(source,offset+start,count)
            signal?.throwIfAborted()
            worker.postMessage(samples,samples.map(x=>x.buffer))
          } else throw Error('Incomplete pitch analysis.')
        } catch (e) { reject(e) }
      }
      worker.postMessage({length,...job})
    })
  } finally {
    signal?.removeEventListener('abort',abort!)
    worker.terminate()
  }
}
