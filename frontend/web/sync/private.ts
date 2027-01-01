import { readBytes } from '../longfiles/io.ts'

// An authenticated envelope for a single ZIP. Keep the generated recovery code out of the file.
// No password parsing or key derivation. Use only random 256-bit keys from Web Crypto.
const legacy = new TextEncoder().encode('OSPRIV01')
const paged = new TextEncoder().encode('OSPRIV02')
const MIB = 1024 * 1024
const SINGLE = 16 * MIB
const LEGACY_LIMIT = 72 * MIB
const MAX_FILE = 1152 * MIB
const PAGE = 4 * MIB
const HEADER = 28 // Version, random 16-byte file ID, total uint32 ZIP size.
const IV = 12
const TAG = 16
const mime = 'application/octet-stream'

export function newCode() {
  return btoa(String.fromCharCode(...crypto.getRandomValues(new Uint8Array(32))))
    .replace(/\+/g, '-').replace(/\//g, '_').replace(/=$/, '')
}
export function importCode(code: string) {
  if (!/^[a-zA-Z0-9_-]{43}$/.test(code)) throw Error('Enter the 43-character recovery code.')
  const base = code.replace(/-/g, '+').replace(/_/g, '/') + '='
  const raw = atob(base)
  if (btoa(raw) !== base) throw Error('Invalid recovery code.')
  return crypto.subtle.importKey('raw', Uint8Array.from(raw, c => c.charCodeAt(0)), { name: 'AES-GCM' }, false, ['encrypt','decrypt'])
}

export function sealedSize(bytes: number) {
  if (!Number.isSafeInteger(bytes) || bytes <= 0 || bytes > MAX_FILE) throw Error('Invalid private project size.')
  const size = bytes <= SINGLE ? legacy.length + IV + bytes + TAG :
    HEADER + bytes + Math.ceil(bytes / PAGE) * (IV + TAG)
  if (size > MAX_FILE) throw Error('Private file exceeds 1152 MiB.')
  return size
}

// The same key can cover multiple distinct backups. Bind the version, random
// file ID, total byte count and record number to every standard AES-GCM call.
function associated(header: Uint8Array, index: number) {
  const bytes = new Uint8Array(HEADER + 4)
  bytes.set(header)
  new DataView(bytes.buffer).setUint32(HEADER, index, true)
  return bytes
}

export async function seal(zip: Blob, key: CryptoKey, signal?: AbortSignal) {
  sealedSize(zip.size)
  const single = zip.size <= SINGLE
  const header = single ? legacy : new Uint8Array(HEADER)
  if (!single) {
    header.set(paged)
    crypto.getRandomValues(header.subarray(8, 24))
    new DataView(header.buffer).setUint32(24, zip.size, true)
  }
  const parts = [new Blob([header])]
  const stride = single ? zip.size : PAGE
  for (let at = 0; at < zip.size; at += stride) {
    const iv = crypto.getRandomValues(new Uint8Array(IV))
    const additionalData = single ? legacy : associated(header, at / stride)
    const input = await readBytes(zip, at, Math.min(zip.size - at, stride), signal)
    const data = await crypto.subtle.encrypt({ name: 'AES-GCM', iv, additionalData, tagLength: TAG * 8 }, key, input)
    signal?.throwIfAborted()
    parts.push(new Blob([iv, data]))
  }
  return new Blob(parts, { type: mime })
}

async function authenticate(file: Blob, key: CryptoKey, output?: Blob[], signal?: AbortSignal) {
  if (file.size <= 36 || file.size > MAX_FILE) throw Error('Invalid private project size.')
  const header = await readBytes(file, 0, HEADER, signal)
  const single = legacy.every((v,i) => header[i] === v)
  if (single && file.size > LEGACY_LIMIT) throw Error('Invalid legacy private project size.')
  if (!single && !paged.every((v,i) => header[i] === v)) throw Error('Choose a Studio private project.')
  const size = single ? file.size - legacy.length - IV - TAG : new DataView(header.buffer).getUint32(24, true)
  if (!single && (size <= SINGLE || sealedSize(size) !== file.size)) throw Error('Invalid private project size.')
  const stride = single ? size : PAGE
  let offset = single ? legacy.length : HEADER
  for (let at = 0; at < size; at += stride) {
    const bytes = await readBytes(file, offset, IV + Math.min(size - at, stride) + TAG, signal)
    offset += bytes.length
    const additionalData = single ? legacy : associated(header, at / stride)
    const plain = await crypto.subtle.decrypt({ name: 'AES-GCM', additionalData, iv: bytes.subarray(0, IV),
      tagLength: TAG * 8 }, key, bytes.subarray(IV)).catch(() => {
      throw Error('The recovery code does not match or the file is damaged.')
    })
    // Do not publish partial plaintext. Folder readback only authenticates.
    signal?.throwIfAborted()
    if (output) output.push(new Blob([plain]))
  }
}

export function verifyPrivate(file: Blob, key: CryptoKey) { return authenticate(file, key) }

export async function unseal(file: Blob, key: CryptoKey, signal?: AbortSignal) {
  const parts: Blob[] = []
  await authenticate(file, key, parts, signal)
  return new Blob(parts, { type: 'application/zip' })
}

// New folder ledgers store an ordered list of ordinary SHA-256 digests. This
// lets the worker compare ciphertext on disk before pruning without buffering
// an entire file. Previously recorded v1 ledgers have a single whole-file hash.
export async function ledgerHash(file: Blob, previous?: string) {
  const single = previous !== undefined && /^[0-9a-f]{64}$/.test(previous)
  if (single && file.size > LEGACY_LIMIT) throw Error('Invalid legacy folder file.')
  if (!file.size || file.size > MAX_FILE) throw Error('Invalid folder file size.')
  const hashes: string[] = []
  const stride = single ? file.size : PAGE
  for (let at = 0; at < file.size; at += stride) {
    const bytes = await readBytes(file, at, Math.min(file.size - at, stride))
    const hash = new Uint8Array(await crypto.subtle.digest('SHA-256', bytes))
    hashes.push(Array.from(hash, b => b.toString(16).padStart(2,'0')).join(''))
  }
  return single ? hashes[0] : 'pages:' + hashes.join(',')
}
