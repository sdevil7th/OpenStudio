// Original isolated instrument tests only. No audio device, MIDI port,
// networking or music file is used. Run with Node 26 and an output directory.
import {mkdirSync,readFileSync,writeFileSync} from 'node:fs'
import {join} from 'node:path'
import {studioVoices} from '../../frontend/src/data/studioVoices.ts'

const output=process.argv[2]
if (!output) throw Error('Supply a new output folder for the WAV tests.')
mkdirSync(output)
const rate=48000
const module=new WebAssembly.Module(readFileSync(new URL('../../frontend/web/instruments/voices.wasm',import.meta.url)))
const k=new WebAssembly.Instance(module).exports
k._initialize()
const results=[]
function render(profile,pitch,name,events,seconds=2,glide=profile.glide){
  const {model,colour,vibrato,release,gain}=profile
  const data=new Float32Array(k.memory.buffer,k.studioData(events.length),6*events.length)
  for(const [i,[ms,kind,key,value]] of events.entries())data.set([48*ms,kind,key,value,0,0],6*i)
  const n=seconds*rate
  const ptr=k.studioRender(model,colour,vibrato,glide,release,gain,n,events.length,profile.attack??0)
  if(!ptr)throw Error(name)
  const samples=new Float32Array(k.memory.buffer,ptr,n)
  const wav=Buffer.alloc(44+n*2)
  wav.write('RIFF')
  wav.writeUInt32LE(wav.length-8,4)
  wav.write('WAVEfmt ',8)
  wav.writeUInt32LE(16,16)
  wav.writeUInt16LE(1,20)
  wav.writeUInt16LE(1,22)
  wav.writeUInt32LE(rate,24)
  wav.writeUInt32LE(rate*2,28)
  wav.writeUInt16LE(2,32)
  wav.writeUInt16LE(16,34)
  wav.write('data',36)
  wav.writeUInt32LE(n*2,40)
  let sum=0,peak=0
  for(const [i,x] of samples.entries()){
    sum+=x*x
    peak=Math.max(peak,Math.abs(x))
    wav.writeInt16LE(Math.round(x*32767),44+2*i)
  }
  if(!(peak>0 && peak<=1 && Number.isFinite(sum))) throw Error('Invalid signal in '+name)
  const filename=String(model).padStart(2,'0')+' '+profile.name+' - '+name+'.wav'
  writeFileSync(join(output,filename),wav)
  results.push({filename,pitch,peak,rms:Math.sqrt(sum/n),model,label:name==='connected interval'
    ? 'connected '+pitch+' → '+(pitch+5)+' · '+glide+' ms glide'
    : name==='bend and return' ? 'bend up 2 semitones and return' : name})
}
for(const p of studioVoices){
  if(p.model>=16){
    render(p,48,'swell and tail',[[0,4,48,92],[10000,0,48,0]],17)
    continue
  }
  if (p.model===14){
    for(const [key,label] of [[36,'kick'],[38,'snare'],[42,'closed hat'],[46,'open hat'],[41,'floor tom'],[45,'tom'],
      [49,'crash'],[51,'ride'],[37,'stick'],[44,'pedal hat'],[50,'high tom'],[53,'ride bell']])
      render(p,key,label,[[0,4,key,102]],4)
    render(p,46,'hat choke',[[0,4,46,105],[380,4,44,92]])
    continue
  }
  const key=p.model===9?40:p.model===4?72:p.model===5?55:p.model>=7&&p.model<=11?52:60
  for(const [velocity,label] of [[52,'soft'],[108,'firm']])
    render(p,key,label,[[0,4,key,velocity],[1350,0,key,0]])
  if([1,4,5,7,8,9,10,15].includes(p.model)){
    const events=[[0,4,key,106]]
    for(let i=1;i<=50;i++) events.push([290+5*i,2,0,1-Math.cos(Math.PI*i/50)])
    for(let i=1;i<=35;i++) events.push([800+5*i,2,0,1+Math.cos(Math.PI*i/35)])
    render(p,key,'bend and return',[...events,[1350,0,key,0]])
    render(p,key,'connected interval',[[0,4,key,90],[470,4,key+5,109],[580,0,key,0],[1440,0,key+5,0]],2,p.glide||96)
  }
}
// Keep the listening page self-contained so it works from a local folder
// without a development server or permission to read neighboring files.
const bank=studioVoices.map(({model,name,tip})=>({
  name,tip,clips:results.filter(item=>item.model===model).map(({filename,label,pitch})=>({
    label,pitch,wav:readFileSync(join(output,filename)).toString('base64'),
  })),
}))
const template=readFileSync(new URL('./studio_listening.html',import.meta.url),'utf8')
const json=JSON.stringify(bank).replaceAll('<','\\u003c')
writeFileSync(join(output,'Listening-room.html'),template.replace('__STUDIO_FILES__',()=>json))
console.table(results.map(({filename,peak,rms})=>({filename,peak:peak.toFixed(3),rms:rms.toFixed(4)})))
