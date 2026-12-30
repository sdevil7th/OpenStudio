import { describe, expect, it } from 'vitest'
import { parseValidatedProject } from '../src/utils/projectValidation'
import { readPortableProject } from '../src/platform/project/portableProject'
import { desktopOverdub, desktopReturn, inspectTemplate, nativeReturn } from './archive'
import { checkDesktop } from './desktopCheck'
import { suggestBackups } from './nativeTemplate'
import { addTake, blank, type Media } from './session'

const descriptor={version:'1.2.0',mediaPathMode:'project-relative-v1'}
const project=(tracks:object[],extra:object={})=>JSON.stringify({...descriptor,tracks,...extra})
const file=(text:string)=>new File([text],'session.osproj')
const audio={id:'audio',name:'Fallback',type:'audio',clips:[]}
const media:Media=new Map([['take',[new Float32Array(64).fill(-.2)]]])
const doc=addTake(blank(),'take','Voice',123,64)

async function extract(blob:Blob) {
  const bytes=Buffer.from(await blob.arrayBuffer())
  const at=30+bytes.readUint16LE(26)
  return bytes.subarray(at,at+bytes.readUint32LE(18)).toString('utf8')
}

describe('desktop return preflight',()=>{
  it('rejects a linked video owner as an audio or fallback target before inserting anything',async()=>{
    const owner={...audio,id:'video',linkedVideoOwner:true,recordSafe:true}
    const keys={id:'keys',type:'instrument',midiClips:[],instrumentPlugin:'/private/keys.vst3',instrumentState:'opaque'}
    const original=file(project([owner,keys,audio]))
    const {hash,targets}=await inspectTemplate(doc,original)
    expect(targets[0].kind).toBeUndefined()
    expect(targets[0].reason).toMatch(/linked video/)
    expect(suggestBackups([{source:'voice',destination:'keys'}],targets).next[0].backup).toBe('audio')
    await expect(nativeReturn(doc,media,{original,hash,routes:[{source:doc.tracks[0].id,destination:'video'}]}))
      .rejects.toThrow(/compatible/)
    expect(await original.text()).toBe(project([owner,keys,audio]))
    // Control: a normal clip on this reserved track really does fail on desktop.
    expect(()=>parseValidatedProject(project([{...owner,clips:[{id:'v',startTime:0,duration:1}]}]))).toThrow(/linked video/)
  })

  it('uses the desktop graph validator for templates, overdub and final output even for a matching hash',async()=>{
    const original=file(project([{...audio,sends:[{destTrackId:'gone'}]}]))
    await expect(inspectTemplate(doc,original)).rejects.toThrow(/routing/)
    await expect(desktopOverdub(original,[new Float32Array(64)])).rejects.toThrow(/routing/)
    const hash=Buffer.from(await crypto.subtle.digest('SHA-256',await original.arrayBuffer())).toString('hex')
    await expect(nativeReturn(doc,media,{original,hash,routes:[{source:doc.tracks[0].id,destination:audio.id}]}))
      .rejects.toThrow(/routing/)
    const locked=addTake(blank(),'print','Print',0,64)
    locked.desktop={trackId:locked.tracks[0].id,version:1,projectHash:hash}
    const takes=addTake(locked,'take','New',0,64)
    await expect(desktopReturn(takes,new Map([...media,['print',[new Float32Array(64)]]]),original))
      .rejects.toThrow(/routing/)
  })

  it('refuses invalid collected paths at every root without exposing paths, and skips built-ins and opaque plug-in strings',async()=>{
    const bad='../private/recording.wav'
    const roots=[
      {metronomeAccentPath:bad},
      {clipLauncher:{slots:[{filePath:bad}]}},
      {stemSeparations:[{renderedFile:bad}]},
      {productionDocument:{line:{originalFilePath:bad}}},
      {aiGenerationHistory:[{artifact:{filePath:bad}}]},
      {aiGenerationHistory:[{params:{source:{pitchCorrectionSourceFilePath:bad}}}]},
      {mediaOrigins:[{original:'/secret',relative:bad}]},
      {mediaOrigins:[{relative:'media/take.wav'}]},
      {tracks:[{...audio,freezeFilePath:bad}]},
    ]
    for(const path of ['/private/take.wav','C:\\private\\take.wav','C:take.wav','..\\a.wav','foo//bar.wav',
      'foo/PRN.wav','media/a.','media/X ','media/na*me.wav','file:///source.wav','~/original.wav'])
      roots.push({tracks:[{...audio,freezeFilePath:path}]})
    for(const fields of roots) {
      const issue=await inspectTemplate(doc,file(project([audio],fields))).catch(e=>e)
      expect(issue).toBeInstanceOf(Error)
      expect(issue.message).toMatch(/Relink.*Collect audio copy/)
      expect(issue.message).not.toContain('private')
    }
    const good=project([{...audio,trackFXPaths:['/private/effect.clap'],trackFXStates:['private state'],
      originalFilePath:'media/folder/sample.wav',freezeFilePath:'media/folder/sample.wav'}],{
      metronomeClickPath:'builtin:click',metronomeAccentPath:'media\\accent.wav',
      mediaOrigins:[{relative:'media/folder/sample.wav',original:'/private/source.wav'}]})
    expect(checkDesktop(readPortableProject(good))).toEqual({media:2,unavailable:false})
  })

  it('retains unknown integers, unavailable effects and private origins in a new descriptor only',async()=>{
    const unknown='"future":[9223372036854775807,{"text":"private recording"}]'
    const pending={chain:'track',key:'private-slot',originalIndex:0,pluginPath:'/private/x.clap',state:'opaque'}
    const text=project([{...audio,unavailableFX:[pending]},
      {id:'template',type:'instrument',samplerSamplePath:'media/keys.wav',midiClips:[]}],
      {mediaOrigins:[{relative:'media/keys.wav',original:'/private/source.wav'}],
        unavailableFXStages:{monitor:[{pluginPath:'/private/monitor.clap',state:'monitor state'}]}})
      .replace('"tracks"',unknown+',"tracks"')
    const original=file(text)
    const info=await inspectTemplate(doc,original)
    expect(info.dependencies).toEqual({media:1,unavailable:true})
    expect(info.targets[0].warning).toMatch(/unavailable/)
    expect(JSON.stringify(info)).not.toMatch(/private|opaque|monitor state|keys\.wav/)
    const mapped=await nativeReturn(doc,media,{original,hash:info.hash,routes:[{source:doc.tracks[0].id,destination:audio.id}]})
    const result=await extract(mapped)
    expect(result).toContain(unknown)
    expect(result).toContain(JSON.stringify(pending))
    expect(result).toContain('"original":"/private/source.wav"')
    expect(parseValidatedProject(result)).toMatchObject({
      tracks:[{unavailableFX:[pending],clips:[{duration:64/48000}]},{samplerSamplePath:'media/keys.wav'}],
      unavailableFXStages:{monitor:[{state:'monitor state'}]},
    })
    expect(await original.text()).toBe(text)
  })

  it('retains desktop pitch, recording, approved dialogue and unavailable slots through both collected returns',async()=>{
    const corrected={id:'corrected',filePath:'media/wet.wav',pitchCorrectionSourceFilePath:'media/dry.wav',
      pitchCorrectionSourceOffset:.5,offset:0,duration:1,startTime:0,takeStartOffset:-.125,
      pitchSession:{version:1,sourceRevision:JSON.stringify(['media/dry.wav',.5,1,false,1,0,0]),
        duration:1,ranges:[[0,1]],status:'ready',scaleKey:2,scaleType:'major',snapMode:'scale',
        notes:[{id:'n',startTime:.1,endTime:.9,detectedPitch:61,correctedPitch:63,
          driftCorrectionAmount:0,vibratoDepth:1,vibratoRate:0,transitionIn:0,transitionOut:0,
          formantShift:0,gain:0,voiced:true,pitchDrift:[0,.1]}]}}
    const owner={id:'old',type:'audio',recordSafe:true,clips:[corrected],
      takes:[[{id:'first',filePath:'media/original.wav',offset:0,duration:1,startTime:0,takeStartOffset:-.25}]],
      unavailableFX:[{chain:'input',originalIndex:511,pluginPath:'Missing.clap',key:'hidden-key',state:'hidden-state'}]}
    const productionDocument={version:2,video:null,reviews:[],
      voices:[{id:'source',name:'Vocal',rights:'self',evidence:'hidden-evidence',filePath:'media/line.wav'}],
      characters:[{id:'actor',name:'Reader',language:'en'}],
      cues:[{id:'line',start:0,end:1,text:'Check',kind:'speech',voiceId:'source',
        dialogue:{characterId:'actor',language:'en',status:'approved',notes:'',direction:'hidden-direction',
          takes:[{id:'take',voiceId:'source',label:'Line',offset:0,duration:1}],
          accepted:{takeId:'take',text:'Check',start:0,end:1,characterId:'actor',language:'en'}}}]}
    const text=project([owner,audio],{productionDocument})
    const original=file(text)
    const info=await inspectTemplate(doc,original)
    expect(info.dependencies.media).toBe(4)
    expect(info.targets[0].warning).toContain('Input 512 · Missing.clap')
    expect(JSON.stringify(info)).not.toMatch(/hidden-|media\//)
    const overdub=await desktopOverdub(original,[new Float32Array(48000)])
    const additions=addTake(overdub.doc,'take','New',0,64)
    const mapped=await nativeReturn(doc,media,{original,hash:info.hash,routes:[{source:doc.tracks[0].id,destination:audio.id}]})
    const appended=await desktopReturn(additions,new Map([...overdub.media,...media]),original)
    for(const blob of [mapped,appended]){
      const result=await extract(blob)
      expect(result).toContain(JSON.stringify(owner))
      expect(result).toContain(JSON.stringify(productionDocument))
      const parsed=parseValidatedProject(result)
      expect(parsed.tracks[0]).toMatchObject(owner)
      expect(parsed.productionDocument).toMatchObject(productionDocument)
    }
    expect(await original.text()).toBe(text)
  })

  it('rejects damaged desktop recovery slots without inventing keys or positions, even for a matching template hash',async()=>{
    const slot={key:'private-key',chain:'track',originalIndex:0,pluginPath:'/private/Missing.clap',state:'opaque'}
    for(const unavailableFX of [
      [{...slot,key:undefined}], [{...slot,originalIndex:undefined}], [{...slot,originalIndex:512}],
      [slot,{...slot,chain:'input'}], [{...slot,state:{}}],
    ]) {
      const text=project([{...audio,unavailableFX}])
      const original=file(text)
      const hash=Buffer.from(await crypto.subtle.digest('SHA-256',await original.arrayBuffer())).toString('hex')
      const routes=[{source:doc.tracks[0].id,destination:audio.id}]
      await expect(inspectTemplate(doc,original)).rejects.toThrow(/Desktop cannot open/)
      await expect(desktopOverdub(original,[new Float32Array(64)])).rejects.toThrow(/Desktop cannot open/)
      await expect(nativeReturn(doc,media,{original,hash,routes})).rejects.toThrow(/Desktop cannot open/)
      expect(await original.text()).toBe(text)
    }
  })

  it('flags global solo isolation, zero and muted master states without changing the template',async()=>{
    for(const field of [{isMasterMuted:true},{masterVolume:0}]) {
      const {warnings}=await inspectTemplate(doc,file(project([{...audio,soloed:true}],field)))
      expect(warnings.join(' ')).toMatch(/master.*soloed/)
    }
  })

  it('reserves disconnected, automated, delayed and externally routed backup slots for manual review',async()=>{
    const rows=[{volume:0},{masterSendEnabled:false},{playbackOffsetMs:50},{automationLanes:[{}]},
      {sends:[{destTrackId:'audio'}]},{outputStartChannel:2}]
    const {targets}=await inspectTemplate(doc,file(project([
      ...rows.map((row,i)=>({...audio,id:'r'+i,...row})),audio,{...audio,id:'plain'},
      {id:'keys',type:'instrument',instrumentPlugin:'Keys',midiClips:[],instrumentState:'state'},
    ])))
    expect(targets.slice(0,rows.length+1).every(t=>!!t.warning && !t.plain)).toBe(true)
    expect(targets[rows.length].warning).toMatch(/receives audio/)
    expect(suggestBackups([{source:'voice',destination:'keys'}],targets).next[0].backup).toBe('plain')
  })
})

describe('native balance and master restore checks',()=>{
  const strip={version:1,originalDb:0,appliedDb:0,originalPan:0,appliedPan:0,
    role:'Lead',strip:{low:1,high:0,compression:.3}}
  it('checks the master, active assisted channels and every snapshot even when the base schema opens',async()=>{
    const invalid={...strip,strip:{...strip.strip,compression:4}}
    const badMaster={version:1,style:'private'}
    for(const text of [
      project([{...audio,assistedMix:invalid}]),project([audio],{masterFinish:badMaster}),
      project([audio],{mixerSnapshots:[{tracks:[{assistedMix:strip},{assistedMix:invalid}]}]}),
      project([audio],{mixerSnapshots:[{tracks:[],masterFinish:badMaster}]}),
      project([audio],{mixerSnapshots:[{tracks:[null]}]}),
    ]){
      expect(()=>parseValidatedProject(text)).not.toThrow()
      const original=file(text)
      await expect(inspectTemplate(doc,original)).rejects.toThrow(/balance or mastering/)
      await expect(desktopOverdub(original,[new Float32Array(64)])).rejects.toThrow(/balance or mastering/)
      const hash=Buffer.from(await crypto.subtle.digest('SHA-256',await original.arrayBuffer())).toString('hex')
      await expect(nativeReturn(doc,media,{original,hash,routes:[{source:doc.tracks[0].id,destination:audio.id}]}))
        .rejects.toThrow(/balance or mastering/)
      expect(await original.text()).toBe(text)
    }
  })

  it('keeps hidden channel processing and off-centre or boosted tracks out of protected backups',async()=>{
    const {preset}=await import('../src/utils/masterFinish')
    const {mappingReview}=await import('./nativeTemplate')
    const fields=[{assistedMix:strip},{pan:1},{volumeDB:6},{trimVolumeDB:-5}]
    const rows=fields.map((f,i)=>({...audio,id:'row'+i,...f}))
    const clean={...audio,volume:1,volumeDB:0,trimVolumeDB:0,pan:0}
    const masterFinish=preset('Clarity')
    const snapshot={masterFinish:{...masterFinish,bypass:true},tracks:[{assistedMix:strip}]}
    const text=project([...rows,clean,{id:'keys',type:'instrument',midiClips:[]}],
      {masterFinish,masterPan:.2,mixerSnapshots:[snapshot]})
    const original=file(text)
    const {targets,hash,warnings}=await inspectTemplate(doc,original)
    expect(warnings.join(' ')).toMatch(/Clarity.*master level/)
    expect(targets[0].warning).toMatch(/channel EQ/)
    const source=doc.tracks[0].id
    const route={source,destination:'keys'}
    for(const row of rows)
      expect(mappingReview([{...route,backup:row.id}],targets,true).issue).toMatch(/stereo audio/)
    expect(suggestBackups([route],targets).next[0].backup).toBe(audio.id)
    const zip=await nativeReturn(doc,media,{original,hash,routes:[{source,destination:rows[0].id}]})
    const mapped=await extract(zip)
    expect(mapped).toContain(JSON.stringify(snapshot))
    expect(parseValidatedProject(mapped)).toMatchObject({masterFinish,masterPan:.2})
    expect(JSON.parse(mapped).tracks[0].assistedMix).toEqual(strip)
    expect(await original.text()).toBe(text)
  })
})
