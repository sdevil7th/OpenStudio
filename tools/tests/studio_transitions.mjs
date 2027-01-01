// Compile studio_transitions.cpp with C++17, -O3 and -ffp-contract=off.
// Run with Node 26 and supply the executable path. No files are played or saved.
import {execFileSync} from 'node:child_process'
import {readFileSync} from 'node:fs'
import {resolve} from 'node:path'
import assert from 'node:assert/strict'
import {studioVoices} from '../../frontend/src/data/studioVoices.ts'

if(process.argv.length!==3) throw Error('Supply the compiled transition probe.')
const probe=resolve(process.argv[2])
const bytes=readFileSync(new URL('../../frontend/web/instruments/voices.wasm',import.meta.url))
const bank=new WebAssembly.Instance(new WebAssembly.Module(bytes)).exports
bank._initialize()

// A bend and two held fingers with separate note ownership. The transition
// at 800 ms re-excites nearly silent palm-muted partials. Both channels
// receive All Sound Off before we check the final 100 ms for silence.
function packets(model,family,rate) {
  const key=model===9?40:model===4?72:model===5?55:model===14?46:family==='Clean Guitar'?52:64
  const to=model===14?42:key+2
  const events=[
    [0,176,74,60],[0,144,key,64],[129,176,66,127],[311,208,45,0],
    [401,176,64,63],[450,160,key,84],[490,176,1,80],[520,177,11,87],
    [545,145,key,78],[630,176,4,113],[800,144,to,122],[830,176,64,127],
    [911,129,key,0],[1080,128,to,0],[1190,176,66,0],[1390,128,key,0],
    [1500,176,74,104],[2300,176,64,0],[3300,176,123,0],[3800,176,120,0],
    [3880,177,120,0],[4000,177,120,0],
  ]
  for(let i=0;i<=70;i++){
    const wheel=8192+Math.round(6400*Math.sin(i*Math.PI/35))
    events.push([210+7*i,224,wheel%128,wheel>>7])
  }
  return events.sort((a,b)=>a[0]-b[0]).map(([ms,...data])=>[Math.round(ms*rate/1000),...data])
}

function portable(settings,events,size) {
  assert.equal(bank.studioLiveStart(...settings),1)
  const data=new Float32Array(8*settings[0])
  let frame=0
  for(const [time,status,a,b] of events){
    while(frame<time){
      const n=Math.min(size,time-frame),ptr=bank.studioBlock(n,1)
      assert.ok(ptr)
      const samples=new Float32Array(bank.memory.buffer,ptr,4096)
      for(let i=0;i<n;i++){
        data[2*(frame+i)]=samples[i]
        data[2*(frame+i)+1]=samples[2048+i]
      }
      frame+=n
    }
    bank.studioMidi(status,a,b,2)
  }
  return data
}

for(const rate of [44100,48000,96000]) {
  let peakError=0,relativeError=0,cases=0
  for(const p of studioVoices) for(const glide of [0,12,80]) {
    const label=[p.name,rate,glide].join(' / ')
    const events=packets(p.model,p.family,rate)
    const settings=[rate,p.model,p.colour,p.vibrato,glide,p.release,p.gain,p.attack??0]
    const input=[settings,...events].map(e=>e.join(' ')).join('\n')+'\n'
    const raw=execFileSync(probe,[],{input,maxBuffer:8000000})
    const native=new Float32Array(raw.buffer,raw.byteOffset,raw.length/4)
    const web=portable(settings,events,128)
    const odd=portable(settings,events,509)
    assert.equal(native.length,web.length,label)
    assert.ok(web.every((v,i)=>v===odd[i]),'Block dependence '+label)
    let energy=0,nativeEnergy=0,difference=0,peak=0
    for(let i=0;i<web.length;i++){
      const delta=web[i]-native[i]
      peak=Math.max(peak,Math.abs(delta))
      difference+=delta*delta
      nativeEnergy+=native[i]*native[i]
      energy+=web[i]*web[i]
    }
    assert.ok(energy>0 && nativeEnergy>0 && Number.isFinite(peak),label)
    assert.ok(web.every(v=>Math.abs(v)<=1),label)
    const silence=2*Math.round(3.9*rate)
    for(const output of [web,native]) assert.ok(output.subarray(silence).every(v=>v===0),label)
    // Regression bound for the observed Apple expf phase discrepancy.
    // This is a numerical guard, never a threshold of audibility.
    if(process.platform==='darwin' && p.model===11 && rate===96000)
      assert.ok(peak<1e-4,label+' peak delta '+peak)
    peakError=Math.max(peakError,peak)
    relativeError=Math.max(relativeError,Math.sqrt(difference/energy))
    cases++
  }
  console.log({rate,cases,peakError,relativeError,levelComparison:'diagnostic_only'})
}
