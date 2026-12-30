import { expect, it } from 'vitest'
import { importCode, ledgerHash, newCode, seal, sealedSize, unseal, verifyPrivate } from '../sync/private'

const page = 4 * 1024 * 1024

it('authenticates ordered large files and checks all records without a whole-file buffer', async () => {
  const code = newCode()
  const key = await importCode(code)
  const block = new Blob([new Uint8Array(page)])
  const original = new Blob([block,block,block,block,'last 7!'])
  const first = await seal(original, key)
  const second = await seal(original, key)
  expect(first.size).toBe(sealedSize(original.size))
  expect(await first.slice(0,8).text()).toBe('OSPRIV02')
  const ledger = await ledgerHash(first)
  expect(ledger.startsWith('pages:')).toBe(true)
  expect(ledger).not.toEqual(await ledgerHash(second))
  const reopened = await unseal(first, await importCode(code))
  expect(reopened.size).toBe(original.size)
  expect(await ledgerHash(reopened)).toBe(await ledgerHash(original))
  expect(await reopened.slice(-7).text()).toBe('last 7!')
  await verifyPrivate(second, key)
  const header = 28, stride = page + 28
  const h = first.slice(0,header)
  const a = first.slice(header,header+stride)
  const b = first.slice(header+stride,header+stride*2)
  const tail = first.slice(header + stride*2)
  const other = second.slice(header,header+stride)
  // Missing, duplicate, reordered or substituted pages and changed metadata
  // must stop before any project data is handed to the archive reader.
  for (const damaged of [
    first.slice(0,-1),
    new Blob([first,'x']),
    new Blob([h,b,a,tail]),
    new Blob([h,a,a,tail]),
    new Blob([h,other,b,tail]),
    new Blob([first.slice(0,8),second.slice(8,24),first.slice(24)]),
    new Blob([first.slice(0,-16),new Uint8Array(16)]),
  ]) {
    await expect(unseal(damaged, key)).rejects.toThrow()
  }
})

it('opens a prior single-message backup above the new single-message write threshold', async () => {
  const key = await importCode(newCode())
  const header = new TextEncoder().encode('OSPRIV01')
  const iv = crypto.getRandomValues(new Uint8Array(12))
  const sample = new Uint8Array(4 * page + 1)
  sample[sample.length - 1] = 23
  const bytes = await crypto.subtle.encrypt({ name:'AES-GCM', iv, additionalData:header }, key, sample)
  const output = await unseal(new Blob([header,iv,bytes]),key)
  expect(output.size).toBe(sample.length)
  expect(new Uint8Array(await output.slice(-1).arrayBuffer())[0]).toBe(23)
})
