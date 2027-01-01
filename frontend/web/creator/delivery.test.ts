import { expect, it } from 'vitest'
import { newSheet } from './splits'
import { delivery } from './delivery'
import { wav } from '../wav'

it('rejects restricted or unverified rights, missing evidence or consent and invalid files',async()=>{
  const sheet=newSheet('Artist','Noon')
  sheet.credits[0].role='Producer'
  const samples=new Float32Array(4800)
  const cover=new File(['not a PNG'],'cover.png')
  const run=(allow=true,channels=2)=>delivery(sheet,new File([wav(Array(channels).fill(samples))],'a.wav'),
    cover,'Clean',allow,new AbortController().signal)
  await expect(run()).rejects.toThrow(/rights/)
  sheet.rights='Restricted use'
  await expect(run()).rejects.toThrow(/rights/)
  sheet.rights='Licensed material'
  await expect(run()).rejects.toThrow(/license/)
  sheet.rights='Original material'
  await expect(run(false)).rejects.toThrow(/permission/)
  await expect(run(true,1)).rejects.toThrow(/stereo/)
  await expect(run()).rejects.toThrow(/square PNG/)
})
