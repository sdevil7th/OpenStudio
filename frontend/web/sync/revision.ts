// Development only. Work on a caller-approved, self-contained project copy.
// Nothing here discovers accounts, connects storage or queues background work.
import { BYTE_LIMIT } from '../session'

export interface Storage {
  /** Return null only for confirmed absence. Enforce maxBytes before buffering the body. */
  read(path: string, maxBytes: number, signal?: AbortSignal): Promise<Blob | null>
  /** Create only. A racing duplicate is allowed and will be verified by readback. */
  create(path: string, data: Blob, signal?: AbortSignal): Promise<void>
}

export interface Revision {
  project: Blob
  media: ReadonlyMap<string, Blob>
  parent: string | null
}

export class RetryableTransfer extends Error {
  constructor(readonly retryAfterMs = 0) { super('Temporary storage failure.') }
}

const maxJSON = 1024 * 1024
const chunkSize = 4 * 1024 * 1024
const fingerprint = /^[a-f0-9]{64}$/
const validId = /^(?:media\/)?[A-Za-z0-9_-]{1,160}(?:\.wav)?$/

interface Asset {
  id: string
  bytes: number
  chunks: string[]
}

function check(condition: unknown): asserts condition {
  if (!condition) throw Error('Invalid or incomplete private revision.')
}

async function digest(data: Blob) {
  const hash = await crypto.subtle.digest('SHA-256', await data.arrayBuffer())
  return Array.from(new Uint8Array(hash), b => b.toString(16).padStart(2, '0')).join('')
}

function delay(ms: number, signal?: AbortSignal) {
  return new Promise<void>((resolve, reject) => {
    signal?.throwIfAborted()
    const abort = () => { clearTimeout(timer); reject(signal?.reason) }
    const timer = setTimeout(() => { signal?.removeEventListener('abort', abort); resolve() }, ms)
    signal?.addEventListener('abort', abort, { once: true })
  })
}

async function retry<T>(operation: () => Promise<T>, signal?: AbortSignal): Promise<T> {
  for (let attempt = 0; ; attempt++) {
    signal?.throwIfAborted()
    try {
      const value = await operation()
      signal?.throwIfAborted()
      return value
    } catch (error) {
      if (!(error instanceof RetryableTransfer) || attempt >= 2 ||
          !Number.isFinite(error.retryAfterMs) || error.retryAfterMs > 30000) throw error
      await delay(Math.max(error.retryAfterMs, 250 * 2 ** attempt), signal)
    }
  }
}

async function verify(data: Blob | null, hash: string, limit: number) {
  check(data && data.size > 0 && data.size <= limit && await digest(data) === hash)
  return data
}

async function publish(storage: Storage, kind: 'objects' | 'revisions', data: Blob, signal?: AbortSignal) {
  const hash = await digest(data)
  const key = kind + '/' + hash
  await retry(async () => {
    const existing = await storage.read(key, data.size, signal)
    signal?.throwIfAborted()
    if (!existing) await storage.create(key, data, signal)
    signal?.throwIfAborted()
    // Lost acknowledgement? The next attempt checks the same key before writing.
    await verify(existing ?? await storage.read(key, data.size, signal), hash, data.size)
  }, signal)
  return hash
}

function checkInventory(parent: string | null, assets: { id: string; bytes: number }[]) {
  check(parent === null || (typeof parent === 'string' && fingerprint.test(parent)))
  check(assets.length >= 1 && assets.length <= 513)
  const seen = new Set<string>()
  let total = 0
  for (const [index, { id, bytes }] of assets.entries()) {
    check(Number.isSafeInteger(bytes) && bytes > 0)
    check(typeof id === 'string' && !seen.has(id.toLowerCase()))
    if (index === 0) check(id === 'OpenStudio.osproj' && bytes <= maxJSON)
    else {
      total += bytes
      check(validId.test(id) && total <= BYTE_LIMIT + 512 * 128)
    }
    seen.add(id.toLowerCase())
  }
}

// Only the manifest is discoverable as a revision. No mutable "latest" pointer
// can silently overwrite another device's offline edits.
export async function publishRevision(storage: Storage, copy: Revision, signal?: AbortSignal) {
  const parent = copy.parent
  const media = [...copy.media].sort(([a], [b]) => a < b ? -1 : a > b ? 1 : 0)
  const files: [string, Blob][] = [['OpenStudio.osproj', copy.project], ...media]
  const assets: Asset[] = files.map(([id, file]) => ({ id, bytes: file.size, chunks: [] }))
  checkInventory(parent, assets)

  for (const [index, [, file]] of files.entries()) {
    for (let offset = 0; offset < file.size; offset += chunkSize) {
      signal?.throwIfAborted()
      assets[index].chunks.push(await publish(storage, 'objects', file.slice(offset, offset + chunkSize), signal))
    }
  }
  const manifest = new Blob([JSON.stringify({ version: 1, parent, assets })])
  check(manifest.size <= maxJSON)
  return publish(storage, 'revisions', manifest, signal)
}

/** Return private blobs only. The project reader must still validate schema and audio. */
export async function readRevision(storage: Storage, hash: string, signal?: AbortSignal): Promise<Revision> {
  check(fingerprint.test(hash))
  const get = (kind: string, key: string, limit: number) => retry(async () =>
    verify(await storage.read(kind + '/' + key, limit, signal), key, limit), signal)
  const manifest = JSON.parse(await (await get('revisions', hash, maxJSON)).text())
  check(manifest?.version === 1 && Array.isArray(manifest.assets))
  const assets: Asset[] = manifest.assets
  checkInventory(manifest.parent, assets)
  for (const asset of assets) {
    check(Array.isArray(asset.chunks) && asset.chunks.length === Math.ceil(asset.bytes / chunkSize))
    check(asset.chunks.every(chunk => typeof chunk === 'string' && fingerprint.test(chunk)))
  }

  const files = new Map<string, Blob>()
  for (const asset of assets) {
    const pieces: Blob[] = []
    for (const [i, chunk] of asset.chunks.entries()) {
      const length = Math.min(chunkSize, asset.bytes - i * chunkSize)
      const value = await get('objects', chunk, length)
      check(value.size === length)
      pieces.push(value)
    }
    files.set(asset.id, new Blob(pieces))
  }
  const project = files.get('OpenStudio.osproj')!
  files.delete('OpenStudio.osproj')
  return { project, media: files, parent: manifest.parent }
}
