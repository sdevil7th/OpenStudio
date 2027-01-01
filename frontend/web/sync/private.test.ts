import { expect, it } from 'vitest'
import { importCode, ledgerHash, newCode, seal, sealedSize, unseal, verifyPrivate } from './private'
import { expired } from './folder'
import { expireVersions } from '../library'

it('preserves bytes across private copies, rejects tampering and never exports the device key', async () => {
  const code = newCode()
  const key = await importCode(code)
  expect(key.extractable).toBe(false)
  const data = new Blob(['studio'])
  const file = await seal(data, key)
  expect(await file.slice(0,8).text()).toBe('OSPRIV01')
  expect(file.size).toBe(sealedSize(data.size))
  const legacy = await crypto.subtle.digest('SHA-256', await file.arrayBuffer())
  const expected = Buffer.from(legacy).toString('hex')
  expect(await ledgerHash(file, expected)).toBe(expected)
  await verifyPrivate(file, key)
  expect(await (await unseal(file, await importCode(code))).text()).toBe('studio')
  await expect(unseal(file, await importCode(newCode()))).rejects.toThrow()
  const b = new Uint8Array(await file.arrayBuffer())
  b[26] ^= 1
  await expect(unseal(new Blob([b]), key)).rejects.toThrow()
  expect(() => importCode('123')).toThrow()
})

it('expires only explicitly trashed local versions after the full 30 days', () => {
  const v = { name: 'mix', id: crypto.randomUUID(), size: 1, saved: 1 }
  const trash = { ...v, id: crypto.randomUUID(), trashed: 1000 }
  expect(expireVersions([v, trash], 30 * 86400000 + 999)).toEqual([])
  expect(expireVersions([v, trash], 30 * 86400000 + 1000)).toEqual([trash])
})

it('retains hourly and daily checkpoints and protects the latest two under size pressure', () => {
  const day = 86400000, now = day * 100
  const copies = Array.from({ length: 23 }, (_,i) => ({ name: String(i), saved: now, bytes: 128, hash: 'h' }))
  copies[21].saved -= day
  copies[22].saved -= 31 * day
  expect(expired(copies, now).map(c => c.name)).toEqual(['20','22'])
  expect(expired(copies.map(c => ({ ...c, bytes: 67 * 1048576 })), now)).toHaveLength(21)
  expect(expired(copies, now - 100 * day)).toEqual([])
})

it('validates private envelope limits before any file reads', async () => {
  expect(() => sealedSize(0)).toThrow()
  expect(() => sealedSize(1152 * 1024 * 1024)).toThrow()
  expect(sealedSize(1024 * 1024 * 1024)).toBeLessThan(1152 * 1024 * 1024)
  const file = new Blob(['no'])
  Object.defineProperty(file, 'size', { value: 1152 * 1024 * 1024 + 1 })
  const key = await importCode(newCode())
  await expect(unseal(file, key)).rejects.toThrow(/size/)
  await expect(seal(file, key)).rejects.toThrow(/size/)
})
