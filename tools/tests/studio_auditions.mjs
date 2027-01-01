// Isolated instrument diagnostics. No audio device, MIDI port or network.
// Node 26: studio_auditions.mjs new-folder [path-to-219c4894-voices.wasm] [path-to-prior-stereo-bank.wasm]
import {mkdirSync,readFileSync,writeFileSync} from 'node:fs'
import {join} from 'node:path'
import {registerHooks} from 'node:module'
import {studioKitBanks,studioKitNames} from '../../frontend/src/data/studioKit.ts'
import {auditionVelocities,studioVoices} from '../../frontend/src/data/studioVoices.ts'

const output=process.argv[2]
if (!output) throw Error('Supply a new output folder for the WAV tests.')
mkdirSync(output)
const rate=48000
function load(file) {
  const module=new WebAssembly.Module(readFileSync(file))
  if(WebAssembly.Module.imports(module).length) throw Error('Expected an isolated OpenStudio instrument bank.')
  const bank=new WebAssembly.Instance(module).exports
  bank._initialize()
  return bank
}
const current=load(new URL('../../frontend/web/instruments/voices.wasm',import.meta.url))
// Optional local comparison against the mono bank at 219c4894. Render the
// same events. New CCs absent in that version get a separate dry control.
const baseline=process.argv[3] && load(process.argv[3])
// The previous listening room used the stereo kernel. Keep it distinct
// from the historical mono control, particularly for chords and pedals.
const previous=process.argv[4] && load(process.argv[4])
if(baseline && baseline.studioRender.length!==9) throw Error('The historical control requires the mono kernel at 219c4894.')
if(previous && previous.studioRender.length!==10) throw Error('The paired room requires a stereo kernel, such as 7b835092.')
const results=[]
function capture(k,profile,events,seconds,glide){
  const {model,colour,vibrato,release,gain}=profile
  const address=k.studioData(events.length)
  if(!address)throw Error('No space for '+profile.name+' events')
  const data=new Float32Array(k.memory.buffer,address,6*events.length)
  for(const [i,[ms,kind,key,value]] of events.entries()) data.set([48*ms,kind,key,value,0,0],6*i)
  const n=seconds*rate
  const stereo=k!==baseline && [2,12,13,14,16,17,18].includes(model)
  const channels=stereo?2:1
  const ptr=k.studioRender(model,colour,vibrato,glide,release,gain,n,events.length,profile.attack??0,Number(stereo))
  if(!ptr) throw Error('Invalid events for '+profile.name)
  const samples=new Float32Array(k.memory.buffer,ptr,n*channels)
  return encode(profile.name,samples,channels)
}
function encode(name,samples,channels){
  const n=samples.length/channels, frameBytes=2*channels
  const wav=Buffer.alloc(44+n*frameBytes)
  wav.write('RIFF')
  wav.writeUInt32LE(wav.length-8,4)
  wav.write('WAVEfmt ',8)
  wav.writeUInt32LE(16,16)
  wav.writeUInt16LE(1,20)
  wav.writeUInt16LE(channels,22)
  wav.writeUInt32LE(rate,24)
  wav.writeUInt32LE(rate*frameBytes,28)
  wav.writeUInt16LE(frameBytes,32)
  wav.writeUInt16LE(16,34)
  wav.write('data',36)
  wav.writeUInt32LE(n*frameBytes,40)
  let sum=0,peak=0
  for(let channel=0;channel<channels;channel++) for(let i=0;i<n;i++){
    const x=samples[channel*n+i]
    if(!Number.isFinite(x)||Math.abs(x)>1)throw Error('Invalid signal in '+name+' at frame '+i)
    sum+=x*x
    peak=Math.max(peak,Math.abs(x))
    wav.writeInt16LE(Math.round(x*32767),44+i*frameBytes+2*channel)
  }
  if(!(peak>0 && peak<=1 && Number.isFinite(sum))) throw Error('Invalid signal in '+name)
  return {wav,peak,rms:Math.sqrt(sum/samples.length),channels}
}
function render(profile,pitch,name,events,seconds=2,glide=profile.glide){
  const {model}=profile
  const {wav,peak,rms,channels}=capture(current,profile,events,seconds,glide)
  const dry=events.filter(e=>e[1]!==3&&e[1]!==6)
  const control=dry.length!==events.length
  const before=control?current:baseline
  const alternate=before && capture(before,profile,dry,seconds,glide).wav
  const other=alternate && !alternate.equals(wav)?alternate.toString('base64'):undefined
  const filename=String(model).padStart(2,'0')+' '+profile.name+' - '+name+'.wav'
  writeFileSync(join(output,filename),wav,{flag:'wx'})
  results.push({filename,pitch,peak,rms,channels,model,other,control,label:name==='connected interval'
    ? 'connected '+pitch+' → '+(pitch+5)+' · '+glide+' ms glide'
    : name==='bend and return' ? 'bend up 2 semitones and return' : name})
}
for(const p of studioVoices){
  if(p.model>=16){
    render(p,48,'early release',[[0,4,48,92],[350,0,48,0]],7)
    const sweep=[[0,4,48,92]]
    for(let i=0;i<=72;i++){
      const at=900+85*i
      sweep.push([at,3,74,Math.round(63.5*(1-Math.cos(Math.PI*i/36)))],
        [at,3,1,Math.round(63.5*(1-Math.cos(Math.PI*i/18)))])
    }
    render(p,48,'colour and motion',[...sweep,[7400,0,48,0]],Math.ceil(7.4+p.release/1000))
    render(p,48,'swell and tail',[[0,4,48,92],[10000,0,48,0]],17)
    continue
  }
  if(p.model===14){
    for(const [key,label] of [[36,'kick'],[38,'snare'],[42,'closed hat'],[46,'open hat'],[41,'low tom'],[45,'tom'],
      [49,'crash'],[51,'ride'],[37,'stick'],[44,'pedal hat'],[50,'high tom'],[53,'ride bell']])
      render(p,key,label,[[0,4,key,102]],4)
    for(const {pitches} of studioKitBanks.slice(1))for(const key of pitches)
      render(p,key,studioKitNames[key].toLowerCase(),[[0,4,key,102]],key===81||key===57||key===59?4:2)
    for(const [key,label] of [[81,'triangle'],[63,'conga'],[79,'cuica']])
      render(p,key,label+' mute',[[0,4,key,102],[280,4,key-1,82]])
    render(p,38,'flam',[[0,4,38,42],[26,4,38,118]])
    render(p,38,'drag',[[0,4,38,37],[24,4,38,53],[48,4,38,117]])
    render(p,46,'partly closed pedal',[[0,3,4,64],[0,4,46,105]])
    render(p,46,'pedal closing',[[0,4,46,105],[200,3,4,38],[290,3,4,80],[350,3,4,120]])
    render(p,46,'hat choke',[[0,4,46,105],[380,4,44,92]])
    render(p,49,'cymbal roll',[66,79,91,102,115].map((v,i)=>[i*140,4,49,v]),5)
    render(p,38,'ghost to accent',[21,40,76,111].map((v,i)=>[i*360,4,38,v]),3)
    continue
  }
  const key=p.model===9?40:p.model===4?72:p.model===5?55:p.model>=7&&p.model<=11?52:60
  for(const [velocity,label] of [[auditionVelocities.Soft,'soft'],[auditionVelocities.Firm,'firm']])
    render(p,key,label,[[0,4,key,velocity],[1350,0,key,0]])
  if(p.model>=7 && p.model<=11) {
    for(const [colour,label] of [[.08,'near neck'],[.92,'near bridge']])
      render({...p,colour},key,label,[[0,4,key,94],[1350,0,key,0]])
  }
  if([1,2,4,5,13,15].includes(p.model)){
    const events=[[0,4,key,74]]
    for(let i=1;i<=50;i++)events.push([300+16*i,6,0,Math.round(110*i/50)])
    events.push([1240,3,1,58],[2150,0,key,0])
    render(p,key,'pressure and vibrato',events,3)
  }
  if(p.model===4)
    render(p,84,'upper air',[[0,4,84,94],[1350,0,84,0]])
  if(p.model===12){
    render(p,60,'short lift',[[0,4,60,108],[180,0,60,0]])
    for(const [value,label] of [[40,'part pedal'],[127,'full pedal']])
      render(p,48,label,[[0,4,48,101],[200,3,64,value],[450,0,48,0],[1980,3,64,0]],3)
    render(p,60,'pedal catch',[[0,4,60,104],[430,0,60,0],[475,3,64,127],[1770,3,64,0]],3)
    render(p,60,'open octave response',[[0,4,60,2],[500,4,72,115],[640,0,72,0],[2200,0,60,0]],3)
  }
  if([1,4,5,7,8,9,10,11,15].includes(p.model)){
    const events=[[0,4,key,106]]
    for(let i=1;i<=50;i++) events.push([290+5*i,2,0,1-Math.cos(Math.PI*i/50)])
    for(let i=1;i<=35;i++) events.push([800+5*i,2,0,1+Math.cos(Math.PI*i/35)])
    render(p,key,'bend and return',[...events,[1350,0,key,0]])
    render(p,key,'connected interval',[[0,4,key,90],[470,4,key+5,109],[580,0,key,0],[1440,0,key+5,0]],2,p.glide||96)
    if(p.model>=7 && p.model<=11)
      render(p,key,'hammer-on and pull-off',[[0,4,key,98],[360,4,key+2,83],[840,0,key+2,0],[1390,0,key,0]],2,14)
  }
}
// Use the actual portable renderer for the twelve older presets. Supply
// Vite's asset URL and TypeScript extensions only during this local import.
const hooks=registerHooks({resolve(specifier,context,next){
  if(specifier==='./voices.wasm?url')
    return {url:"data:text/javascript,export%20default%20'voices.wasm'",shortCircuit:true}
  if(specifier.startsWith('.')&&!/\.\w+$/.test(specifier))return next(specifier+'.ts',context)
  return next(specifier,context)
}})
const {VoiceBank}=await import('../../frontend/web/instruments/render.ts')
const {starters}=await import('../../frontend/web/instruments/starters.ts')
const {lanes}=await import('../../frontend/web/instruments/kit.ts')
hooks.deregister()
const classic=new VoiceBank(new WebAssembly.Module(readFileSync(new URL('../../frontend/web/instruments/voices.wasm',import.meta.url))))
const list=studioVoices.map(({name,model,tip})=>({name,model,tip}))
for(const [name,{voice,family,studio}] of Object.entries(starters)){
  if(studio)continue
  const drums=voice==='drums', model=list.length+1
  const pitch=voice==='bass'?40:family==='Clean Guitar'?52:60
  list.push({name,model,tip:drums?'Compare individual hits with their pedal, edge and stick articulations.'
    :'Compare the same key at two strengths. The key is released after one second.'})
  const hits=drums?lanes.map(n=>[n,102,studioKitNames[n].toLowerCase()]):
    [[pitch,auditionVelocities.Soft,'soft'],[pitch,auditionVelocities.Firm,'firm']]
  for(const [key,velocity,label] of hits){
    const pad=name==='Soft pad'
    const pcm=classic.renderPattern({voice,starter:name,version:1,bars:pad?2:1,tempo:120,
      notes:[{pitch:key,velocity,step:0,length:drums?1:8}]})
    const {wav,peak,rms,channels}=encode(name,pad?pcm.subarray(0,Math.round(2.1*rate)):pcm,1)
    const filename=model+' '+name+' - '+label+'.wav'
    writeFileSync(join(output,filename),wav,{flag:'wx'})
    results.push({model,filename,label,pitch:key,peak,rms,channels})
  }
}
const bank=list.map(({model,name,tip})=>({
  name,tip,clips:results.filter(item=>item.model===model).map(({filename,label,pitch,control,other})=>({
    label,pitch,control,other,wav:readFileSync(join(output,filename)).toString('base64'),
  })),
}))
const template=readFileSync(new URL('./studio_listening.html',import.meta.url),'utf8')
function room(file,voices){
  const json=JSON.stringify(voices).replaceAll('<','\\u003c')
  writeFileSync(file,template.replace('__STUDIO_FILES__',()=>json),{flag:'wx'})
}
room(join(output,'Listening-room.html'),bank)

// Keep these separate from the historical comparison bank. Every reference
// slot starts empty. Only the listener can supply a matching local recording.
function referenceChecks(profile,compareWith){
  const violin=profile.model===1, section=profile.model===2
  const clips=[]
  function add(label,pitch,events,glide=profile.glide){
    const {wav}=capture(current,profile,events,3,glide)
    const other=compareWith && capture(compareWith,profile,events,3,glide).wav
    if(other?.equals(wav))throw Error('Identical comparison for '+profile.name+' '+label)
    clips.push({label,pitch,wav:wav.toString('base64'),other:other?.toString('base64')})
  }
  for(const [pitch,note] of [[55,'G3'],[62,'D4'],[69,'A4'],[76,'E5']]){
    for(const [touch,velocity] of [['soft',auditionVelocities.Soft],['firm',auditionVelocities.Firm]])
      add(note+' · '+touch,pitch,[[0,4,pitch,velocity],[1950,0,pitch,0]])
  }
  if(violin){
    // Keep pitches, entry times and velocities fixed. Change only the
    // overlap or travel time. Short glide approximates a finger change.
    for(const [gesture,release,travel] of [
      ['new stroke',950,8],['short glide · 8 ms',1080,8],['slide · 140 ms',1080,140],
    ]) add('A4 → B4 · '+gesture,69,[[0,4,69,80],[release,0,69,0],[1000,4,71,80],[2180,0,71,0]]
      .sort((a,b)=>a[0]-b[0]),travel)
  }else if(section){
    add('C3 · low bow',48,[[0,4,48,85],[1930,0,48,0]])
    const swell=[[0,3,11,32],[0,4,62,90]]
    for(let i=1;i<=80;i++) swell.push([i*25,3,11,32+Math.round(93*Math.sin(Math.PI*i/80))])
    add('D4 · expression swell',62,[...swell,[2080,0,62,0]])
  }else{
    for(const [pedal,depth] of [['dry',0],['part pedal',40],['full pedal',127]])
      add('D4 · short lift · '+pedal,62,[[0,4,62,80],[120,3,64,depth],[285,0,62,0],[1950,3,64,0]])
  }
  if(compareWith && !violin){
    const keys=[48,55,64,72]
    add('C major · held chord',keys.join(' / '),[
      ...keys.map((key,i)=>[8*i,4,key,87-3*i]),
      ...keys.map(key=>[1860,0,key,0]),
    ])
  }
  return {name:profile.name,clips,tip:section
    ?'Listen for the players entering, then try the swell and held chord. Use Mono with Play to check how the parts blend.'
    :violin
    ?'Start with a held note. Compare a new bow with two glide lengths. Short glide is an approximation of a finger change.'
    :'Compare the hammer attack at two strengths. Compare how long each note rings after key release at 285 ms. The full pedal lifts at 1.95 s.'}
}
room(join(output,'Violin-and-piano.html'),studioVoices.filter(p=>p.model===1||p.model===12).map(p=>referenceChecks(p)))
if(previous){
  const review=studioVoices.filter(p=>[1,2,12].includes(p.model)).map(p=>referenceChecks(p,previous))
  room(join(output,'Strings-and-piano.html'),review.map(voice=>({...voice,paired:true})))
}
const pages=join(output,'Individual instruments')
mkdirSync(pages)
for(const [i,voice] of bank.entries()){
  room(join(pages,String(i+1).padStart(2,'0')+' '+voice.name+'.html'),[voice])
}
console.table(results.map(({filename,channels,peak,rms})=>({filename,channels,peak:peak.toFixed(3),rms:rms.toFixed(4)})))
