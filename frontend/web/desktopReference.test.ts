import { readFileSync } from 'node:fs'
import { crc32 } from 'node:zlib'
import { expect, it, vi } from 'vitest'
import { preset } from '../src/utils/masterFinish'
import { readCollectedProject } from '../src/platform/project/portableProject'
import { desktopReference, openSession } from './archive'
import { groups } from './groups'
import { defaultTone } from './render/tone'
import { addTake, blank, diskCopy, end, RATE, type Source } from './session'
import { waveHeader } from './stream/containers'
import { renderWav } from './stream/render'

const wasm=new WebAssembly.Module(readFileSync(new URL('./mixer.wasm',import.meta.url)))
const options={source:'master',channels:2,rate:48000,depth:32} as const

function session() {
  const count=65545
  const doc=addTake(addTake(blank(),'voice','Voice',19,count),'drums','Drums',0,count)
  const media=new Map<string,Source>([
    ['voice',diskCopy([Float32Array.from({length:count},(_,i)=>Math.sin(i*.14)*.6)])],
    ['drums',[new Float32Array(count).fill(.8)]],
  ])
  doc.tempo=120.5
  doc.tempoMarkers=[{id:'next',frame:300,tempo:95}]
  doc.notes='Private lyric'
  doc.master=.6
  doc.buses=groups(doc)
  doc.buses[1].output=0
  doc.buses[0].pan=.3
  doc.buses[0].gain=.5
  const voice=doc.tracks[0]
  voice.soloed=true
  voice.mainOff=true
  voice.sends=[{bus:1,gain:.8,pre:false,muted:false}]
  voice.inserts={width:1,drive:.3,mix:.8,bypass:false}
  voice.automation=[{frame:0,gain:.6},{frame:640,gain:1}]
  doc.tone={...defaultTone,style:'Neutral',finish:preset('Clarity')}
  return {doc,media}
}

async function inspect(file:Blob) {
  const bytes=Buffer.from(await file.arrayBuffer())
  const entries=new Map<string,Buffer>()
  let start=0
  while(bytes.readUInt32LE(start)===0x04034b50) {
    const payload=start+30+bytes.readUInt16LE(start+26)
    const finish=payload+bytes.readUInt32LE(start+18)
    const name=bytes.toString('ascii',start+30,payload)
    const body=bytes.subarray(payload,finish)
    expect(crc32(body)).toBe(bytes.readUInt32LE(start+14))
    expect(entries.has(name)).toBe(false)
    entries.set(name,body)
    start=finish
  }
  return entries
}

it('prints the real routed mix once, preserving timing, all original media and the active project identity',async()=>{
  const state=session(), {doc,media}=state
  const before=structuredClone(doc)
  const render=vi.fn(async(...args:Parameters<Parameters<typeof desktopReference>[2]['render']>)=>{
    const [snapshot,,progress,range,format]=args
    expect(snapshot).toEqual(state)
    expect(range).toBeUndefined()
    expect(format).toEqual(options)
    return renderWav(wasm,snapshot,progress,range,format)
  })
  const progress:number[]=[]
  const zip=await desktopReference(doc,media,{render},undefined,v=>progress.push(v))
  expect(render).toHaveBeenCalledTimes(1)
  expect(progress.at(-1)).toBe(1)
  expect(progress).toEqual([...progress].sort((a,b)=>a-b))
  expect(doc).toEqual(before)
  expect(media.size).toBe(2)
  await expect(openSession(zip)).rejects.toThrow()
  const files=await inspect(zip)
  expect(files.size).toBe(4)
  const descriptor=files.get('OpenStudio-reference.osproj')!.toString()
  expect(descriptor).not.toContain('Private lyric')
  const project=readCollectedProject(descriptor)
  expect(project.data).toMatchObject({projectPersistentId:doc.id,masterVolume:1,masterPan:0,masterMono:false,
    isMasterMuted:false,tempo:120.5,tempoMarkers:[{id:'next',time:300/RATE,tempo:95}]})
  expect(project.data).not.toHaveProperty('masterFinish')
  expect(project.data).not.toHaveProperty('studioMix')
  const [reference,...others]=project.data.tracks
  expect(reference).toMatchObject({volume:1,volumeDB:0,muted:false,soloed:false,pan:0,recordSafe:true})
  expect(reference.clips).toMatchObject([{filePath:'media/studio-reference.wav',startTime:0,offset:0,duration:end(doc)/RATE}])
  expect(others.map(t=>t.id)).toEqual(doc.tracks.map(t=>t.id))
  for (const track of others) {
    expect(track).toMatchObject({muted:true,soloed:false})
    expect(files.has(track.clips![0].filePath as string)).toBe(true)
  }
  const expected=Buffer.from(await (await renderWav(wasm,state,undefined,undefined,options)).arrayBuffer())
  expect(files.get('media/studio-reference.wav')!.equals(expected)).toBe(true)
  expect(expected.readFloatLE(58+4000)).not.toBe(0)
})

it('rejects cancellation, silence, unexpected length, corruption, unsafe peak and wrong format',async()=>{
  const {doc,media}=session()
  const n=end(doc)
  const data=new Float32Array(n*2)
  const header=waveHeader(2,n)
  const run=(blob:Blob)=>desktopReference(doc,media,{render:async()=>blob})
  await expect(run(new Blob([header]))).rejects.toThrow(/Incomplete/)
  await expect(run(new Blob([waveHeader(1,n),data]))).rejects.toThrow(/format/)
  await expect(run(new Blob([header,data]))).rejects.toThrow(/silent/)
  data[data.length-1]=NaN
  await expect(run(new Blob([header,data]))).rejects.toThrow(/Invalid/)
  data[data.length-1]=-1.01
  await expect(run(new Blob([header,data]))).rejects.toThrow(/Lower/)
  data[data.length-1]=1
  const abort=new AbortController()
  const render=vi.fn(async()=>new Blob([header,data]))
  await expect(desktopReference(doc,media,{render},abort.signal,()=>abort.abort())).rejects.toMatchObject({name:'AbortError'})
  await expect(desktopReference({...doc,masterMuted:true},media,{render})).rejects.toThrow(/Unmute/)
  expect(render).toHaveBeenCalledTimes(1)
})
