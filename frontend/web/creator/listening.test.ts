import { expect, it } from 'vitest'
import { addTake, blank, RATE } from '../session'
import { note } from '../collaboration/review'
import { importCode, newCode, seal, unseal } from '../sync/private'
import { waveHeader } from '../stream/containers'
import {
  acceptResponse, checkExcerpt, checkReplies, encryptListening, listeningCopy, maxExcerpt, maxReplies,
  openListening, verifyResponse,
} from './listening'

const span={from:RATE,to:2*RATE}
const doc=addTake({...blank(),name:'Hidden studio name'},'asset','Private part',0,3*RATE)
const wav=new Blob([waveHeader(2,RATE,16),new Uint8Array(4*RATE)])
const notes=[note(RATE,'Keep this'),note(RATE+24,'Try again',2*RATE)]

it('includes only the exact excerpt, times and unlinkable reference inside the encrypted file',async()=>{
  const code=newCode(),key=await importCode(code)
  const copy=await listeningCopy(doc,{...span},wav)
  const second=await listeningCopy(doc,span,wav)
  expect(copy.ref.fingerprint).not.toBe(second.ref.fingerprint)
  const file=await encryptListening(copy,key)
  const plain=await unseal(file,key)
  const text=await plain.slice(0,512).text()
  const metadata=JSON.parse(text.split('\n')[0])
  expect(metadata).toEqual({format:'openstudio-listening-v1',ref:{...span,nonce:copy.ref.nonce,fingerprint:copy.ref.fingerprint}})
  for(const forbidden of [code,doc.id,doc.name,doc.tracks[0].name]) expect(text.includes(forbidden)).toBe(false)
  const {content}=await openListening(file,code)
  if(!('audio' in content)) throw Error('Expected a listening copy')
  expect(await content.audio.arrayBuffer()).toEqual(await wav.arrayBuffer())
  const reply=await encryptListening({ref:copy.ref,notes},key)
  expect(reply.size).toBeLessThan(2048)
  expect((await openListening(reply,code)).content).toEqual({ref:copy.ref,notes})
})

it('bounds byte counts, seconds and media headers and refuses trailing or extra chunks',async()=>{
  expect(()=>checkExcerpt({from:0,to:RATE/4-1},RATE)).toThrow()
  expect(()=>checkExcerpt({from:0,to:maxExcerpt+1},maxExcerpt+1)).toThrow()
  checkExcerpt({from:0,to:maxExcerpt},maxExcerpt)
  await expect(listeningCopy(doc,span,new Blob([wav,'tag']))).rejects.toThrow(/duration/)
  const other=new Blob([waveHeader(1,RATE*2,16),new Uint8Array(4*RATE)])
  await expect(listeningCopy(doc,span,other)).rejects.toThrow(/stereo/)
  const code=newCode(),key=await importCode(code)
  const {ref}=await listeningCopy(doc,span,wav)
  const header=JSON.stringify({format:'openstudio-listening-v1',ref})
  await expect(openListening(await seal(new Blob([header,'\n',other]),key),code)).rejects.toThrow(/stereo/)
  const reply=JSON.stringify({format:'openstudio-listening-v1',ref,notes})
  await expect(openListening(await seal(new Blob([reply,'\n',wav]),key),code)).rejects.toThrow(/Invalid/)
  await expect(openListening(new Blob([new Uint8Array(maxExcerpt*4+64*1024)]),code)).rejects.toThrow(/too large/)
})

it('fails closed on a wrong code, damaged file, invalid data or cancellation',async()=>{
  const code=newCode(),key=await importCode(code)
  const file=await encryptListening(await listeningCopy(doc,span,wav),key)
  await expect(openListening(file,newCode())).rejects.toThrow()
  await expect(openListening(file.slice(0,-1),code)).rejects.toThrow()
  await expect(openListening(await seal(new Blob(['{}\n']),key),code)).rejects.toThrow()
  await expect(openListening(file,code,AbortSignal.abort())).rejects.toThrow()
})

it('requires the exact same project, time and mix before installing a reply',async()=>{
  const {ref}=await listeningCopy(doc,span,wav)
  await verifyResponse(doc,{ref,notes},wav)
  await expect(verifyResponse({...doc,id:blank().id},{ref,notes},wav)).rejects.toThrow(/different/)
  const shifted={ref:{...ref,from:RATE-1,to:2*RATE-1},notes:[notes[0]]}
  await expect(verifyResponse(doc,shifted,wav)).rejects.toThrow(/different/)
  await expect(verifyResponse(doc,{ref,notes},new Blob([wav.slice(0,-1),'X']))).rejects.toThrow(/different/)
  const chosen=new Set([notes[1].id])
  const accepted=acceptResponse(doc,{ref,notes},chosen)
  expect(accepted.markers).toEqual([expect.objectContaining({name:'Try again',from:RATE+24,to:RATE*2})])
  expect(doc.markers).toBeUndefined()
  await verifyResponse(accepted,{ref,notes},wav)
  expect(()=>acceptResponse(accepted,{ref,notes},chosen)).toThrow(/already/)
  expect(()=>acceptResponse(doc,{ref,notes},new Set(['unrelated']))).toThrow()
})

it('restricts notes to this excerpt, rejects ambiguous or hidden data and bounds count',()=>{
  for(const value of [
    [],[...notes,...notes],[note(RATE-1,'Outside')],[note(RATE*2,'After')],[note(RATE,'Over',RATE*2+1)],
    [note(RATE,'Multi\nline')],[note(RATE,'x'.repeat(81))],[{...notes[0],contact:'private'}],
    Array.from({length:maxReplies+1},()=>note(RATE,'Too many')),
  ]) expect(()=>checkReplies(span,value)).toThrow()
})

it('gives the artist panel only a bounded preview and verified note approval action',async()=>{
  const {listeningSource}=await import('./listeningSource')
  const revision=Symbol()
  let renders=0
  let accepted
  const source=listeningSource(doc,revision,0,async request=>{
    renders++
    expect(request).toEqual(span)
    return wav
  },()=>{},async next=>{accepted=next})
  expect('doc' in source).toBe(false)
  expect('media' in source).toBe(false)
  const signal=new AbortController().signal
  await expect(source.prepare({from:0,to:RATE*4},signal)).rejects.toThrow()
  await expect(source.prepare(span,AbortSignal.abort())).rejects.toThrow()
  expect(renders).toBe(0)
  const {ref}=await source.prepare(span,signal)
  await expect(source.verify({ref:{...ref,fingerprint:'0'.repeat(64)},notes},signal)).rejects.toThrow()
  expect(accepted).toBeUndefined()
  const review=await source.verify({ref,notes},signal)
  expect(review.revision).toBe(revision)
  expect(accepted).toBeUndefined()
  await review.accept(new Set([notes[1].id]))
  expect(accepted).toMatchObject({markers:[{name:'Try again'}]})
})
