import { readPitch, type PitchRecipe } from './pitchRecipe'
import { readChain, type Chain } from './chain'
import type { Pattern } from '../instruments/pattern'
import { devices, checkDevices } from './devices'
import type { Rack, rackDefaults } from './rack'

// Presets never carry paths, capture weights, IR bytes, plug-in binaries or URLs.
// Re-link identifies the exact approved local file before allowing a new render.
export interface Preset {
  version: 1
  blend?:number
  rack: Rack
  chain?: Chain
  amp?: { hash: string; drive: number; trim: number }
  cabinet?: { hash: string; mix: number }
}
export interface Processing {
  dry: string
  offset: number
  name: string
  preset: Preset
  pattern?: Pattern
  pitch?: PitchRecipe
}

function check(valid: unknown): asserts valid {
  if (!valid) throw Error('Invalid or unsupported OpenStudio rack preset.')
}
function fields(value: unknown, keys: string[]): asserts value is Record<string,unknown> {
  check(value && typeof value === 'object' && !Array.isArray(value) && Object.keys(value).every(k => keys.includes(k)))
}
const hash = (value: unknown) => typeof value === 'string' && /^[a-f0-9]{64}$/.test(value)
const inRange = (value: unknown, min: number, max: number) =>
  typeof value === 'number' && Number.isFinite(value) && value >= min && value <= max

export const rackBounds: Record<keyof typeof rackDefaults,[number,number]> = {
  bass:[-12,12], mid:[-12,12], treble:[-12,12], threshold:[-48,0], ratio:[1,12],
  delay:[0,80], time:[40,800], feedback:[0,85], room:[0,80], decay:[.2,4], output:[-24,12],
}

export function checkRack(rack: unknown): asserts rack is Rack {
  fields(rack,[...Object.keys(rackBounds), ...devices])
  for (const [key, pair] of Object.entries(rackBounds)) check(inRange(rack[key],...pair))
  checkDevices(rack)
}

export function readPreset(value: unknown): Preset {
  fields(value, ['version','rack','amp','cabinet','chain','blend'])
  const { rack, amp, cabinet } = value
  check(value.version === 1)
  if ('blend' in value) check(inRange(value.blend,0,100))
  checkRack(rack)
  if ('chain' in value) readChain(value.chain,rack)
  if ('amp' in value) {
    fields(amp,['hash','drive','trim'])
    check(hash(amp.hash) && inRange(amp.drive,-24,24) && inRange(amp.trim,-36,12))
  }
  if ('cabinet' in value) {
    fields(cabinet,['hash','mix'])
    check(hash(cabinet.hash) && inRange(cabinet.mix,0,100))
  }
  return value as unknown as Preset
}

export function processingMetadata(value: unknown): Omit<Processing,'pattern'> {
  fields(value, ['dry','offset','name','preset','pitch'])
  check(typeof value.dry === 'string' && /^[A-Za-z0-9_-]{1,128}$/.test(value.dry) &&
    typeof value.offset === 'number' && Number.isSafeInteger(value.offset) && value.offset >= 0 &&
    typeof value.name === 'string' && value.name.length <= 128 && !/[\x00-\x1f\x7f]/.test(value.name))
  return { dry:value.dry, offset:value.offset, name:value.name, preset:readPreset(value.preset),
    ...('pitch' in value && {pitch:readPitch(value.pitch)}) }
}

export async function fileHash(bytes: ArrayBuffer) {
  const result = new Uint8Array(await crypto.subtle.digest('SHA-256', bytes))
  return Array.from(result, byte => byte.toString(16).padStart(2,'0')).join('')
}
