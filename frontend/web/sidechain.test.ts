import { readFileSync } from 'node:fs'
import { expect, it } from 'vitest'
import { archiveAsync, unpack } from './archive'
import { addTake, blank, diskCopy, RATE, validate, type Media } from './session'
import { duckInput, analyzeKey, previewKey } from './sidechain'
import { groups } from './groups'
import { routeBatch } from './groupBatch'
import { ChannelPages } from './stream/channelPages'
import { LiveMix, levels } from './stream/liveMix'
import { isolatedTrack } from './shell/trackActions'
import { renderWav, PageMixer } from './stream/render'
import { mixdown } from './mix'

const wasm=new WebAssembly.Module(readFileSync(new URL('./mixer.wasm',import.meta.url)))
const settings={threshold:-30,depth:12,release:200}
function fixture() {
  const n=RATE*2
  const doc=addTake(addTake(blank(),'src','Source',0,n),'target','Destination',0,n)
  const [key,target]=doc.tracks
  key.muted=true
  key.volume=0
  key.clips[0].offset=12
  const pcm=new Float32Array(n+12)
  pcm.fill(.3,RATE/2+12,RATE+12)
  const music=new Float32Array(n).fill(.5)
  const media:Media=new Map([['src',[pcm,pcm.map(v=>-v)]],['target',[music]]])
  return {doc,key,target,media}
}

it('bakes only pre-fader sidechain data and matches live, local and streamed paths through a parent bus',async()=>{
  const {doc,key,target,media}=fixture()
  doc.buses=groups(doc)
  doc.buses[1].output=2
  target.sends=[{bus:1,pre:true,gain:.2,muted:false}]
  doc.notes='Private'
  const input=duckInput(doc,media,key,target,settings)
  expect(input.doc.notes).toBeUndefined()
  expect(input.media.size).toBe(1)
  input.media.set('src',diskCopy(input.media.get('src') as Float32Array[]))
  const {points,phrases}=await analyzeKey(wasm,input)
  expect(target.automation).toBeUndefined()
  expect(phrases).toBe(1)
  expect(points.map(p=>p.frame)).toEqual([23520,24000,48000,57600])
  target.automation=points
  validate(doc,media)
  const restored=await unpack(await archiveAsync(doc,media))
  expect(restored.doc.tracks[1].automation).toEqual(points)
  const mixed=mixdown(wasm,doc,media)
  expect(mixed[0][0]).toBeCloseTo(.6,6)
  expect(mixed[0][30000]).toBeCloseTo(.5*10**(-12/20)+.1,6)
  expect(mixed[0][58000]).toBeCloseTo(.6,6)
  const from=23500,to=24500
  const rendered=await new PageMixer(wasm,restored).page(from,to)
  const dry=await new ChannelPages(wasm,restored).page(from,to)
  const left=new Float32Array(to-from),right=new Float32Array(to-from)
  new LiveMix(levels(doc)).render(dry.channels!,to-from,0,left,right,0,to-from,from)
  expect(rendered.left).toEqual(mixed[0].slice(from,to))
  expect(left.every((v,i)=>Math.abs(v-rendered.left[i])<1e-6)).toBe(true)
})

it('declines self keys, stale assignments, silent sources and existing automation',async()=>{
  const {doc,key,target,media}=fixture()
  const input=()=>duckInput(doc,media,key,target,settings)
  expect(()=>duckInput(doc,media,key,key,settings)).toThrow('different')
  expect(()=>duckInput(doc,media,{...key},target,settings)).toThrow()
  const selected=await analyzeKey(wasm,duckInput(doc,media,key,target,settings,{from:30000,to:40000}))
  expect(selected.points.map(p=>p.frame)).toEqual([30000,30480,39520,40000])
  await expect(analyzeKey(wasm,duckInput(doc,media,key,target,settings,{from:30000,to:30500})))
    .rejects.toThrow('longer range')
  key.clips[0].level={muted:false,gain:0,span:2*RATE,skip:0,fadeIn:0,fadeOut:0}
  await expect(analyzeKey(wasm,input())).rejects.toThrow(/threshold/)
  key.clips[0].level.muted=true
  expect(input).toThrow(/active/)
  target.automation=[{frame:2,gain:.3}]
  expect(input).toThrow(/empty/)
})

it('declines too many phrases before publishing a partial automation lane',async()=>{
  const {doc,key,target,media}=fixture()
  const signals=new Float32Array(4*RATE)
  for(let i=0;i<signals.length;i+=4800) signals[i]=1
  media.set('src',[signals])
  Object.assign(key.clips[0],{offset:0,length:signals.length})
  await expect(analyzeKey(wasm,duckInput(doc,media,key,target,{threshold:-50,depth:3,release:40})))
    .rejects.toThrow(/32 phrases/)
  expect(target.automation).toBeUndefined()
})

it.each([undefined,160])('plays a dry key before mute and matches stereo and stems across blocks, low cut %s',async(highPass)=>{
  const {doc,key,target,media}=fixture()
  doc.buses=groups(doc)
  target.sends=[{bus:1,pre:true,gain:.2,muted:false}]
  target.automation=[{frame:0,gain:.8}]
  if(highPass)for(const channel of media.get('src') as Float32Array[]){
    for(let i=0;i<channel.length;i++)channel[i]*=Math.sin(i*Math.PI/8)
  }
  target.duck={...settings,key:key.id,...(highPass?{highPass}:{})}
  validate(doc,media)
  const snapshot=await unpack(await archiveAsync(doc,media))
  expect(snapshot.doc.tracks[1].duck).toEqual(target.duck)
  const mixed=mixdown(wasm,doc,media)
  expect(mixed[0][0]).toBeCloseTo(.5,6)
  expect(mixed[0][30000]).toBeCloseTo(.5*10**(-12/20),5)
  const render=new PageMixer(wasm,snapshot)
  const channels=new ChannelPages(wasm,snapshot)
  const live=new LiveMix(levels(snapshot.doc))
  const stem={from:0,to:RATE*2,ids:new Set([target.clips[0].id]),name:'Backing',bytes:RATE*8}
  for(let start=0;start<RATE*2;){
    const page=await render.page(start,RATE*2,stem)
    const n=page.left.length
    const ch=await channels.page(start,start+n)
    const left=new Float32Array(n),right=new Float32Array(n)
    for(let i=0;i<n;i+=128)live.render(ch.channels!,n,i,left,right,i,Math.min(128,n-i),start+i)
    expect(left.every((v,i)=>Math.abs(v-page.left[i])<1e-6&&Math.abs(v-mixed[0][start+i])<1e-6)).toBe(true)
    expect(right.every((v,i)=>Math.abs(v-page.right[i])<1e-6)).toBe(true)
    start+=n
  }
  doc.tracks.reverse()
  expect(mixdown(wasm,doc,media)[0][30000]).toBeCloseTo(mixed[0][30000],6)
  key.layers=true
  key.clips.push({...key.clips[0],id:'cancel',asset:'reverse'})
  media.set('reverse',(media.get('src') as Float32Array[]).map(x=>x.map(v=>-v)))
  expect(mixdown(wasm,doc,media)[0][30000]).toBeCloseTo(.5,6)
  target.duck={...settings,key:target.id}
  expect(()=>validate(doc,media)).toThrow(/sidechain/)
})

it('preserves key attenuation without exporting its audio, sends or extra duration when sharing a single track',async()=>{
  const {doc,key,target,media}=fixture()
  doc.buses=groups(doc)
  key.soloed=true
  key.muted=false
  key.volume=1
  key.sends=[{bus:1,pre:true,gain:.9,muted:false}]
  target.clips[0].length=RATE
  target.duck={key:key.id,...settings}
  const {snapshot,range}=isolatedTrack({doc,media},target)
  const wave=Buffer.from(await (await renderWav(wasm,snapshot,undefined,range)).arrayBuffer())
  expect(wave.length).toBe(44+RATE*4)
  expect(wave.readInt16LE(44)/32768).toBeCloseTo(.5,4)
  for(const offset of [0,2])expect(wave.readInt16LE(44+30000*4+offset)/32768).toBeCloseTo(.5*10**(-12/20),4)
  expect(key.soloed).toBe(true)
  expect(key.muted).toBe(false)
})

it('rejects invalid cutoffs and leaves the key audio intact while rejecting low rumble',async()=>{
  const {doc,key,target,media}=fixture()
  const pcm=Float32Array.from({length:RATE*2+12},(_,i)=>.4*Math.sin(2*Math.PI*25*i/RATE))
  media.set('src',[pcm,pcm.map(v=>-v)])
  for(const highPass of [0,19,20.5,501,NaN,Infinity]){
    target.duck={key:key.id,...settings,highPass}
    expect(()=>validate(doc,media)).toThrow(/sidechain/)
  }
  const filtered={...settings,highPass:400}
  target.duck={key:key.id,...filtered}
  expect(mixdown(wasm,doc,media)[0][RATE]).toBeCloseTo(.5,6)
  await expect(analyzeKey(wasm,duckInput(doc,media,key,target,filtered))).rejects.toThrow(/threshold/)
  expect((await analyzeKey(wasm,duckInput(doc,media,key,target,settings))).phrases).toBe(1)
  expect(pcm[480]).toBeCloseTo(.4,6)
  target.automation=[{frame:0,gain:.4}]
  const listen=(highPass?:number)=>duckInput(doc,media,key,target,{...settings,highPass},
    {from:1000,to:RATE+1000},true)
  const wet=await previewKey(wasm,listen(400)),dry=await previewKey(wasm,listen())
  expect(dry.right).toHaveLength(RATE)
  expect(dry.right.some(v=>v>.19)).toBe(true)
  expect(wet.left.slice(2000).every((v,i)=>Math.abs(v)<.002&&v===-wet.right[i+2000])).toBe(true)
  expect(target.automation).toEqual([{frame:0,gain:.4}])
})

it('limits the filtered preview to three seconds from the first clip and tames summed peaks',async()=>{
  const {doc,key,target,media}=fixture()
  key.layers=true
  Object.assign(key.clips[0],{start:2*RATE,offset:0,length:5*RATE})
  key.clips.push({...key.clips[0],id:'layer'})
  media.set('src',[new Float32Array(5*RATE).fill(.8)])
  const input=duckInput(doc,media,key,target,settings,undefined,true)
  expect(input.span).toEqual({from:2*RATE,to:5*RATE})
  const {left}=await previewKey(wasm,input)
  expect(left).toHaveLength(3*RATE)
  expect(left[0]).toEqual(0)
  expect(left.at(-1)).toEqual(0)
  expect(left.every(v=>Math.abs(v)<=.25)).toBe(true)
  expect(left[500]).toBeCloseTo(.25,6)
  await expect(previewKey(wasm,duckInput(doc,media,key,target,settings))).rejects.toThrow(/shorter/)
})

it('refuses a preview with only silent fade endpoints',async()=>{
  const {doc,key,target,media}=fixture()
  await expect(previewKey(wasm,duckInput(doc,media,key,target,settings,
    {from:RATE/2,to:RATE/2+2},true))).rejects.toThrow(/longer/)
})

it('pre-FX taps skip track processing and ducking, but preserve clip, send and destination controls',async()=>{
  const {doc,key,target,media}=fixture()
  doc.buses=groups(doc)
  doc.buses[0].gain=.5
  target.mainOff=true
  target.inserts={drive:1,mix:1,bypass:false,width:1}
  target.duck={key:key.id,...settings}
  target.volume=0
  target.pan=-1
  target.automation=[{frame:0,gain:0}]
  target.clips[0].level={muted:false,gain:.75,span:2*RATE,skip:0,fadeIn:100,fadeOut:200}
  target.sendLines=[{bus:0,automation:[{frame:0,gain:.5}]}]
  const dry=routeBatch(doc,new Set([target.id]),0,'raw',.8)
  const channel=dry.tracks[1],send=channel.sends![0]
  send.phase=true
  send.pan=.25
  const snapshot=await unpack(await archiveAsync(dry,media))
  expect(snapshot.doc.tracks[1].sends![0]).toEqual(send)
  const [a,b]=mixdown(wasm,dry,media)
  const expected=-.5*.75*.8*.5*.5
  expect(a[0]).toBeCloseTo(0,6)
  expect(a[31000]).toBeCloseTo(expected*.75,6)
  expect(b[31000]).toBeCloseTo(expected,6)
  const channels=new ChannelPages(wasm,snapshot)
  const live=new LiveMix(levels(snapshot.doc))
  const render=new PageMixer(wasm,snapshot)
  for(let first=0;first<a.length;){
    const page=await render.page(first,a.length)
    const n=page.left.length
    const ch=await channels.page(first,first+n)
    const left=new Float32Array(n),right=new Float32Array(n)
    for(let i=0;i<n;i+=128)live.render(ch.channels!,n,i,left,right,i,Math.min(128,n-i),first+i)
    expect(left.every((v,i)=>Math.abs(v-a[first+i])<1e-6&&Math.abs(v-page.left[i])<1e-6)).toBe(true)
    expect(right.every((v,i)=>Math.abs(v-b[first+i])<1e-6&&Math.abs(v-page.right[i])<1e-6)).toBe(true)
    first+=n
  }
  channel.muted=true
  expect(mixdown(wasm,dry,media)[0].every(v=>v===0)).toBe(true)
  channel.muted=false
  send.pre=false
  expect(()=>validate(dry,media)).toThrow(/send/)
  send.pre=true
  delete send.preFx
  expect(mixdown(wasm,dry,media)[0][31000]).not.toBeCloseTo(a[31000],4)
})
