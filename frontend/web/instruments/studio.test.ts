import {readFileSync} from 'node:fs'
import {expect,it} from 'vitest'
import {studioVoices} from '../../src/data/studioVoices'
import {emptyPattern,stereoModel,validatePattern} from './pattern'
import {factoryStudio,starters,patternPlayback} from './starters'
import {VoiceBank} from './render'
import {readBank} from './patchLibrary'
import {factoryKit,lanes} from './kit'

const wasm = new WebAssembly.Module(readFileSync(new URL('./voices.wasm',import.meta.url)))
const bank = new VoiceBank(wasm)
interface Kernel extends WebAssembly.Exports {
  memory: WebAssembly.Memory
  _initialize():void
  studioLiveStart(...input:number[]):number
  studioBlock(frames:number,stereo?:number):number
  studioMidi(status:number,a:number,b:number,range:number):void
  studioRender(...input:number[]):number
  studioData(count:number):number
}
function instance() {
  const k=new WebAssembly.Instance(wasm).exports as Kernel
  k._initialize()
  return k
}
const note={step:0,pitch:60,length:4,velocity:110}

it.each(studioVoices)('matches $name held notes, releases, bend and expression between live and offline WASM',profile=>{
  const {name,model,colour,vibrato,glide,release,gain}=profile
  const voice=starters[name].voice
  const pitch=voice==='drums'?38:60
  const pcm=bank.renderPattern({...emptyPattern(),voice,starter:name,notes:[{...note,pitch,length:voice==='drums'?1:4}],
    ...(voice!=='drums'&&{controls:[{lane:'bend' as const,step:1,value:8191},{lane:'expression' as const,step:2,value:78}]})})
  const k=instance()
  expect(k.studioLiveStart(48000,model,colour,vibrato,glide,release,gain,'attack' in profile?profile.attack:0)).toBe(1)
  const memory=k.memory.buffer
  k.studioMidi(0x91,pitch,110,2)
  let maxDelta=0,peak=0
  for(let i=0;i<pcm.length;i+=120){
    if(i===6000 && voice!=='drums')k.studioMidi(0xe1,127,127,2)
    if(i===12000 && voice!=='drums')k.studioMidi(0xb1,11,78,2)
    if(i===24000)k.studioMidi(0x81,pitch,0,2)
    const audio=new Float32Array(memory,k.studioBlock(120),120)
    for(let j=0;j<audio.length;j++){
      maxDelta=Math.max(maxDelta,Math.abs(audio[j]*Math.min(1,(pcm.length-i-j-1)/96)-pcm[i+j]))
      peak=Math.max(peak,Math.abs(audio[j]))
    }
  }
  expect(peak).toBeGreaterThan(.001)
  expect(peak).toBeLessThanOrEqual(1)
  expect(maxDelta).toBeLessThan(1e-6)
  expect(k.memory.buffer).toBe(memory)
})
it.each(studioVoices.filter(p=>stereoModel(p.model)))('reproduces both $name print channels in live blocks and folds to mono',profile=>{
  const {name,model,colour,vibrato,glide,release,gain}=profile
  const voice=starters[name].voice
  const pitch=voice==='drums'?49:64
  const pattern={...emptyPattern(),voice,starter:name,notes:[{...note,pitch,length:voice==='drums'?1:4}]}
  const [left,right]=bank.renderChannels(pattern)
  const mono=bank.renderPattern(pattern)
  expect(left.length).toBe(mono.length)
  expect(right.length).toBe(mono.length)
  expect(right.buffer).not.toBe(left.buffer)
  const k=instance()
  expect(k.studioLiveStart(48000,model,colour,vibrato,glide,release,gain,'attack' in profile?profile.attack:0)).toBe(1)
  const memory=k.memory.buffer
  k.studioMidi(0x90,pitch,110,2)
  let side=0,delta=0,fold=0
  for(let i=0;i<mono.length;i+=120){
    if(i===24000) k.studioMidi(0x80,pitch,0,2)
    const count=Math.min(120,mono.length-i)
    const live=new Float32Array(memory,k.studioBlock(count,1),4096)
    for(let j=0;j<count;j++){
      const frame=i+j,ramp=Math.min(1,(mono.length-frame-1)/96)
      side=Math.max(side,Math.abs(right[frame]-left[frame]))
      delta=Math.max(delta,Math.abs(live[j]*ramp-left[frame]),Math.abs(live[j+2048]*ramp-right[frame]))
      fold=Math.max(fold,Math.abs(mono[frame]-(left[frame]+right[frame])/2))
    }
  }
  expect(side).toBeGreaterThan(.0001)
  expect(delta).toBeLessThan(1e-6)
  expect(fold).toBeLessThan(1e-6)
  expect(k.memory.buffer).toBe(memory)
})

it('isolates the fixed live buffer, guards malformed events and never grows on large or invalid MIDI',()=>{
  const k=instance()
  expect(k.studioData(1793)).toBe(0)
  expect(k.studioBlock(128)).toBe(0)
  expect(k.studioLiveStart(48000,0,.5,0,0,120,-6)).toBe(0)
  expect(k.studioLiveStart(48000,7,.5,0,0,120,-6)).toBe(1)
  const memory=k.memory.buffer
  expect(k.studioRender(7,.5,0,0,120,-6,128,0)).toBe(0)
  expect(k.studioBlock(2049)).toBe(0)
  k.studioMidi(0x90,128,100,2)
  const ptr=k.studioBlock(2048)
  expect(new Float32Array(memory,ptr,2048).every(v=>v===0)).toBe(true)
  expect(k.memory.buffer).toBe(memory)
  const worker=instance()
  const data=new Float32Array(worker.memory.buffer,worker.studioData(1),6)
  data.set([0,4,60,NaN,0,0])
  expect(worker.studioRender(7,.5,0,0,120,-6,128,1)).toBe(0)
  expect(worker.studioLiveStart(48000,7,.5,0,0,120,-6)).toBe(0)
})
it('retains the kit budget for dense patterns and rejects legacy patches in a Studio slot',()=>{
  const notes=Array.from({length:256},(_,i)=>({...note,step:i>>1,length:1,pitch:i%2?42:38}))
  const kit={...emptyPattern(),voice:'drums' as const,starter:'Acoustic kit',bars:8 as const,tempo:60,notes}
  expect(validatePattern(kit).notes).toHaveLength(256)
  expect(()=>validatePattern({...kit,tempo:20,notes:notes.map(n=>({...n,pitch:n.pitch===42?49:51}))})).toThrow(/Split/)
  expect(()=>validatePattern({...kit,studio:{...factoryStudio(kit.starter),glide:70}})).toThrow(/Colour/)
  expect(()=>readBank('Drums',{family:'Drums',entries:[{name:'Alias',patch:{starter:kit.starter,kit:factoryKit('Studio kit')}}],revision:0})).toThrow(/unreadable/)
})
it('plays distinct drum lanes, honours velocity, delayed attacks, gate and open-hat choke',()=>{
  const drum={...emptyPattern(),voice:'drums' as const,starter:'Acoustic kit'}
  const hits=lanes.map(pitch=>bank.audition('drums',pitch,110,drum.starter))
  expect(new Set(hits.map(pcm=>pcm.slice(32,64).join())).size).toBe(lanes.length)
  const energy=(pcm:Float32Array)=>pcm.reduce((sum,v)=>sum+v*v,0)
  for(const [i,pitch] of lanes.entries())expect(energy(hits[i])).toBeGreaterThan(energy(bank.audition('drums',pitch,40,drum.starter)))
  const hat={...note,pitch:46,length:1,delay:60}
  const solo=bank.renderPattern({...drum,notes:[hat]})
  expect(energy(solo.subarray(0,3000))).toBe(0)
  expect(energy(solo.subarray(32000))).toBeGreaterThan(0)
  const stopped=bank.renderPattern({...drum,notes:[hat,{...note,pitch:42,step:2,length:1}]})
  expect(energy(stopped.subarray(32000))).toBe(0)
  const gated=bank.renderPattern({...drum,notes:[{...hat,hit:{chance:100,gate:100}}]})
  expect(energy(gated.subarray(6400))).toBe(0)
})
it('applies per-note motion to only the held member and releases a trimmed note on its own clock',()=>{
  const voice={...emptyPattern(),voice:'pluck' as const,starter:'Steel acoustic'}
  const still={...note,pitch:67,releaseTrim:60}
  const bend={...note,mpe:[{at:4,bend:341,pressure:100,slide:100}]}
  const a=bank.renderPattern({...voice,notes:[still]})
  const b=bank.renderPattern({...voice,notes:[bend]})
  const both=bank.renderPattern({...voice,notes:[still,bend]})
  let delta=0
  for(let i=0;i<a.length;i++)delta=Math.max(delta,Math.abs(a[i]+b[i]-both[i]))
  expect(delta).toBeLessThan(1e-6)
  expect(a.slice(37800).every(v=>v===0)).toBe(true)
  expect(b.slice(37800).some(v=>v!==0)).toBe(true)
  expect(b.slice(7000,8000)).not.toEqual(bank.renderPattern({...voice,notes:[note]}).slice(7000,8000))
})

it.each(['Solo violin','String section','Concert flute','Tenor sax'])('%s connects dynamics on a slur without reattacking',starter=>{
  const pcm=(velocity:number)=>bank.renderPattern({...emptyPattern(),starter,studio:{...factoryStudio(starter),glide:60},
    voice:starters[starter].voice,notes:[{...note,length:12},{...note,step:4,length:8,pitch:64,velocity}]})
  const soft=pcm(38),hard=pcm(118)
  expect(soft[24000]).toBeCloseTo(hard[24000],3)
  const power=(audio:Float32Array)=>audio.subarray(36000,54000).reduce((s,x)=>s+x*x,0)
  expect(power(hard)).toBeGreaterThan(3*power(soft))
})

it('prints separate MPE fingers on a monophonic preset without collapsing them to a slide',()=>{
  const starter='Solo violin', voice=starters[starter].voice
  const gesture={at:0,pressure:55,slide:64,bend:0}
  const notes=[{...note,mpe:[gesture]},{...note,pitch:67,step:1,mpe:[{...gesture,bend:-2048}]}]
  const pattern={...emptyPattern(),starter,voice,notes}
  const plain={...pattern,notes:notes.map(({mpe,...rest})=>rest)}
  const render=(p:typeof pattern|typeof plain,glide:number)=>
    bank.renderPattern({...p,studio:{...factoryStudio(starter),glide}}).slice(6000,9000)
  expect(render(pattern,120)).toEqual(render(pattern,0))
  expect(render(plain,120)).not.toEqual(render(plain,0))
})

it('previews into the late crash and through each selected release',()=>{
  const crash=bank.audition('drums',49,108,'Acoustic kit')
  expect(crash.length).toBe(48000*3.8)
  expect(crash.subarray(96000).some(x=>Math.abs(x)>.000001)).toBe(true)
  expect(Math.abs(crash.at(-1)!)).toBe(0)
  const voice='Concert grand'
  const controls={...factoryStudio(voice),release:1800}
  const piano=bank.audition('keys',59,110,voice,undefined,undefined,undefined,controls)
  expect(piano.length).toBe(48000*2.25)
  expect(piano.subarray(48000).some(x=>Math.abs(x)>.0001)).toBe(true)
  expect(Math.abs(piano.at(-1)!)).toBe(0)
})

it('ordinary key pressure shapes a slurred violin without switching the whole phrase to polyphony',()=>{
  const starter='Solo violin'
  const profile=starters[starter]
  const touch={at:2,pressure:99,bend:0,slide:64,keyPressure:true as const}
  const first={...note,mpe:[touch]},second={...note,step:2,pitch:65}
  const take={...emptyPattern(),voice:profile.voice,starter,notes:[first,second]}
  const pcm=bank.renderPattern(take)
  const dry=bank.renderPattern({...take,notes:[note,second]})
  const independent=bank.renderPattern({...take,notes:[{...first,mpe:[{at:2,pressure:99,bend:0,slide:64}]},second]})
  expect(pcm.slice(0,3000)).toEqual(dry.slice(0,3000))
  expect(pcm.subarray(3200,11000).some((v,i)=>Math.abs(v-dry[3200+i])>.0001)).toBe(true)
  expect(pcm.subarray(15000,23000).some((v,i)=>Math.abs(v-independent[15000+i])>.0001)).toBe(true)
})

it('uses independent playback in the grid, Keys and print without rewriting the saved transition',()=>{
  const starter='Fingerstyle bass'
  const pattern={...emptyPattern(),starter,voice:starters[starter].voice,
    notes:[{...note,mpe:[{at:0,bend:0,pressure:0,slide:64}]}]}
  expect(patternPlayback(pattern).studio?.glide).toBe(0)
  const given={...pattern,studio:{...factoryStudio(starter),glide:12}}
  expect(patternPlayback(given).studio?.glide).toBe(0)
  expect(given.studio.glide).toBe(12)
  const pressure={...given,notes:[{...note,mpe:[{...given.notes[0].mpe[0],keyPressure:true as const}]}]}
  expect(patternPlayback(pressure)).toBe(pressure)
  expect(patternPlayback({...given,notes:[]}).studio?.glide).toBe(12)
})
