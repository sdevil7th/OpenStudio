import { afterEach, expect, it, vi } from 'vitest'
import { archiveAsync } from '../archive'
import { addTake, blank, diskCopy } from '../session'
import { sealedSize } from '../sync/private'

afterEach(() => {
  vi.unstubAllGlobals()
  vi.resetModules()
})

it.each(['audio', 'envelope'])('blocks over-cap %s before a write, retention change or retry', async reason => {
  const source = diskCopy([new Float32Array(64)])
  const snapshot = { doc: addTake(blank(), 'mic', 'Vocal', 0, source.frames), media: new Map([['mic', source]]) }
  const bytes = sealedSize((await archiveAsync(snapshot.doc, snapshot.media)).size)
  const cap = 256 * 1024 * 1024
  if (reason === 'audio') {
    // A valid-size plane with no allocation. Reading even its first block will fail the test.
    source.frames = cap / 4 + 1
    Object.defineProperty(source.planes[0], 'size', { value: source.frames * 4 })
  }
  const read = vi.spyOn(source.planes[0], 'slice')
  const directory = { getFileHandle: vi.fn(), removeEntry: vi.fn() }
  const copies = reason === 'audio' ? [] : [{ bytes: cap - bytes + 1 }]
  const grant = { directory, copies, audit: [] }
  const reply = vi.fn()
  const worker = { postMessage: reply, onmessage: (_event: unknown) => {} }
  vi.stubGlobal('self', worker)
  await import('../sync/folder.worker')
  worker.onmessage({ data: { grant, snapshot, revision: 1 } })
  await vi.waitFor(() => expect(reply).toHaveBeenCalledOnce())
  expect(reply).toHaveBeenCalledWith({ blocked: true, error: 'Folder full · 256 MiB limit' })
  expect(directory.getFileHandle).not.toHaveBeenCalled()
  expect(directory.removeEntry).not.toHaveBeenCalled()
  if (reason === 'audio') expect(read).not.toHaveBeenCalled()
  else expect(read).toHaveBeenCalled()
})
