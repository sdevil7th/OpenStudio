import { expect,it } from 'vitest'
import { parseValidatedProject } from '../src/utils/projectValidation'
import { addTake, blank, RATE, type Media } from './session'
import { inspectTemplate, nativeReturn } from './archive'

const state='"unknown":[9223372036854775807,{"clips":[],"text":"} ]"}]'
const json=JSON.stringify({version:'1.2.0',mediaPathMode:'project-relative-v1',tempo:130,
  timeSignature:{numerator:4,denominator:4},masterFXPaths:['/hidden/Master.vst3'],tracks:[
    {id:'audio',name:'FX',type:'audio',trackFXPaths:['/hidden/Comp.vst3','Amp.clap'],trackFXBypassed:[false,true],
      trackFXStates:['opaque'],clips:[],midiClips:[]},
    {id:'synth',name:'Synth',type:'instrument',instrumentPlugin:'/hidden/Synth.vst3',instrumentState:'state',clips:[],midiClips:[]},
    {id:'used',type:'audio',clips:[{id:'old',startTime:0,duration:.5}]},
    {id:'wire',type:'instrument',midiOutputDevice:'external',midiClips:[]},
  ]}).replace('"trackFXStates"',state+',"trackFXStates"')
const file=(s=json)=>new File([s],'Private.osproj')
function session(){
  const doc=addTake(addTake(blank(),'one','Take',43,100),'two','Part',0,RATE)
  const clip=doc.tracks[1].clips[0]
  clip.offset=6000
  clip.pattern={version:1,voice:'keys',tempo:120,bars:1,notes:[{pitch:60,velocity:80,step:0,length:4}],
    controls:[{step:0,lane:'expression',value:72},{step:2,lane:'bend',value:-25}]}
  const media:Media=new Map([['one',[new Float32Array(100)]],['two',[new Float32Array(2*RATE)]]])
  const routes=doc.tracks.map((t,i)=>({source:t.id,destination:i?'synth':'audio'}))
  return {doc,media,routes}
}

it('returns mapped clips to the desktop validator and keeps the opaque native state byte for byte',async()=>{
  const {doc,media,routes}=session()
  const original=file()
  const info=await inspectTemplate(doc,original)
  expect(info.master).toBe('1 · Master.vst3 (no saved state)')
  expect(JSON.stringify(info)).not.toContain('hidden')
  expect(info.targets[0].chain).toBe('Comp.vst3 → Amp.clap (bypassed)')
  const result=await nativeReturn(doc,media,{original,hash:info.hash,routes})
  const bytes=Buffer.from(await result.arrayBuffer())
  expect(bytes.readUInt16LE(bytes.length-12)).toBe(2)
  const start=30+bytes.readUInt16LE(26)
  const text=bytes.subarray(start,start+bytes.readUInt32LE(18)).toString()
  expect(text).toContain(state)
  const {tracks}=parseValidatedProject(text)
  expect(tracks[0]).toMatchObject({trackFXStates:['opaque'],clips:[{startTime:43/RATE,duration:100/RATE}]})
  expect(tracks[1]).toMatchObject({instrumentState:'state',midiClips:[{events:[
    {type:'cc',controller:11,value:72,timestamp:0},{type:'pitchBend',value:8192,timestamp:0},
    {type:'noteOn',timestamp:0,note:60,velocity:80},{type:'pitchBend',timestamp:.125,value:8167},
    {type:'noteOff',timestamp:.375,note:60},{type:'cc',value:127},{type:'pitchBend',value:8192},
  ]}]})
  expect(await original.text()).toBe(json)
})

it('blocks ambiguous, stale, occupied, externally routed and mismatched mappings',async()=>{
  const {doc,media,routes}=session()
  const original=file(), {hash}=await inspectTemplate(doc,original)
  await expect(inspectTemplate(doc,file(json.replace('"clips":[],"midiClips"', '"clips":[],"cl\\u0069ps":[],"midiClips"')))).rejects.toThrow(/Duplicate/)
  await expect(nativeReturn(doc,media,{original:file(json+' '),hash,routes})).rejects.toThrow(/changed/)
  for (const destination of ['wire','used','synth','missing'])
    await expect(nativeReturn(doc,media,{original,hash,routes:[{...routes[0],destination}]})).rejects.toThrow(/compatible/)
  await expect(nativeReturn(doc,media,{original,hash,routes:routes.map(r=>({...r,destination:'audio'}))})).rejects.toThrow(/different/)
  doc.tracks[0].clips[0].id='old'
  await expect(nativeReturn(doc,media,{original,hash,routes})).rejects.toThrow(/Duplicate/)
})

it('optionally pairs editable notes with independent muted audio without changing the source',async()=>{
  const {doc,media,routes}=session()
  const original=file(), {hash}=await inspectTemplate(doc,original)
  const selected={...routes[1],backup:'audio'}
  const zip=await nativeReturn(doc,media,{original,hash,routes:[selected]})
  const bytes=Buffer.from(await zip.arrayBuffer())
  const start=30+bytes.readUInt16LE(26)
  const text=bytes.subarray(start,start+bytes.readUInt32LE(18)).toString()
  expect(text).toContain(state)
  const {tracks}=parseValidatedProject(text)
  expect(tracks[0]).toMatchObject({clips:[{muted:true,duration:1,offset:.125,filePath:expect.stringMatching(/take-two\.wav$/)}]})
  expect(tracks[1]).toMatchObject({instrumentState:'state',midiClips:[{id:doc.tracks[1].clips[0].id,muted:false}]})
  expect(doc.tracks[1].clips[0].level).toBeUndefined()
  expect(await original.text()).toBe(json)
  await expect(nativeReturn(doc,media,{original,hash,routes:[routes[0],selected]})).rejects.toThrow('different')
  for(const bad of [{...selected,backup:'synth'},{...routes[0],backup:'audio'}])
    await expect(nativeReturn(doc,media,{original,hash,routes:[bad]})).rejects.toThrow('empty audio')
})

it('shows unavailable states for safe desktop return',async()=>{
  const {doc}=session()
  const info=await inspectTemplate(doc,file(json.replace('"name":"FX"','"name":"FX","frozen":true')))
  expect(info.targets.map(t=>t.reason)).toEqual(['Unlock or unfreeze on desktop',undefined,'Track has clips or takes','External MIDI output assigned'])
  expect(info.targets.map(t=>t.kind)).toEqual([undefined,'midiClips',undefined,undefined])
})

it('flags saved recovery slots and reserves clean backup tracks without changing existing mappings',async()=>{
  const {suggestBackups}=await import('./nativeTemplate')
  const {doc}=session()
  const data=JSON.parse(json)
  data.tracks[0].unavailableFX=[{chain:'track',key:'private-slot',originalIndex:255,pluginPath:'/private/unknown.clap',state:'hidden blob'}]
  data.tracks.push({id:'muted',muted:true,type:'audio',clips:[]},
    {id:'spare',type:'audio',clips:[]},{id:'free',type:'audio',clips:[]},
    {id:'no-state',type:'instrument',instrumentPlugin:'Vendor.vst3',midiClips:[]},
    {id:'no-synth',type:'midi',midiClips:[]})
  const {targets}=await inspectTemplate(doc,file(JSON.stringify(data)))
  expect(targets[0].warning).toContain('unavailable effects')
  expect(targets[0].warning).toContain('Insert 256 · unknown.clap')
  expect(targets[0].plain).toBe(false)
  expect(JSON.stringify(targets)).not.toMatch(/private|hidden blob/)
  expect(targets.find(t=>t.id==='no-state')?.warning).toMatch(/No instrument state/)
  expect(targets.find(t=>t.id==='no-synth')?.warning).toMatch(/No instrument is configured/)
  const routes=[{source:'a',destination:'synth',backup:'spare'},{source:'b',destination:'no-state'},
    {source:'c',destination:'no-synth'}]
  const {next,missing,added}=suggestBackups(routes,targets)
  expect([missing,added]).toEqual([2,1])
  expect(next.map(r=>r.backup)).toEqual(['spare','free',undefined])
  expect(routes.map(r=>r.backup)).toEqual(['spare',undefined,undefined])
})

it('matches only unambiguous safe names and respects existing destinations and backups',async()=>{
  const {matchTracks}=await import('./nativeTemplate')
  const doc=addTake(blank(),'take','Any',0,RATE)
  const {targets}=await inspectTemplate(doc,file(json))
  const part={...doc.tracks[0],name:'FX'}
  expect(matchTracks([part],[],targets)).toEqual([{source:part.id,destination:'audio'}])
  expect(matchTracks([part,{...part,id:'duplicate'}],[],targets)).toEqual([])
  expect(matchTracks([part],[],[...targets,{...targets[0],id:'other',warning:'muted'}])).toEqual([])
  expect(matchTracks([part],[],[{...targets[0],warning:'muted'}])).toEqual([])
  expect(matchTracks([part],[{source:'voice',destination:'synth',backup:'audio'}],targets)).toEqual([])
  expect(matchTracks([{...part,name:'Synth'}],[],targets)).toEqual([])
})

it('reviews indexed recovery slots and modern master/monitor snapshots without leaking paths, keys or private state',async()=>{
  const {doc,media,routes}=session()
  const data=JSON.parse(json)
  const pending={automationKey:'private-key',pluginPath:'/private/Recovered.clap',state:'private-bytes',
    pluginFormat:'CLAP',type:'clap',name:'label',forceFloat:false,bypassed:true}
  const active={...pending,automationKey:'another-key',pluginPath:'/private/Main.vst3',bypassed:false,state:''}
  data.unavailableFXStages={master:[pending]}
  data.masterFXStageState=[{...pending,pluginPath:'/private/Superseded.clap'},active]
  data.monitorFXStageState=[{...active,pluginPath:'/private/Listen.vst3'}]
  data.tracks[0].unavailableFX=[{chain:'input',key:'lost',originalIndex:1,pluginPath:'/private/Missing.clap',state:'private-bytes'}]
  data.tracks[0].trackFXStates=[]
  data.tracks[1].midiEffects=[{type:'transpose'}]
  const text=JSON.stringify(data)
  const original=file(text)
  const info=await inspectTemplate(doc,original)
  expect(info.master).toBe('1 · Recovered.clap (unavailable, bypassed) → 2 · Main.vst3 (no saved state)')
  expect(info.monitor).toBe('1 · Listen.vst3 (no saved state)')
  expect(info.targets[0].warning).toMatch(/Input 2 · Missing.clap/)
  expect(info.targets[0].warning).toMatch(/No saved state for insert slot 1\./)
  expect(info.targets[1].warning).toMatch(/MIDI effects · 1/)
  expect(JSON.stringify(info)).not.toMatch(/private|another-key|Superseded/)
  const bytes=Buffer.from(await (await nativeReturn(doc,media,{original,hash:info.hash,routes})).arrayBuffer())
  const start=30+bytes.readUInt16LE(26)
  const result=bytes.subarray(start,start+bytes.readUInt32LE(18)).toString()
  expect(result).toContain(JSON.stringify(data.masterFXStageState))
  expect(result).toContain(JSON.stringify(data.unavailableFXStages))
  expect(result).toContain(JSON.stringify(data.tracks[0].unavailableFX))
  expect(await original.text()).toBe(text)
})

it('rechecks optional protected backups before writing, preserving exact notes and muted offsets on overlapping parts',async()=>{
  const {doc,media,routes}=session()
  const source=doc.tracks[1]
  const clip=source.clips[0]
  clip.pattern!.notes[0]={step:2,delay:60,releaseTrim:30,pitch:60,length:4,velocity:80}
  source.layers=true
  source.clips.push({...clip,id:'overlap',start:4800})
  const data=JSON.parse(json)
  data.tracks.push({id:'mono',type:'audio',clips:[],outputChannelCount:1,outputStartChannel:1},
    {id:'plain',type:'audio',clips:[]})
  const original=file(JSON.stringify(data)),{hash,targets}=await inspectTemplate(doc,original)
  expect(targets[4].channel).toBe('Output 2 · Mono')
  expect(targets[4].plain).toBe(false)
  const map={original,hash,requireBackups:true}
  for(const backup of [undefined,'mono','audio']){
    await expect(nativeReturn(doc,media,{...map,routes:[{...routes[1],backup}]})).rejects.toThrow(/stereo audio/)
  }
  const bytes=Buffer.from(await (await nativeReturn(doc,media,{...map,routes:[{...routes[1],backup:'plain'}]})).arrayBuffer())
  const start=30+bytes.readUInt16LE(26)
  const {tracks}=parseValidatedProject(bytes.subarray(start,start+bytes.readUInt32LE(18)).toString())
  expect(tracks[5].clips).toMatchObject([{muted:true,offset:.125,startTime:0},{muted:true,offset:.125,startTime:.1}])
  expect(tracks[1].midiClips).toHaveLength(2)
  if(!Array.isArray(tracks[1].midiClips))throw Error('No MIDI clips')
  for(const c of tracks[1].midiClips){
    expect(c.events).toContainEqual(expect.objectContaining({type:'noteOn',timestamp:.1875}))
    expect(c.events).toContainEqual(expect.objectContaining({type:'noteOff',timestamp:.59375}))
  }
  expect(source.clips.map(c=>c.level)).toEqual([undefined,undefined])
})

it('keeps receivers, sidechain drivers and non-stereo tracks out of protected backups and follows legacy master restore',async()=>{
  const {doc,media,routes}=session()
  const data=JSON.parse(json)
  data.masterFXBypassed=[true]
  data.masterFXStates=['opaque']
  data.tracks[0].trackFXSidechains=['driver']
  data.tracks[0].sends=[{destTrackId:'bus'}]
  data.tracks.push(...['driver','bus','multi','mono'].map((id,i)=>({
    id,type:'audio',clips:[],trackChannelCount:[2,2,8,1][i],outputChannelCount:2,
  })))
  const original=file(JSON.stringify(data))
  const {hash,master,targets}=await inspectTemplate(doc,original)
  expect(master).toBe('1 · Master.vst3')
  expect(targets.slice(4).map(t=>t.plain)).toEqual([false,false,false,false])
  expect(targets[4].warning).toMatch(/sidechain/)
  expect(targets[5].warning).toMatch(/receives audio/)
  for(const backup of ['driver','bus','multi','mono'])await expect(nativeReturn(doc,media,{
    original,hash,requireBackups:true,routes:[{...routes[1],backup}],
  })).rejects.toThrow(/stereo audio/)
})

it('maps silent sources to muted clips without copying solos or changing the native destination',async()=>{
  const {doc,media,routes}=session()
  const original=file(), {hash}=await inspectTemplate(doc,original)
  const [audio,notes]=doc.tracks
  async function transfer(muteAll=false) {
    const before=JSON.stringify(doc)
    const result=await nativeReturn(doc,media,{original,hash,routes,muteAll})
    const bytes=Buffer.from(await result.arrayBuffer()), start=30+bytes.readUInt16LE(26)
    const raw=bytes.subarray(start,start+bytes.readUInt32LE(18)).toString()
    const {tracks}=parseValidatedProject(raw)
    expect(raw).toContain(state)
    expect(tracks[0].muted).toBeUndefined()
    expect(tracks[1].instrumentState).toBe('state')
    expect(tracks[1].midiClips).toMatchObject([{events:expect.arrayContaining([expect.objectContaining({type:'noteOn',note:60})])}])
    expect(JSON.stringify(doc)).toBe(before)
    const data=JSON.parse(raw)
    return [!!data.tracks[0].clips[0].muted,!!data.tracks[1].midiClips[0].muted]
  }
  audio.muted=true
  notes.mainOff=true
  expect(await transfer()).toEqual([true,true])
  const buses=doc.buses=Array.from({length:4},(_,i)=>({name:'Bus '+i,gain:1,pan:0,muted:i===0,soloed:i===2}))
  audio.muted=false
  audio.bus=0
  notes.volume=0
  notes.sends=[{bus:1,pre:true,muted:false,gain:1}]
  expect(await transfer()).toEqual([true,false])
  notes.sends[0].pre=false
  expect(await transfer()).toEqual([true,true])
  buses[0].muted=false
  notes.volume=1
  audio.soloed=true
  doc.masterMuted=true
  expect(await transfer()).toEqual([false,false])
  expect(await transfer(true)).toEqual([true,true])
  audio.clips[0].level={gain:1,muted:true,skip:0,span:100,fadeIn:0,fadeOut:0}
  notes.clips[0].level={gain:0,muted:false,skip:0,span:RATE,fadeIn:0,fadeOut:0}
  expect(await transfer()).toEqual([true,true])
})

it('warns about AU dependencies without probing states or claiming host support',async()=>{
  const {doc}=session()
  const data=JSON.parse(json)
  const effect='AudioUnit:Effects/aufx,hpas,appl'
  data.tracks[0].inputFXStates=[effect]
  data.tracks[1].instrumentState='AudioUnit:Synths/aumu,samp,appl'
  data.tracks[1].instrumentPlugin='/folder/AudioUnit:Label.vst3'
  const read=()=>inspectTemplate(doc,file(JSON.stringify(data)))
  expect((await read()).warnings.join(' ')).not.toContain('Audio Units')
  data.tracks[0].inputFXPaths=[effect]
  data.tracks[1].instrumentPlugin='AudioUnit:Synths/aumu,samp,appl'
  const reviewed=await read()
  expect(reviewed.targets[0].warning).toContain('rendered copy')
  expect(reviewed.targets[1].warning).toContain('muted audio backup')
  expect(reviewed.warnings.filter(w=>w.includes('Audio Units'))).toHaveLength(1)
  const delayed=Array.from({length:128},(_,i)=>({pluginPath:'effect.vst3',automationKey:'slot'+i}))
  for(const stage of [{masterFXPaths:[...Array<string>(33).fill('effect.vst3'),effect]},
      {monitorFXStageState:[...delayed,{pluginPath:effect}]},
      {unavailableFXStages:{monitor:[...delayed,{pluginPath:effect}]}},
      {unavailableFXStages:{master:[{pluginPath:effect}]}}]){
    const project={...JSON.parse(json),...stage}
    expect((await inspectTemplate(doc,file(JSON.stringify(project)))).warnings.join(' ')).toContain('Audio Units')
  }
})

it('checks legacy recovery lanes for hidden AU effects without treating inert strings as dependencies',async()=>{
  const {doc}=session()
  const data=JSON.parse(json),row=data.tracks[0]
  const lane={param:'plugin_input_0_private',pluginPath:'AudioUnit:Effects/aufx,hpas,appl'}
  const read=(pending:object)=>{
    row.automationLanes=[{unavailableParameter:{...lane,...pending}}]
    return inspectTemplate(doc,file(JSON.stringify(data)))
  }
  for(const pending of [{parameterOnly:true},{fxKey:'existing'},{param:'volume'},{param:'plugin_instrument_0_private'}]){
    const info=await read(pending)
    expect(info.warnings.join(' ')).not.toContain('Audio Units')
    expect(info.targets[0].warning).not.toMatch(/recover an effect/)
  }
  for(const chain of ['track','input']){
    const info=await read({param:'plugin_'+chain+'_0_private'})
    expect(info.warnings.join(' ')).toMatch(/OpenStudio 0\.1\.10.*AUv3/)
    expect(info.targets[0].warning).toMatch(/recover an effect/)
    expect(JSON.stringify(info)).not.toMatch(/private|aufx|hpas/)
  }
  const other=await read({pluginPath:'/private/old.clap'})
  expect(other.warnings.join(' ')).not.toContain('Audio Units')
  expect(other.targets[0].warning).toMatch(/recover an effect/)
  expect(JSON.stringify(other)).not.toMatch(/private|old\.clap/)
})

it('discloses inputs that desktop may reactivate, even on unmapped rows',async()=>{
  const {doc}=session()
  const data=JSON.parse(json)
  const read=async(fields:object)=>{
    data.tracks[2]={...JSON.parse(json).tracks[2],...fields}
    return (await inspectTemplate(doc,file(JSON.stringify(data)))).warnings.join(' ')
  }
  for(const row of [{armed:true},{monitorEnabled:true},{armed:true,recordSafe:true,monitorEnabled:true}])
    expect(await read(row)).toContain('unmapped tracks')
  expect(await read({armed:true,recordSafe:true})).not.toContain('unmapped tracks')
  expect(await read({monitorAutoOff:true})).not.toContain('unmapped tracks')
})

it('flags protected plug-in parameters even without lanes or a mapped destination',async()=>{
  const {doc}=session()
  const data=JSON.parse(json)
  const read=()=>inspectTemplate(doc,file(JSON.stringify(data)))
  data.tracks[1].automationSafeParams=['volume','pan','send_0_level','unrelated',false]
  data.masterAutomationSafeParams=['pan','masterVolume']
  expect((await read()).warnings.join(' ')).not.toContain('Automation Safe')
  for(const param of ['plugin_instrument_0_hidden-key','builtin_track_12_hidden-key','plugin_input_1_hidden-key']){
    data.tracks[1].automationSafeParams=[param]
    data.tracks[1].automationSafeParameters=[{param,metadata:{name:'secret old control'}}]
    const result=await read()
    expect(result.warnings.join(' ')).toContain('separate stereo mix')
    expect(result.targets[1].warning).toContain('Automation Safe')
    expect(JSON.stringify(result)).not.toMatch(/hidden-key|secret old control/)
  }
  delete data.tracks[1].automationSafeParams
  for(const param of ['plugin_master_slot-1:hidden-key','builtin_monitor_slot-2:hidden-key']){
    data.masterAutomationSafeParams=[param]
    const result=await read()
    expect(result.warnings.filter(w=>w.includes('Automation Safe'))).toHaveLength(1)
    expect(JSON.stringify(result)).not.toContain('hidden-key')
  }
})

it('checks the matching pending effect chain and never scans opaque preset text',async()=>{
  const {doc}=session()
  const check=async(fx:object)=>{
    const project=JSON.parse(json)
    project.tracks[0].unavailableFX=[{chain:'track',key:'saved-slot',originalIndex:0,pluginPath:'missing.vst3',state:'plugin_track_0_test',...fx}]
    const review=await inspectTemplate(doc,file(JSON.stringify(project)))
    return review.warnings.join(' ')
  }
  expect(await check({safeParams:['plugin_input_0_test']})).not.toContain('Automation Safe')
  expect(await check({safeParams:['plugin_track_0_test']})).toContain('Automation Safe')
  expect(await check({chain:'input',safeParameters:[{param:'builtin_input_2_test'}]})).toContain('Automation Safe')
})

it('requires a fresh notes-only decision or a muted print when channel events cannot preserve clip gain and fades',async()=>{
  const {doc,media,routes}=session()
  const source=doc.tracks[1],clip=source.clips[0]
  source.name='Synth'
  clip.level={gain:.6,muted:false,span:clip.length,skip:0,fadeIn:4800,fadeOut:9600}
  const {printEdits,matchTracks}=await import('./nativeTemplate')
  const original=file(),{hash,targets}=await inspectTemplate(doc,original)
  const route=routes[1]
  expect(printEdits(source)).toBe('clip gain, fades')
  expect(matchTracks([source],[],targets)).toEqual([])
  await expect(nativeReturn(doc,media,{original,hash,routes:[route]})).rejects.toThrow(/muted audio backup/)
  const notesOnly={source,destination:route.destination}
  const approved={original,hash,routes:[{...route,notesOnly}]}
  await expect(nativeReturn(doc,media,approved)).resolves.toBeInstanceOf(Blob)
  const changed={...doc,tracks:[doc.tracks[0],{...source}]}
  await expect(nativeReturn(changed,media,approved)).rejects.toThrow(/muted audio backup/)
  await expect(nativeReturn(doc,media,{original,hash,routes:[{...route,notesOnly:{source,destination:'other'}}]}))
    .rejects.toThrow(/muted audio backup/)
  const zip=await nativeReturn(doc,media,{original,hash,routes:[{...route,backup:'audio'}]})
  const bytes=Buffer.from(await zip.arrayBuffer())
  const start=30+bytes.readUInt16LE(26)
  const raw=bytes.subarray(start,start+bytes.readUInt32LE(18)).toString()
  expect(raw).toContain(state)
  const copy=parseValidatedProject(raw)
  expect(copy.tracks[0]).toMatchObject({clips:[{muted:true,fadeIn:.1,fadeOut:.2}]})
  expect(copy.tracks[1]).toMatchObject({midiClips:[{events:expect.arrayContaining([expect.objectContaining({type:'noteOn',velocity:80})])}]})
  expect(clip.level.muted).toBe(false)
})

it('chases at the exact source trim, releases at the cut and excludes all attacks and changes on its end',async()=>{
  const {doc,media,routes}=session()
  const source=doc.tracks[1],clip=source.clips[0]
  clip.offset=12000
  clip.length=12000
  clip.pattern!.notes=[
    {pitch:60,step:0,length:2,velocity:77},
    {pitch:61,step:1,length:4,velocity:81},
    {pitch:62,step:2,length:2,velocity:83},
    {pitch:63,step:4,length:1,velocity:85},
  ]
  clip.pattern!.controls=[
    {step:0,lane:'bend',value:-23},
    {step:1,lane:'expression',value:74},
    {step:2,lane:'expression',value:80},
    {step:4,lane:'bend',value:73},
  ]
  const original=file(),{hash}=await inspectTemplate(doc,original)
  const zip=await nativeReturn(doc,media,{original,hash,routes:[{...routes[1],backup:'audio'}]})
  const bytes=Buffer.from(await zip.arrayBuffer()), start=30+bytes.readUInt16LE(26)
  const {tracks}=parseValidatedProject(bytes.subarray(start,start+bytes.readUInt32LE(18)).toString())
  expect(tracks[0]).toMatchObject({clips:[{offset:.25,duration:.25,muted:true}]})
  expect(tracks[1]).toMatchObject({instrumentState:'state',midiClips:[{duration:.25,events:[
    {type:'cc',controller:11,value:80,timestamp:0},{type:'pitchBend',value:8169,timestamp:0},
    {type:'noteOn',note:61,timestamp:0},{type:'noteOn',note:62,timestamp:0},
    {type:'noteOff',note:61,timestamp:.25},{type:'noteOff',note:62,timestamp:.25},
    {type:'cc',controller:11,value:127,timestamp:.25},{type:'pitchBend',value:8192,timestamp:.25},
  ]}]})
})
