// Shared by the browser and the Node desktop command. One desktop-generated
// secret authorizes exactly one model and one job. No keys go into filenames.
import { importCode, newCode, seal, sealedSize, unseal } from './sync/private.ts'

export const models = ['bs-roformer-sw', 'deformer-s', 'deformer-m'] as const
export type Model = typeof models[number]
export type Kind = 'request' | 'result'
export const REQUEST_MS = 15 * 60 * 1000
const MAX_FRAMES = 180 * 48000
const utf8 = new TextEncoder()
export function issue(model: Model) {
  if (!models.includes(model)) throw Error('Unsupported model.')
  return 'os1.' + model + '.' + newCode()
}

export async function pairing(token: string) {
  const parts = token.trim().split('.')
  const model = parts[1] as Model
  if (parts.length !== 3 || parts[0] !== 'os1' || !models.includes(model))
    throw Error('Enter the one-time code shown on your desktop.')
  const max = {request: 44 + MAX_FRAMES * 4, result: 12 + 65536 + MAX_FRAMES * (model===models[0]?48:96)}
  let key: CryptoKey
  try { key = await importCode(parts[2]) }
  catch { throw Error('Check the one-time desktop code.') }
  const digest = await crypto.subtle.digest('SHA-256',utf8.encode(token.trim()))
  const id = Array.from(new Uint8Array(digest,0,16), b=>b.toString(16).padStart(2,'0')).join('')
  const header = (kind:Kind) => utf8.encode(['OpenStudio stems 1',id,model,kind,''].join('\n'))
  return {
    model, id, request:'studio-' + id + '.osjob', result:'studio-' + id + '.osreply',
    limit(kind:Kind) { return sealedSize(max[kind]+header(kind).length) },
    async pack(kind:Kind, data:Blob, signal?: AbortSignal) {
      if (data.size < (kind === 'request' ? 46 : 13) || data.size > max[kind]) throw Error('Unexpected job size.')
      return seal(new Blob([header(kind),data]),key,signal)
    },
    async unpack(kind:Kind, file:Blob, signal?: AbortSignal) {
      const expected = header(kind)
      if (file.size > sealedSize(max[kind]+expected.length)) throw Error('The job exceeds three minutes.')
      const body = await unseal(file,key,signal).catch(() => { signal?.throwIfAborted(); throw Error('Check the desktop code and wait for the complete file.') })
      const bytes = new Uint8Array(await body.slice(0,expected.length).arrayBuffer())
      signal?.throwIfAborted()
      const size = body.size - expected.length
      if (!expected.every((b,i) => bytes[i] === b) || size < (kind === 'request' ? 46 : 13) || size > max[kind])
        throw Error('The file does not match this job, model or direction.')
      return body.slice(expected.length)
    },
  }
}

export type Pair = Awaited<ReturnType<typeof pairing>>
