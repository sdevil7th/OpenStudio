import { archiveAsync } from '../archive'
import { storageBytes, uid } from '../session'
import type { Snapshot } from '../library'
import { expired, type Copy, type Grant } from './folder'
import { ledgerHash, seal, sealedSize, verifyPrivate } from './private'

const cap = 256 * 1024 * 1024
function full() {
  self.postMessage({ error: 'Folder full · 256 MiB limit', blocked: true })
}

// Wait for the owner to durably commit each intent. A lost acknowledgement is
// reconciled by filename and ciphertext hash when the workspace reopens.
function persist(state: Partial<Grant>) {
  return new Promise<void>((resolve, reject) => {
    self.onmessage = event => event.data === 'committed' ? resolve() : reject(Error())
    self.postMessage({ persist: state })
  })
}

async function write({ grant, snapshot, revision }: { grant: Grant; snapshot: Snapshot; revision: number }) {
  if (!grant.directory || typeof grant.directory === 'string') throw Error('Wrong folder adapter.')
  const { directory, key, audit } = grant
  const copies = grant.copies.slice()
  const now = Date.now()
  async function existing(name: string) {
    if (!/^copy-[a-f0-9-]{36}\.osprivate$/.test(name)) throw Error()
    try { return await (await directory.getFileHandle(name)).getFile() }
    catch (e) {
      if (e instanceof DOMException && e.name === 'NotFoundError') return null
      throw e
    }
  }
  async function verify(item: Copy) {
    const stored = await existing(item.name)
    if (!stored || stored.size !== item.bytes || await ledgerHash(stored, item.hash) !== item.hash) throw Error()
    return stored
  }

  if (grant.latest !== revision || grant.pending) {
    let item = grant.pending
    // A failed create can leave an empty file. A nonempty file must verify exactly.
    if (!item || !(await existing(item.name))?.size) {
      const space = cap - copies.reduce((n, it) => n + it.bytes, 0)
      if (storageBytes(snapshot.media) > space) return full()
      const zip = await archiveAsync(snapshot.doc, snapshot.media)
      if (sealedSize(zip.size) > space) return full()
      const file = await seal(zip, key)
      const name = item?.name ?? 'copy-' + uid() + '.osprivate'
      item = { name, hash: await ledgerHash(file), bytes: file.size, saved: now, revision }
      await persist({ pending: item })
      const handle = await directory.getFileHandle(name, { create: true })
      if ((await handle.getFile()).size) throw Error()
      const writer = await handle.createWritable()
      try {
        await writer.write(file)
        await writer.close()
      } catch (error) { await writer.abort().catch(() => {}); throw error }
    }
    await verifyPrivate(await verify(item), key)
    copies.unshift(item)
    await persist({ copies, latest: item.revision, pending: undefined })
  } else {
    await verifyPrivate(await verify(copies[0]), key)
  }
  const retired = expired(copies, now)
  if (retired.length) {
    await verifyPrivate(await verify(copies[1]), key)
    for (const old of retired) {
      try {
        await verify(old)
        await directory.removeEntry(old.name)
        audit.push(old.name)
        copies.splice(copies.indexOf(old), 1)
      } catch { /* Leave changed or unavailable objects alone. Never broaden a deletion. */ }
    }
    await persist({ copies, audit: audit.slice(-64) })
  }
  self.postMessage({ done: true })
}

self.onmessage = event => {
  void write(event.data).catch(() => self.postMessage({ error: 'Folder unavailable · retry queued' }))
}
