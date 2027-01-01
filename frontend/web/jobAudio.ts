import {awaitTask} from './awaitTask'
import {cooperate} from './longfiles/io'
import {decodeWav} from './longfiles/wav'
import {RATE,readFrames} from './session'

// The envelope byte limit doesn't cap decoded length at low sample rates.
// Admit the duration from the WAV header before doing any PCM work.
export async function jobAudio(file:Blob,signal:AbortSignal){
  const source=await awaitTask(decodeWav(file,signal,false,120*RATE),signal)
  signal.throwIfAborted()
  if(!source)throw Error('Use a WAV response up to 120 seconds.')
  const sound=await awaitTask(readFrames(source,0,source.frames),signal)
  signal.throwIfAborted()
  // Float replies can exceed unity. Compute a common preview gain once for
  // the full return and trims without modifying the insertion source.
  const pause=cooperate(signal)
  let peak=1
  for(const channel of sound){
    for(let at=0;at<channel.length;at+=65536){
      const end=Math.min(at+65536,channel.length)
      for(let i=at;i<end;i++)peak=Math.max(peak,Math.abs(channel[i]))
      await pause()
    }
  }
  signal.throwIfAborted()
  if(!Number.isFinite(peak))throw Error('Invalid returned audio level.')
  return {sound,previewGain:.4/peak}
}
