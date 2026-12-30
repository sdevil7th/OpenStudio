import { describe, expect, it, vi } from 'vitest'
import { developmentStorage } from './providers'
import { publishRevision, readRevision, RetryableTransfer, type Revision, type Storage } from './revision'

function fixture(parent: string | null = null): Revision {
  return { parent, project: new Blob(['{"version":"1.2.0"}']), media: new Map([
    ['media/take-A.wav', new Blob(['original'])], ['media/take-B.wav', new Blob(['original'])],
  ]) }
}

function memory() {
  const objects = new Map<string, Blob>(), writes: string[] = []
  const storage: Storage = {
    async read(path) { return objects.get(path) ?? null },
    async create(path, data) {
      if (objects.has(path)) throw Error('Overwriting an immutable object.')
      writes.push(path)
      objects.set(path, data)
    },
  }
  return { storage, objects, writes }
}

describe('personal storage protocol', () => {
  it('publishes a manifest last, deduplicates and recovers a complete immutable copy', async () => {
    const { storage, writes } = memory()
    const input = fixture()
    const hash = await publishRevision(storage, input)
    expect(writes).toEqual([expect.stringMatching(/^objects\//), expect.stringMatching(/^objects\//), 'revisions/' + hash])
    const copy = await readRevision(storage, hash)
    expect(await copy.project.text()).toBe(await input.project.text())
    expect([...copy.media.keys()]).toEqual([...input.media.keys()])
    for (const file of copy.media.values()) expect(await file.text()).toBe('original')
    expect(await publishRevision(storage, copy)).toBe(hash)
    expect(writes).toHaveLength(3)
    const right = await publishRevision(storage, { ...fixture(hash), project: new Blob(['edit one']) })
    const left = await publishRevision(storage, { ...fixture(hash), project: new Blob(['edit two']) })
    expect(right).not.toBe(left)
    expect((await readRevision(storage, right)).parent).toBe(hash)
    expect((await readRevision(storage, left)).parent).toBe(hash)
    expect(writes.filter(key => key.startsWith('objects/'))).toHaveLength(4)
  })

  it('reuses a verified chunk on retry after a provider quota failure', async () => {
    const { storage, writes } = memory()
    const copy = fixture()
    const large = new Blob([new Uint8Array(4 * 1024 * 1024), 'last'])
    copy.media = new Map([['one', large]])
    const create = storage.create
    storage.create = async (path, data) => {
      if (writes.length === 2) throw Error('Quota exhausted')
      await create(path, data)
    }
    await expect(publishRevision(storage, copy)).rejects.toThrow('Quota exhausted')
    expect(writes).toHaveLength(2)
    expect(writes.every(key => key.startsWith('objects/'))).toBe(true)
    storage.create = create
    const hash = await publishRevision(storage, copy)
    expect(writes).toHaveLength(4)
    const restored = (await readRevision(storage, hash)).media.get('one')!
    expect(restored.size).toBe(large.size)
    expect(await restored.slice(-4).text()).toBe('last')
  })

  it('reconciles a lost write acknowledgement, then stops retrying repeated outages', async () => {
    const { storage, writes } = memory()
    const create = storage.create
    storage.create = async (path, data) => { await create(path, data); throw new RetryableTransfer() }
    const hash = await publishRevision(storage, fixture())
    expect(writes).toHaveLength(3)
    const fail = vi.fn(async () => { throw new RetryableTransfer() })
    await expect(readRevision({ ...storage, read: fail }, hash)).rejects.toThrow('Temporary')
    expect(fail).toHaveBeenCalledTimes(3)
  })

  it('does not publish through readback corruption, cancellation or unsafe paths', async () => {
    const { storage, writes, objects } = memory()
    const malformed = { ...fixture(), media: new Map([['../secret', new Blob(['x'])]]) }
    await expect(publishRevision(storage, malformed)).rejects.toThrow()
    await expect(readRevision(storage, '../secret')).rejects.toThrow()
    expect(writes).toHaveLength(0)

    const cancel = new AbortController()
    const create = storage.create
    storage.create = async (path, data) => { await create(path, data); cancel.abort() }
    await expect(publishRevision(storage, fixture(), cancel.signal)).rejects.toMatchObject({ name: 'AbortError' })
    expect(writes).toHaveLength(1)
    objects.set(writes[0], new Blob(['wrong']))
    await expect(publishRevision(storage, fixture())).rejects.toThrow('incomplete')
    expect(writes).toHaveLength(1)
  })

  it('keeps a manifest unavailable when readback fails and rejects missing media on restore', async () => {
    const { storage, writes, objects } = memory()
    const read = storage.read
    storage.read = async (path, limit) => path.startsWith('revisions/') ? null : read(path, limit)
    await expect(publishRevision(storage, fixture())).rejects.toThrow('incomplete')
    storage.read = read
    const hash = await publishRevision(storage, fixture())
    expect(writes).toHaveLength(3)
    objects.delete(writes[1])
    await expect(readRevision(storage, hash)).rejects.toThrow('incomplete')
  })
})

describe('development-only transport requests', () => {
  const allowed = { privateAppSpace: true, hardFreeLimit: true, projectStorageAllowed: true }
  const key = 'objects/' + '1'.repeat(64)
  it('uses Dropbox App Folder create-only semantics and stops on account switch', async () => {
    const scope = { provider: 'dropbox' as const, account: 'alice' }
    const grant = { ...scope, ...allowed }
    const execute = vi.fn(async () => null)
    const storage = developmentStorage(scope, { inspect: async () => grant, execute })
    await storage.create(key, new Blob(['x']))
    expect(execute).toHaveBeenCalledWith(expect.objectContaining({
      operation: 'filesUpload', mode: 'add', path: '/openstudio/v1/' + key, autorename: false, strict_conflict: true,
    }), undefined)
    grant.account = 'bob'
    await expect(storage.read(key, 1)).rejects.toThrow('eligibility')
    expect(execute).toHaveBeenCalledTimes(1)
  })

  it('pins a private HF bucket, requires a free limit and refuses ambiguous use', async () => {
    const scope = { provider: 'huggingface' as const, account: 'alice', bucket: 'private' }
    const grant = { ...scope, ...allowed }
    const execute = vi.fn(async () => null)
    const storage = developmentStorage(scope, { inspect: async () => grant, execute })
    await storage.create(key, new Blob(['x']))
    expect(execute).toHaveBeenCalledWith(expect.objectContaining({
      operation: 'PutObject', Bucket: scope.bucket, Key: 'openstudio/v1/' + key, IfNoneMatch: '*',
    }), undefined)
    for (const field of ['privateAppSpace', 'hardFreeLimit', 'projectStorageAllowed'] as const) {
      grant[field] = false
      await expect(storage.create(key, new Blob(['x']))).rejects.toThrow('eligibility')
      grant[field] = true
    }
    grant.bucket = 'other'
    await expect(storage.read(key, 1)).rejects.toThrow('eligibility')
    await expect(storage.read('../other', 1)).rejects.toThrow('Invalid storage key')
    expect(execute).toHaveBeenCalledTimes(1)
  })
})
