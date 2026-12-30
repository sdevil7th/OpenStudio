import { archiveAsync } from '../archive'
import type { Snapshot } from '../library'
import { storageBytes, uid } from '../session'
import type { Copy, Grant } from './folder'
import { ledgerHash, seal, sealedSize, verifyPrivate } from './private'

const cap = 256 * 1024 * 1024
const chunk = 96 * 1024
type Request = (command: string) => Promise<string>
type Persist = (update: Partial<Grant>) => Promise<void>

export class FolderBlocked extends Error {}

function accepted(result: string) {
  if (result === 'quota') throw new FolderBlocked('Folder full · local workspace kept')
  if (result === 'space') throw new FolderBlocked('Folder paused · free device space and retry')
  if (result === 'full') throw new FolderBlocked('Folder paused · 256 MiB or 128 copies')
  if (result === 'access') throw new FolderBlocked('Folder needs access · disconnect and choose again')
  if (result === 'changed') throw new FolderBlocked('Folder copy changed · originals kept')
  if (result !== 'ok') throw Error('Folder unavailable')
}

// The worker owns all ZIP, encryption, verification and base64 conversion.
// Only ciphertext and page hashes leave the worker for the Android bridge.
export async function backupAndroid(grant: Grant, snapshot: Snapshot, revision: number,
  request: Request, persist: Persist) {
  const copies = grant.copies.slice()
  const describe = (it: Copy) => it.name + ':' + it.bytes + ':' + it.hash
  if (grant.latest === revision && !grant.pending) {
    accepted(await request('verify:' + describe(copies[0])))
    return
  }
  const pending = grant.pending
  if (pending) {
    const found = await request('verify:' + describe(pending))
    if (found !== 'missing') {
      accepted(found)
      await persist({ copies: [pending, ...copies], latest: pending.revision, pending: undefined })
      return
    }
  }
  const left = cap - copies.reduce((n, item) => n + item.bytes, 0)
  if (copies.length >= 128 || storageBytes(snapshot.media) > left) accepted('full')
  const zip = await archiveAsync(snapshot.doc, snapshot.media)
  if (sealedSize(zip.size) > left) accepted('full')
  const file = await seal(zip, grant.key)
  await verifyPrivate(file, grant.key)
  const item = { name: 'copy-' + uid() + '.osprivate', bytes: file.size, hash: await ledgerHash(file),
    saved: Date.now(), revision }
  await persist({ pending: item })
  accepted(await request('begin:' + describe(item)))
  for (let offset = 0; offset < file.size; offset += chunk) {
    const data = new Uint8Array(await file.slice(offset, offset + chunk).arrayBuffer())
    let binary = ''
    for (let i = 0; i < data.length; i += 8192) binary += String.fromCharCode(...data.subarray(i, i + 8192))
    accepted(await request('data:' + btoa(binary)))
  }
  // The provider has been closed and read back against the exact ciphertext
  // ledger before a successful finish response can advance this revision.
  accepted(await request('finish'))
  await persist({ copies: [item, ...copies], latest: revision, pending: undefined })
}
