import {readFileSync} from 'node:fs'
import {expect,it} from 'vitest'
import {addTake,blank,RATE,diskCopy,type Sound} from '../session'
import {masterPrint} from './master'
import {renderWav} from '../stream/render'
import {PAGE_FRAMES} from '../stream/reader'

const wasm=new WebAssembly.Module(readFileSync(new URL('../mixer.wasm',import.meta.url)))
const source=Float32Array.from({length:PAGE_FRAMES*3+1},(_,i)=>.3*Math.sin(i*.03)+.4*Math.sin(i*.9))
const state={doc:addTake(blank(),'a','Test',0,source.length),media:new Map([['a',diskCopy([source])]])}
const power=(sound:Sound)=>sound.reduce((n,c)=>n+c.reduce((s,v)=>s+v*v,0),0)
it('uses identical sample peaks on both passes and matches audition power independently of WAV gain',async()=>{
  const control=await renderWav(wasm,state,undefined,undefined,{source:'master',depth:24,channels:2,normalizeDb:-1})
  const dry=Buffer.from(await control.arrayBuffer())
  for (const style of ['Neutral','Warm','Presence'] as const){
    const result=await masterPrint(wasm,state,style,100,0)
    const data=Buffer.from(await result.file.arrayBuffer())
    expect(data.equals(dry)).toBe(style==='Neutral')
    expect(power(result.dry)/power(result.wet)).toBeCloseTo(1,6)
    expect(result.dry[0].length).toBeLessThanOrEqual(RATE*12)
    let peak=0
    for(let i=44;i<data.length;i+=3) peak=Math.max(peak,Math.abs(data.readIntLE(i,3)))
    expect(peak/8388608).toBeCloseTo(10**(-1/20),6)
  }
})
it('refuses silent or invalid jobs',async()=>{
  await expect(masterPrint(wasm,{...state,doc:{...state.doc,masterMuted:true}},'Warm',40,0)).rejects.toThrow(/silent/)
  await expect(masterPrint(wasm,state,'Warm',101,0)).rejects.toThrow()
})

import {ToneFilter,toneMatch,toneGains,defaultTone,checkTone,masters} from './tone'
import {LiveMix,levels} from '../stream/liveMix'
import {PageMixer} from '../stream/render'
import {ChannelPages} from '../stream/channelPages'
import {archiveAsync,unpack} from '../archive'
it('reopens the project tone and processes it once in the monitor and successive offline pages',async()=>{
  const tone={...defaultTone,style:'Punch' as const,amount:75,low:3,high:-3}
  const project={...state,doc:{...state.doc,tone}}
  expect((await unpack(await archiveAsync(project.doc,project.media))).doc.tone).toEqual(tone)
  const mixer=new PageMixer(wasm,project)
  const live=new LiveMix(levels(project.doc)),input=new ChannelPages(wasm,project)
  const filter=new ToneFilter(),g=toneGains(tone)
  for(let offset=0;offset<source.length;offset+=PAGE_FRAMES){
    const {left,right}=await mixer.page(offset,source.length)
    const page=await input.page(offset,source.length)
    const a=new Float32Array(left.length),b=a.slice()
    live.render(page.channels!,left.length,0,a,b,0,left.length,offset)
    let error=0
    for(let i=0;i<a.length;i++){
      const expected=filter.sample(source[offset+i],g)
      error=Math.max(error,Math.abs(a[i]-expected),Math.abs(a[i]-left[i]),Math.abs(b[i]-right[i]))
    }
    expect(error).toBeLessThan(1e-5)
  }
  const bypass={...project.doc,tone:{...tone,bypass:true}}
  expect(live.change(levels(bypass).gains)).toBe(true)
  const monitor=new Float32Array(400)
  live.render({left:source,right:source},400,0,monitor,new Float32Array(400),0,400,0)
  expect(monitor.slice(240)).toEqual(source.slice(240,400))
  const print=await masterPrint(wasm,project,tone.style,tone.amount,0,undefined,tone.low,tone.high)
  const file=await renderWav(wasm,project,undefined,undefined,{source:'master',channels:2,depth:24,normalizeDb:-1})
  expect(Buffer.from(await print.file.arrayBuffer()).equals(Buffer.from(await file.arrayBuffer()))).toBe(true)
})
it('validates every preset and bounds reference moves regardless of reference gain',()=>{
  for(const style of Object.keys(masters)) checkTone({...defaultTone,style})
  for(const patch of [{low:7},{amount:101},{style:'bad'},{extra:1},{high:NaN},{bypass:1}])
    expect(()=>checkTone({...defaultTone,...patch})).toThrow()
  const match=toneMatch([source],[source.map(v=>v/2)])
  expect(Math.abs(match.low)+Math.abs(match.high)).toBe(0)
  expect(toneMatch([source],[new Float32Array(48000).fill(.2)])).toEqual({low:6,high:-6})
  expect(()=>toneMatch([source],[new Float32Array(8)])).toThrow()
})

import {preset,styles,type FinishStyle} from '../../src/utils/masterFinish'
import {desktopArrangement} from '../archive'
it('renders all assisted styles through live, file and editable paths',async()=>{
  for(const style of Object.keys(styles) as FinishStyle[]){
    const finish={...preset(style),hiss:40}
    const tone={...defaultTone,finish}
    const project={...state,doc:{...state.doc,tone,tempo:105.5}}
    const restored=await unpack(await archiveAsync(project.doc,project.media))
    expect(restored.doc.tone).toEqual(tone)
    expect((await desktopArrangement(project.doc,project.media)).size).toBeGreaterThan(0)
    const mixer=new PageMixer(wasm,project)
    const live=new LiveMix(levels(project.doc)),input=new ChannelPages(wasm,project)
    let error=0,change=0
    for(let offset=0;offset<source.length;offset+=PAGE_FRAMES){
      const {left,right}=await mixer.page(offset,source.length)
      const page=await input.page(offset,source.length)
      const a=new Float32Array(left.length),b=a.slice()
      live.render(page.channels!,left.length,0,a,b,0,left.length,offset)
      for(let i=0;i<a.length;i++){
        error=Math.max(error,Math.abs(a[i]-left[i]),Math.abs(b[i]-right[i]))
        change+=Math.abs(a[i]-source[offset+i])
      }
    }
    expect(error).toBeLessThan(1e-5)
    expect(change).toBeGreaterThan(1)
    const rendered=await masterPrint(wasm,project,'Neutral',65,0,undefined,0,0,finish)
    expect(power(rendered.dry)/power(rendered.wet)).toBeCloseTo(1,5)
    const expected=await renderWav(wasm,project,undefined,undefined,{source:'master',depth:24,channels:2,normalizeDb:-1})
    expect(Buffer.from(await rendered.file.arrayBuffer()).equals(Buffer.from(await expected.arrayBuffer()))).toBe(true)
  }
},30000)

it('checks encoded master loudness and peak and includes a bounded fading ambience tail',async()=>{
  const updates:number[]=[]
  const render=await masterPrint(wasm,state,'Neutral',65,0,p=>updates.push(p),0,0,preset('Spiral'),{goal:-16,ceiling:-1,tail:2})
  expect(updates.some(p=>p>2/3 && p<1)).toBe(true)
  expect(updates.every((p,i)=>!i||p>updates[i-1])).toBe(true)
  expect(updates.at(-1)).toBe(1)
  expect(render.measured?.peakDb).toBeLessThanOrEqual(-1)
  expect(render.measured?.integrated).toBeLessThanOrEqual(-15.9)
  const pcm=Buffer.from(await render.file.arrayBuffer())
  expect(pcm.length).toBe(44+(source.length+2*RATE)*6)
  expect(pcm.subarray(44+6*source.length).some(v=>v!==0)).toBe(true)
  expect(pcm.subarray(-6).every(v=>v===0)).toBe(true)
})

it('prints the entire recalled two-track balance plus channel strips and master exactly once',async()=>{
  const finish=preset('Clarity')
  const doc=addTake(state.doc,'b','Backing',1100,source.length)
  const media=new Map([...state.media,['b',diskCopy([source.map(v=>v*.37)])] as const])
  doc.tone={...defaultTone,style:'Neutral',finish}
  doc.tracks=doc.tracks.map((track,i)=>({...track,volume:10**(-2/20),pan:i?.15:0,
    assistedMix:{version:1,role:i?'Backing':'Lead',originalDb:0,originalPan:0,appliedDb:-2,appliedPan:i?.15:0,
      strip:{low:-1,high:.5,compression:.35}}}))
  const project=await unpack(await archiveAsync(doc,media))
  expect(project.doc.tracks.map(t=>t.assistedMix)).toEqual(doc.tracks.map(t=>t.assistedMix))
  const print=()=>masterPrint(wasm,project,'Neutral',65,0,undefined,0,0,finish,{goal:-16,ceiling:-1})
  const a=await print(),b=await print()
  const bytes=Buffer.from(await a.file.arrayBuffer())
  expect(bytes.equals(Buffer.from(await b.file.arrayBuffer()))).toBe(true)
  expect(a.measured?.integrated).toBeLessThanOrEqual(-15.9)
  expect(a.measured?.peakDb).toBeLessThanOrEqual(-.999)
  const mixer=new PageMixer(wasm,project)
  const gain=10**(a.gainDb/20)
  const unprocessed=new PageMixer(wasm,{...project,doc:{...project.doc,
    tracks:project.doc.tracks.map(t=>({...t,assistedMix:undefined}))}})
  const frames=1100+source.length
  expect(bytes.length).toBe(44+frames*6)
  let error=0,difference=0
  for(let start=0;start<frames;start+=PAGE_FRAMES){
    const {left,right}=await mixer.page(start,frames)
    const bypass=await unprocessed.page(start,frames)
    for(let i=0;i<left.length;i++){
      difference=Math.max(difference,Math.abs(left[i]-bypass.left[i]),Math.abs(right[i]-bypass.right[i]))
      const at=44+(start+i)*6
      error=Math.max(error,Math.abs(left[i]*gain-bytes.readIntLE(at,3)/8388608),
        Math.abs(right[i]*gain-bytes.readIntLE(at+3,3)/8388608))
    }
  }
  expect(difference).toBeGreaterThan(.001)
  expect(error).toBeLessThan(1e-6)
})
