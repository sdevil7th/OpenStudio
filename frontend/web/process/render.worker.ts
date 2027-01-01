import { enabledInsert, initialChain, readChain, type Chain } from './chain'
import moduleUrl from './nam-a1.wasm?url'
import lstmUrl from './nam-lstm3.wasm?url'
import { amplify, readOfflineCapture, type OfflineCapture, type AmpPeak } from './nam'
import { analyze, correct, type Note } from './pitch'
import { readPitch, type PitchRecipe } from './pitchRecipe'
import { processRack, protect, type Rack } from './rack'
import { FRAME_LIMIT, readFrames, type Sound } from '../session'
import { decodeWav } from '../longfiles/wav'
import { checkRack, fileHash } from './preset'
import { cabinet, checkIR } from './cabinet'

export type Request =
  | { kind: 'load' | 'ir'; name: string; bytes: ArrayBuffer; expected?: string }
  | { kind: 'analyze'; sound: Sound }
  | { kind: 'rack'; blend?:number; pitch?:PitchRecipe; sound: Sound; rack: Rack; chain?: Chain; amp?: OfflineCapture & { drive: number; trim: number }; cabinet?: { ir: Sound; mix: number } }

export type Reply =
  | { kind: 'error'; message: string }
  | { kind: 'progress'; progress: number }
  | ({ kind: 'capture'; name: string; hash: string } & OfflineCapture)
  | { kind: 'cabinet'; name: string; ir: Sound; hash: string }
  | { kind: 'notes'; notes: Note[] }
  | { kind: 'result'; sound: Sound; reduction: number; limiting?: number; ampPeaks?: AmpPeak[] }

function reply(message: Reply, transfer: Transferable[] = []) {
  self.postMessage(message, { transfer })
}

self.onmessage = async ({ data }: MessageEvent<Request>) => {
  try {
    if ('bytes' in data) {
      if (!data.bytes.byteLength || data.bytes.byteLength > 1048576) throw Error('Select a file up to 1 MiB.')
      const hash = await fileHash(data.bytes)
      if (data.expected && hash !== data.expected)
        throw Error('This file does not match the saved preset. Remove the saved link before choosing a different file.')
      if (data.kind === 'ir') {
        const wave = await decodeWav(new Blob([data.bytes]))
        if (!wave || wave.frames > 24000) throw Error('Choose a mono or stereo PCM WAV impulse up to 500 ms.')
        const ir = await readFrames(wave,0,wave.frames)
        checkIR(ir)
        return reply({ kind:'cabinet', name:data.name, hash, ir }, ir.map(c => c.buffer))
      }
      const {profile,weights} = readOfflineCapture(data.name, data.bytes)
      return reply({ kind: 'capture', name: data.name, hash, profile, weights }, [weights.buffer])
    }
    const { sound } = data
    if (![1, 2].includes(sound.length) || !sound[0].length || sound[0].length > FRAME_LIMIT ||
        sound.some(plane => plane.length !== sound[0].length || !plane.every(Number.isFinite)))
      throw Error('Select a valid mono or stereo clip within the Studio length limit.')
    if (data.kind === 'analyze') return reply({ kind: 'notes', notes: analyze(sound) })
    if (data.pitch!==undefined) {
      const pitch=readPitch(data.pitch)
      if (pitch.frames!==sound[0].length) throw Error('The pitch source length changed.')
      correct(sound,pitch.notes,pitch.strength)
    }
    checkRack(data.rack)
    const mix=(data.blend??100)/100
    if(!Number.isFinite(mix)||mix<0||mix>1)throw Error('Invalid rack blend.')
    const dry=mix===1?undefined:sound.map(c=>c.slice())
    const chain = readChain(data.chain ?? initialChain(data.rack),data.rack)
    const { amp, cabinet: cab } = data
    const ampPeaks:AmpPeak[]=[]
    let runAmp: (() => void) | undefined
    if (amp && enabledInsert(chain, 'amp')) {
      const asset = await fetch(amp.profile==='LSTM3' ? lstmUrl : moduleUrl)
      if (!asset.ok) throw Error('NAM is unavailable. Reopen Studio to refresh its offline files.')
      const module = await WebAssembly.compile(await asset.arrayBuffer())
      runAmp = () => amplify(module, sound, amp.weights, amp.drive, amp.trim,
        progress => reply({ kind: 'progress', progress }), amp.profile, channel=>ampPeaks.push(channel))
    }
    const limiting = processRack(sound, data.rack, chain, {
      amp: runAmp,
      cabinet: cab && (() => cabinet(sound, cab.ir, cab.mix)),
    })
    if(dry)for(let ch=0;ch<sound.length;ch++){
      const processed=sound[ch],source=dry[ch]
      for(let i=0;i<processed.length;i++)processed[i]=source[i]+mix*(processed[i]-source[i])
    }
    reply({ kind: 'result', sound, limiting, reduction: protect(sound), ampPeaks:ampPeaks.length?ampPeaks:undefined }, sound.map(p => p.buffer))
  } catch (error) {
    reply({ kind: 'error', message: error instanceof Error ? error.message : 'Render failed. Your clip is unchanged.' })
  }
}
