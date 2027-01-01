import { expect, it } from 'vitest'
import { localAmp, SavedAmpMismatch, verifiedAmp } from './ampStorage'
import { fileHash } from './preset'

it('verifies the device copy before either offline or monitor admission',async()=>{
  const file=new File([new Uint8Array([1,2,3])],'Amp.nam')
  const hash=await fileHash(await file.arrayBuffer())
  const copy=await localAmp(file,hash,'A1')
  const selected=await verifiedAmp(copy,copy.data)
  expect(selected.name).toEqual(file.name)
  expect(await fileHash(await selected.arrayBuffer())).toBe(hash)
  await expect(verifiedAmp(copy,new Uint8Array([1,2,4]).buffer)).rejects.toThrow(SavedAmpMismatch)
  await expect(verifiedAmp(copy,copy.data.slice(1))).rejects.toThrow(/incomplete/)
  await expect(verifiedAmp(copy,undefined)).rejects.toThrow(/missing/)
  await expect(verifiedAmp({...copy,name:'../Amp.nam'},copy.data)).rejects.toThrow(/incomplete/)
})

it('returns only the exact bytes and name verified before an asynchronous library read resolves',async()=>{
  const file=new File([Uint8Array.of(12,34,56)],'Amp.nam')
  const hash=await fileHash(await file.arrayBuffer())
  const copy=await localAmp(file,hash,'LSTM3')
  const pending=verifiedAmp(copy,copy.data)
  new Uint8Array(copy.data).fill(99)
  copy.name='Other.nam'
  const selected=await pending
  expect(await fileHash(await selected.arrayBuffer())).toBe(hash)
  expect(selected.name).toBe('Amp.nam')
})
