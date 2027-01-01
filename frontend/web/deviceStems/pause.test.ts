import {expect,it,vi} from 'vitest'
import {addTake,blank,readFrames} from '../session'
import {rackDefaults} from '../process/rack'
import {catalog,type Choice} from './catalog'
import {hop,type StemCheckpoint} from './checkpoint'
import {choiceOf,decodePause,encodePause,matchesOriginal,matchesRecipe,pins,readSlot,recipe} from './pause'
import type {Stereo} from './spectrum'
import bs from './bs.json'
import small from './small.json'
import medium from './medium.json'

const approved:Choice={model:'bs-roformer-sw',individual:false,approved:true,outputs:[0]}
const signal=new AbortController().signal
const stereo=(n:number,x:number):Stereo=>[new Float32Array(n).fill(x),new Float32Array(n).fill(-x)]
function create(choice=approved){
  const step=hop(choice)
  const doc=addTake(blank(),'asset','Do not persist',37,step*3+64)
  const original=doc.tracks[0].clips[0]
  const clip={...original,start:original.start+3,offset:3,length:step*3+1}
  const source=[new Float32Array(original.length).fill(.25)]
  const file={name:'private.ckpt',size:catalog[choice.model].bytes} as File
  const progress=(count:number):StemCheckpoint=>({
    clip,choice,source,file,secondsPerWindow:6,
    resume:{start:count*step,tail:[stereo(step,count*.125)]},
    sink:[[0,1].map(ch=>Array.from({length:count},(_,i)=>new Blob([new Float32Array(step).fill((ch?-.25:.25)*(i+1))])))],
  })
  const key=()=>recipe(doc.id,original,clip,false,source,choice,signal)
  return {doc,original,clip,source,file,progress,key,step}
}

it('binds a pause to the actual pinned page lists without persisting a model or permission',async()=>{
  for(const [i,layout] of [bs,small,medium].entries()){
    const hash=await crypto.subtle.digest('SHA-256',new TextEncoder().encode(layout.pages.join('')))
    expect(Buffer.from(hash).toString('hex')).toBe(Object.values(pins)[i])
  }
  const {key,progress}=create()
  const {slot}=await encodePause(await key(),undefined,progress(1),signal)
  expect(readSlot(slot)).toEqual(slot)
  expect(JSON.stringify(slot)).not.toMatch(/Do not persist|private\.ckpt|approved|filename|weights|fileHandle/)
  expect(choiceOf(slot.pause).approved).toBe(false)
  expect(readSlot(undefined)).toEqual({ticket:null})
})

it.each([approved,{...approved,model:'deformer-s',individual:true,outputs:[7]} as Choice])(
  'restores independent stereo page order and the last overlap for $model',async choice=>{
    const {key,progress,clip,source,file,step}=create(choice)
    const identity=await key()
    const first=await encodePause(identity,undefined,progress(1),signal)
    const second=await encodePause(identity,first.slot.pause,progress(2),signal)
    expect(second.page.byteLength).toBe(step*8)
    const read=async(i:number|'tail')=>i==='tail'?second.tail:i===0?first.page:second.page
    const restored=await decodePause(second.slot.pause,identity,clip,source,choice,file,read,signal)
    expect(restored.resume.start).toBe(2*step)
    for(const c of [0,1]){
      expect(restored.resume.tail[0][c][step-1]).toBe(c?-.25:.25)
      const audio={kind:'pcm-f32' as const,frames:2*step,planes:restored.sink[0].map(parts=>new Blob(parts))}
      expect(Array.from((await readFrames(audio,step-1,2))[c])).toEqual(c?[-.25,-.5]:[.25,.5])
    }
    for(const corrupted of [0,1,'tail']){
      const bytes=await read(corrupted as number|'tail')
      const view=new Uint8Array(bytes)
      view[0]^=1
      await expect(decodePause(second.slot.pause,identity,clip,source,choice,file,read,signal)).rejects.toThrow(/incomplete/)
      view[0]^=1
    }
  })

it('blocks wrong source, range, approval, model, outputs, missing pages and incompatible recipe before use',async()=>{
  const {doc,original,clip,source,file,key,progress}=create()
  const identity=await key()
  const {slot}=await encodePause(identity,undefined,progress(1),signal)
  const {pause}=slot
  expect(matchesOriginal(pause,doc.id,{...original,start:original.start+1})).toBe(false)
  expect(matchesOriginal(pause,'other',original)).toBe(false)
  expect(matchesRecipe(pause,doc.id,original,clip,false,approved)).toBe(true)
  expect(matchesRecipe(pause,doc.id,original,{...clip,offset:4},false,approved)).toBe(false)
  expect(matchesRecipe(pause,doc.id,original,clip,true,approved)).toBe(false)
  expect(matchesRecipe(pause,doc.id,original,clip,false,{...approved,outputs:[2]})).toBe(false)
  for(const bad of [{version:'earlier'},{outputs:[0,0]},{pin:'other'},{model:'deformer-s'},{pages:[]},{individual:true}]){
    expect(readSlot({...slot,pause:{...pause,...bad}})).toEqual({ticket:slot.ticket,damaged:true})
  }
  source[0][clip.offset+clip.length-1]=.5
  const changed=await key()
  const read=vi.fn()
  await expect(decodePause(pause,changed,clip,source,approved,file,read,signal)).rejects.toThrow(/source audio/)
  await expect(decodePause(pause,identity,clip,source,{...approved,approved:false},file,read,signal)).rejects.toThrow(/terms/)
  const cancel=new AbortController()
  cancel.abort(Error('cancelled'))
  await expect(decodePause(pause,identity,clip,source,approved,file,read,cancel.signal)).rejects.toThrow(/cancelled/)
  expect(read).not.toHaveBeenCalled()
  await expect(decodePause(pause,identity,clip,source,approved,file,read,signal)).rejects.toThrow(/incomplete/)
  await expect(encodePause(identity,undefined,progress(2),signal)).rejects.toThrow()
  await expect(encodePause(changed,pause,progress(2),signal)).rejects.toThrow(/changed/)
})

it('rejects oversized output without allocating audio',async()=>{
  const {doc,original,clip,source}=create()
  await expect(recipe(doc.id,original,{...clip,length:180*48000},false,source,{...approved,outputs:undefined},signal))
    .rejects.toThrow(/256 MiB/)
})

it.each([approved,{...approved,model:'deformer-s',individual:true,outputs:[7]} as Choice])(
  'binds $model window order, matching overlap and source together before reading audio',async choice=>{
    const {key,progress,clip,source,file}=create(choice)
    const identity=await key()
    const first=await encodePause(identity,undefined,progress(1),signal)
    const second=await encodePause(identity,first.slot.pause,progress(2),signal)
    const {pause}=second.slot
    for(const error of ['reordered pages','older overlap','other source']){
      const current={...identity}
      const altered=structuredClone(pause)
      const pages=[first.page,second.page]
      if(error==='reordered pages'){
        pages.reverse()
        altered.pages.reverse()
      }
      if(error==='older overlap')altered.tail=first.slot.pause.tail
      if(error==='other source'){
        source[0][clip.offset]=.375
        current.signature=altered.signature=(await key()).signature
      }
      const read=vi.fn(async(i:number|'tail')=>i==='tail'?(error==='older overlap'?first.tail:second.tail):pages[i])
      await expect(decodePause(altered,current,clip,source,choice,file,read,signal).then(()=>undefined),error).rejects.toThrow(/incomplete/)
      expect(read).not.toHaveBeenCalled()
    }
  })

it('rejects a pause whose input no longer identifies an excerpt of its original clip',async()=>{
  const {key,progress,original,clip,source,doc}=create()
  const {slot}=await encodePause(await key(),undefined,progress(1),signal)
  for(const diff of [{start:original.start-1},{start:clip.start+100},{offset:12},{asset:'different'}]){
    const input={...slot.pause.input,...diff}
    expect(readSlot({...slot,pause:{...slot.pause,input}})).toEqual({ticket:slot.ticket,damaged:true})
    await expect(recipe(doc.id,original,{...clip,...diff},false,source,approved,signal)).rejects.toThrow(/incomplete/)
  }
})

it('reads an existing pause, upgrades it at the next window and rejects a stale manifest before appending',async()=>{
  const {key,clip,progress,source,file}=create()
  const identity=await key()
  const first=await encodePause(identity,undefined,progress(1),signal)
  const old={...first.slot.pause} as import('./pause').Pause
  delete old.manifest
  const restored=await decodePause(old,identity,clip,source,approved,file,async i=>i==='tail'?first.tail:first.page,signal)
  expect(restored.resume.start).toBe(hop(approved))
  const {slot}=await encodePause(identity,old,progress(2),signal)
  expect(slot.pause.manifest).toMatch(/^[a-f0-9]{64}$/)
  const stale={...old,manifest:slot.pause.manifest}
  await expect(encodePause(identity,stale,progress(2),signal)).rejects.toThrow(/incomplete/)
})

it('keeps a dry rack excerpt bound to the original source offset',async()=>{
  const {doc,original,clip,source}=create()
  original.processing={dry:'dry',offset:10,name:'Original',preset:{version:1,rack:rackDefaults}}
  const input={...clip,offset:clip.offset+10,asset:'dry'}
  const key=await recipe(doc.id,original,input,true,source,approved,signal)
  expect(matchesOriginal(key,doc.id,original)).toBe(true)
  original.processing.offset++
  expect(matchesOriginal(key,doc.id,original)).toBe(false)
  await expect(recipe(doc.id,original,input,true,source,approved,signal)).rejects.toThrow(/incomplete/)
})
