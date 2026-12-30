import {it,expect} from 'vitest'
import {waveHeader} from '../stream/containers'
import {inspectWav} from './inspectWav'

it.each([1,2])('verifies all header fields and audio length for %i channel share',async channels=>{
  const header=waveHeader(channels,441,16,44100)
  const bytes=new Uint8Array(882*channels)
  const file=new Blob([header,bytes])
  expect(await inspectWav(file)).toContain('0.010 s')
  await expect(inspectWav(file.slice(0,-1))).rejects.toThrow()
  await expect(inspectWav(new Blob([header,bytes,bytes]))).rejects.toThrow()
  header[8]=0
  await expect(inspectWav(new Blob([header,bytes]))).rejects.toThrow()
})
