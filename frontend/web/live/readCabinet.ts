import { decodeWav } from '../longfiles/wav'
import { readFrames } from '../session'
import { checkCabinetFile, MAX_TAPS } from './cabinet'

// Only the admission worker decodes the bounded local file. Match the offline
// cabinet's PCM decoding and sample-rate conversion. Never truncate a long IR.
export async function readCabinet(name: string, bytes: ArrayBuffer) {
  checkCabinetFile({ name, size: bytes.byteLength })
  const wav = await decodeWav(new Blob([bytes]))
  if (!wav || wav.planes.length !== 1 || wav.frames > MAX_TAPS)
    throw Error('Live NAM needs a mono PCM WAV up to 1,024 samples at 48 kHz. Use offline NAM for stereo or longer IRs.')
  return (await readFrames(wav, 0, wav.frames))[0]
}
