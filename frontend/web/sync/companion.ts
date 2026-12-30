import type { MirrorIndex, MirrorLocation } from './mirror'
import { unseal } from './private'

export const services = { google:'Google Drive', huggingface:'Hugging Face' }
export type Provider = keyof typeof services

const states = ['checking','verified','retry','paused','disconnected','stopped'] as const
export type Receipt = {
  version:1; provider:Provider; space:string; state:typeof states[number]
  time:number; heads:string[]; bytes:number; files:number
}
export type Delivery = Receipt | 'invalid' | undefined

const id = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/
const limit = 64 * 1024
const freshness = 5 * 60 * 1000

// Read a bounded, authenticated hint. Never pass provider content to the UI
// or derive file names from this record. Only the editor's inventory can
// supply an openable revision.
export async function readReceipt({ directory, key }:MirrorLocation, space:string):Promise<Delivery> {
  let file:File
  try { file = await (await directory.getFileHandle('OpenStudio.oscloud')).getFile() }
  catch (err) {
    if (err instanceof DOMException && err.name === 'NotFoundError') return
    return 'invalid'
  }
  if (file.size > limit) return 'invalid'
  try {
    const r = JSON.parse(await (await unseal(file,key)).text())
    if (!r || r.version !== 1 || r.space !== space || !id.test(space) ||
      (r.provider !== 'google' && r.provider !== 'huggingface') || !states.includes(r.state) ||
      !Number.isSafeInteger(r.time) || r.time <= 0 || r.time > 8640000000000000 ||
      !Number.isSafeInteger(r.bytes) || r.bytes < 0 || !Number.isSafeInteger(r.files) || r.files < 0 ||
      !Array.isArray(r.heads) || r.heads.length > 1024 ||
      !r.heads.every((v:unknown)=>typeof v === 'string' && id.test(v)) ||
      new Set(r.heads).size !== r.heads.length) return 'invalid'
    return { version:1, provider:r.provider, space, state:r.state, heads:r.heads, bytes:r.bytes, files:r.files, time:r.time }
  } catch { return 'invalid' }
}

export interface Connection {
  base:string | null; index?:MirrorIndex; pending:boolean; delivery?:Delivery; provider?:Provider
}

export function deliveryStatus({ base,index,pending,delivery:r,provider }:Connection, now=Date.now()) {
  if (!r) return provider ? services[provider]+' · awaiting companion' : ''
  if (r === 'invalid' || !index || r.space !== index.space) return 'Companion status unavailable'
  if (provider && provider !== r.provider) return 'Unexpected companion provider'
  const name = services[r.provider]+' · '
  if (r.state === 'disconnected') return name+'disconnected'
  if (r.state === 'stopped') return name+'companion stopped'
  const age = now-r.time
  if (age < 0 || age > freshness) return name+'check companion'
  if (r.state === 'retry') return name+'retrying'
  if (r.state === 'paused') return name+'transfer paused'
  if (r.state === 'checking') return name+'checking'
  if (pending || !base || index.incomplete || !r.files || !r.bytes || r.heads.length !== 1 ||
    r.heads[0] !== base || !index.rows.some(row => row.id === base && row.head) ||
    index.rows.some(row => row.head && row.id !== base)) return name+'awaiting current version'
  return name+'current version verified'
}

// Avoid reopening every media file or decrypting the project on a timer.
// Missing and newly arrived manifests require a full list. An incomplete
// arrival may finish without changing the number of manifests.
export async function revisionsChanged(directory:FileSystemDirectoryHandle, ids:string[]) {
  const pending = new Set(ids)
  let count = 0
  for await (const name of (directory as FileSystemDirectoryHandle & {keys():AsyncIterable<string>}).keys()) {
    if (++count > 16384) throw Error('Too many entries in the project folder.')
    if (!name.endsWith('.osrevision')) continue
    const key = name.slice(0,-'.osrevision'.length)
    if (id.test(key) && !pending.delete(key)) return true
  }
  return pending.size > 0
}
