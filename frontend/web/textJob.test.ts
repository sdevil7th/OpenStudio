import {expect,it,vi} from 'vitest'
import {wav} from './wav'
import {jobAudio} from './jobAudio'
import {reviewTrim} from './jobPlacement'
import {bindSource,verifySource,requestJob,openRequest,respond,reviewReply,type Brief} from './textJob'
const base:Brief={kind:'speech',project:'session',start:40,seconds:10,tempo:120,text:'Check the room.'}
it('accepts a result only in the requesting project and rejects reversed files',async()=>{
  const {file,code}=await requestJob(base)
  expect(await openRequest(file,code)).toEqual(base)
  await expect(reviewReply(file,code,'session')).rejects.toThrow()
  const reply=await respond(base,new Blob(['payload']),code)
  await expect(openRequest(reply,code)).rejects.toThrow()
  await expect(reviewReply(reply,code,'unrelated')).rejects.toThrow(/different project/)
  const audio=await reviewReply(reply,code,'session')
  expect(await audio.audio?.text()).toBe('payload')
})
it('rejects job paths, markup, malformed times and lengths',async()=>{
  for(const patch of [{text:'[[file]]'},{seconds:1},{start:-1},{kind:'invalid'},{text:' '},{text:'a'.repeat(601)},{path:'x'}])
    await expect(requestJob({...base,...patch} as Brief)).rejects.toThrow()
})

it('keeps seed zero and rejects malformed or inappropriate seed requests',async()=>{
  const music:Brief={...base,kind:'music',seed:0}
  const {file,code}=await requestJob(music)
  expect((await openRequest(file,code)).seed).toBe(0)
  for(const seed of [-1,2147483648,NaN,.5]) await expect(requestJob({...music,seed})).rejects.toThrow(/seed/)
  await expect(requestJob({...base,seed:123})).rejects.toThrow(/seed/)
})
it('binds explicit voice and translation languages and rejects unsupported or partial pairs',async()=>{
  const max:Brief={...base,kind:'translation',source:'bn',target:'hi',text:'ক'.repeat(600)}
  const {file,code}=await requestJob(max)
  expect(await openRequest(file,code)).toEqual(max)
  await expect(requestJob({...max,text:max.text+'!'})).rejects.toThrow(/600/)
  await expect(requestJob({...max,target:'bn'})).rejects.toThrow(/different/)
  await expect(requestJob({...max,source:undefined})).rejects.toThrow()
  await expect(requestJob({...base,source:'bogus' as 'hi'})).rejects.toThrow(/language/)
  await expect(requestJob({...base,target:'de'})).rejects.toThrow(/language/)
  const speech=await requestJob({...base,source:'hi'})
  expect((await openRequest(speech.file,speech.code)).source).toBe('hi')
})

it('preserves speech and translation links across the encrypted desktop protocol and rejects speaker or dialect changes',async()=>{
  const cue={id:'dialogue',text:base.text,from:40,to:440,line:{speaker:'Private actor',language:'hi-IN'}}
  const doc={id:base.project,cues:[cue]}
  const source:Brief={...base,source:'hi',cue:{id:cue.id,to:cue.to}}
  for(const brief of [source,{...source,kind:'translation' as const,target:'ar' as const}]){
    const linked=await bindSource(brief,doc)
    expect(linked.cue?.script).toMatch(/^[a-f0-9]{64}$/)
    expect(JSON.stringify(linked)).not.toContain('Private actor')
    const {file,code}=await requestJob(linked)
    const opened=await openRequest(file,code)
    const reply=await respond(opened,new Blob(['مرحبا']),code)
    const {brief:read}=await reviewReply(reply,code,doc.id)
    expect(await verifySource(read,doc)).toBe(cue)
    for(const patch of [{line:{...cue.line,speaker:'Other'}},{line:{...cue.line,language:'hi'}},{line:undefined},
                       {from:41},{to:500},{id:'different'},{text:'Revised line'}]){
      const changed={...doc,cues:[{...cue,...patch}]}
      await expect(verifySource(read,changed)).rejects.toThrow(/new request/)
      await expect(bindSource(read,changed)).rejects.toThrow(/new request/)
    }
  }
})

it('retains unlabeled and detached legacy jobs but requires regeneration of unverifiable named lines',async()=>{
  const cue={id:'dialogue',text:base.text,from:40,to:440}
  const doc={id:base.project,cues:[cue]}
  const original={...base,cue:{id:cue.id,to:440}}
  expect(await verifySource(original,doc)).toBe(cue)
  expect(await bindSource(original,doc)).toEqual(original)
  const named={...doc,cues:[{...cue,line:{speaker:'Actor',language:'fr'}}]}
  expect(await verifySource(base,named)).toBeUndefined()
  await expect(verifySource(original,named)).rejects.toThrow(/older job.*new request/)
  await expect(bindSource(original,named)).rejects.toThrow(/Match the voice/)
  await expect(bindSource({...original,kind:'translation',source:'en',target:'fr'},named)).rejects.toThrow(/Match the source/)
  await expect(bindSource(original,{...doc,cues:[{...cue,line:{speaker:'Actor',language:'sv'}}]})).rejects.toThrow(/unavailable/)
  await expect(requestJob({...original,cue:{...original.cue,script:'actor'}})).rejects.toThrow(/source cue/)
})

it.each(['header abort','text abort','text short'])('retires a decrypted reply during a final read · %s',async fault=>{
  const translation:Brief={...base,kind:'translation',source:'en',target:'es'}
  const brief:Brief=fault==='header abort'?{...base,kind:'music'}:translation
  const {code}=await requestJob(brief)
  const payload=new Blob(['La respuesta completa.'])
  const file=await respond(brief,payload,code)
  const controller=new AbortController()
  let reached=false
  const read=Blob.prototype.arrayBuffer
  const spy=vi.spyOn(Blob.prototype,'arrayBuffer').mockImplementation(async function(this:Blob){
    const bytes=await read.call(this)
    // This single-page fixture has 36 bytes of transport overhead.
    if(fault==='header abort'?this.size===file.size-36:this.size===payload.size){
      reached=true
      if(fault==='text short')return bytes.slice(0,-1)
      controller.abort(Error('page closed'))
    }
    return bytes
  })
  try{
    await expect(reviewReply(file,code,brief.project,controller.signal)).rejects.toThrow(
      fault==='text short'?/stopped reading/:/page closed/)
    expect(reached).toBe(true)
  }finally{spy.mockRestore()}
  const retry=await reviewReply(file,code,brief.project)
  expect(retry.text??await retry.audio?.text()).toBe(await payload.text())
})

it.each(['music','speech'] as const)('reviews an encrypted %s return without losing the untrimmed stereo source',async kind=>{
  const cue={id:'line',text:base.text,from:base.start,to:base.start+200}
  const doc={id:base.project,cues:[cue]}
  const brief:Brief={...base,kind,...(kind==='music'?{seed:0}:{cue:{id:cue.id,to:cue.to}})}
  const {file,code}=await requestJob(brief)
  const source=await openRequest(file,code)
  const left=new Float32Array(201),right=new Float32Array(201)
  left[200]=.5;right[200]=-.25
  const returned=await respond(source,new Blob([wav([left,right])]),code)
  const result=await reviewReply(returned,code,base.project)
  expect(await verifySource(result.brief,doc)).toBe(kind==='speech'?cue:undefined)
  const {sound}=await jobAudio(result.audio!,new AbortController().signal)
  expect(reviewTrim(result.brief,sound[0].length,{from:base.start,to:base.start+90}))
    .toBe(kind==='music'?base.start+90:cue.to)
  expect(sound.map(c=>c.length)).toEqual([201,201])
  expect(sound[0][200]).toBeCloseTo(.5,4)
  expect(sound[1][200]).toBeCloseTo(-.25,4)
})
