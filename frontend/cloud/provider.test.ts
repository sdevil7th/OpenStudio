import {afterEach, expect, it, vi} from 'vitest'
import {grant} from './provider'

afterEach(()=>{vi.unstubAllGlobals()})

it.each([
  [429,'900',900000],
  [503,'30',60000],
  [429,'unexpected',60000],
  [503,'9999999',86400000],
] as const)('honors bounded sign-in pauses from HTTP %s with Retry-After %s',async(status,value,delayMs)=>{
  vi.stubGlobal('fetch',async()=>new Response(null,{status,headers:{'Retry-After':value}}))
  for(const provider of ['google','huggingface'] as const){
    await expect(grant(provider,{id:'test',session:'fixture'},'token')).rejects.toMatchObject({delayMs})
  }
})
