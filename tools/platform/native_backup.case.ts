// Invoked only by native_backup.py against a freshly linked Debug probe.
// Exercise the real desktop importer, edit and serializer. Capture the
// bridge commands instead of fabricating track mute from clip mute.
import {mkdirSync,readFileSync,writeFileSync} from 'node:fs'
import {resolve} from 'node:path'
import {execFileSync} from 'node:child_process'
import {nativeBridge} from '../../frontend/src/services/NativeBridge'
import {useDAWStore} from '../../frontend/src/store/useDAWStore'
import {captureSerializedProject,projectJsonReplacer} from '../../frontend/src/store/actions/project'
import {inspectTemplate,nativeReturn} from '../../frontend/web/archive'
import {addTake,blank,RATE} from '../../frontend/web/session'
import {crc32} from '../../frontend/web/stream/containers'

it('isolates a muted backup, enables its exact source span and reopens the saved edit',async()=>{
  const root=process.env.OPENSTUDIO_BACKUP_CASE!
  const write=(name:string,data:string|Buffer)=>writeFileSync(resolve(root,name),data,{flag:'wx'})
  const doc=addTake(blank(),'source','Instrument',2400,24000)
  const clip=doc.tracks[0].clips[0]
  clip.offset=6000
  clip.pattern={version:1,voice:'keys',tempo:120,bars:1,notes:[{pitch:60,velocity:80,step:1,length:3}]}
  // Asymmetric markers plus out-of-window sentinels expose offset, trim,
  // duplicate playback or a reset to source frame zero.
  const pcm=new Float32Array(2*RATE)
  pcm[5999]=.75
  pcm[6481]=.25
  pcm[23001]=-.375
  pcm[30000]=-.5
  const original=new File([JSON.stringify({version:'1.2.0',mediaPathMode:'project-relative-v1',
    tempo:120,timeSignature:{numerator:4,denominator:4},projectSampleRate:RATE,tracks:[
      {id:'keys',name:'Keys',type:'instrument',builtInInstrument:'synth',clips:[],midiClips:[]},
      {id:'backup',name:'Safety',type:'audio',muted:false,clips:[],midiClips:[]},
    ]})],'Template.osproj')
  const {hash}=await inspectTemplate(doc,original)
  const zip=await nativeReturn(doc,new Map([['source',[pcm]]]),{original,hash,requireBackups:true,
    routes:[{source:doc.tracks[0].id,destination:'keys',backup:'backup'}]})
  const bytes=Buffer.from(await zip.arrayBuffer())
  let at=0
  function entry(){
    expect(bytes.readUInt32LE(at)).toBe(0x04034b50)
    const start=at+30+bytes.readUInt16LE(at+26)
    const name=bytes.toString('utf8',at+30,start)
    const body=bytes.subarray(start,start+bytes.readUInt32LE(at+18))
    expect(crc32(body)).toBe(bytes.readUInt32LE(at+14))
    at=start+body.length
    return {name,body}
  }
  const descriptor=entry(),wave=entry()
  expect(bytes.readUInt32LE(at)).toBe(0x02014b50)
  expect(wave.name).toMatch(/^transfer-[a-f0-9-]+\/take-source\.wav$/)
  mkdirSync(resolve(root,wave.name.split('/')[0]))
  write(wave.name,wave.body)
  write('transfer.osproj',descriptor.body)
  const text=descriptor.body.toString()
  const source=JSON.parse(text).tracks[1].clips[0]
  expect(source.muted).toBe(true)
  expect(source.id).not.toBe(clip.id)
  expect(source.filePath).toBe(wave.name)
  const bridge=vi.spyOn(nativeBridge,'loadProjectFromFile').mockResolvedValue(text)
  const load=vi.spyOn(nativeBridge,'addPlaybackClip').mockResolvedValue(true)
  const batch=vi.spyOn(nativeBridge,'addPlaybackClipsBatch').mockResolvedValue(true)
  const initial=useDAWStore.getState()
  function render(stage:string,commands:unknown[]){
    const mode='backup-'+stage
    write(mode+'.json',JSON.stringify(commands))
    execFileSync(resolve(root,'../probe'),[root,mode],{cwd:root,timeout:12000})
    const output=readFileSync(resolve(root,mode+'.wav'))
    expect(output.toString('ascii',0,4)).toBe('RIFF')
    const fmt=output.indexOf('fmt '),data=output.indexOf('data')
    expect(fmt).toBeGreaterThan(0)
    expect(data).toBeGreaterThan(fmt)
    expect(output.readUInt16LE(fmt+10)).toBe(2)
    expect(output.readUInt32LE(fmt+12)).toBe(RATE)
    expect(output.readUInt16LE(fmt+22)).toBe(24)
    expect(output.readUInt32LE(data+4)).toBe(RATE*6)
    return output.subarray(data+8,data+8+RATE*6)
  }
  try{
    expect(await initial.loadProject(resolve(root,'transfer.osproj'))).toBe(true)
    const loaded=useDAWStore.getState()
    expect(loaded.tracks[0].midiClips[0].events).toHaveLength(2)
    expect(loaded.tracks[1]).toMatchObject({muted:false,clips:[{id:source.id,muted:true}]})
    await loaded.syncClipsWithBackend()
    expect(load).not.toHaveBeenCalled()
    expect(batch).not.toHaveBeenCalled()
    expect(render('muted',[]).equals(Buffer.alloc(RATE*6))).toBe(true)
    loaded.toggleClipMute(source.id)
    await useDAWStore.getState().syncClipsWithBackend()
    expect(batch).toHaveBeenCalledTimes(1)
    const commands=batch.mock.calls[0][0]
    expect(commands).toMatchObject([{trackId:'backup',clipId:source.id,filePath:wave.name,
      startTime:.05,duration:.5,offset:.125,volumeDB:0,fadeIn:0,fadeOut:0}])
    const active=render('enabled',commands)
    const saved=JSON.stringify(await captureSerializedProject(useDAWStore.getState(),true),projectJsonReplacer)
    write('saved.osproj',saved)
    expect(load).not.toHaveBeenCalled()
    expect(batch).toHaveBeenCalledTimes(1)
    load.mockClear()
    batch.mockClear()
    bridge.mockResolvedValue(saved)
    useDAWStore.setState(initial)
    expect(await initial.loadProject(resolve(root,'saved.osproj'))).toBe(true)
    expect(useDAWStore.getState().tracks[0].midiClips[0].events).toEqual(loaded.tracks[0].midiClips[0].events)
    expect(useDAWStore.getState().tracks[1].clips[0].muted).toBeFalsy()
    expect(batch).not.toHaveBeenCalled()
    expect(load).toHaveBeenCalledTimes(1)
    const [trackId,filePath,startTime,duration,offset,volumeDB,fadeIn,fadeOut,clipId]=load.mock.calls[0]
    const reopened=render('reopened',[{trackId,filePath,startTime,duration,offset,volumeDB,fadeIn,fadeOut,clipId}])
    expect(reopened.equals(active)).toBe(true)
    const pulses=[]
    for(let i=0;i<active.length;i+=3){
      const value=active.readIntLE(i,3)
      if(value)pulses.push([Math.floor(i/6),i%6/3,value])
    }
    expect(pulses).toHaveLength(4)
    for(const channel of [0,1]){
      expect(pulses[channel].slice(0,2)).toEqual([2881,channel])
      expect(pulses[channel+2].slice(0,2)).toEqual([19401,channel])
      expect(Math.abs(pulses[channel][2]-2097152)).toBeLessThanOrEqual(1)
      expect(Math.abs(pulses[channel+2][2]+3145728)).toBeLessThanOrEqual(1)
    }
  }finally{
    useDAWStore.setState(initial)
    vi.restoreAllMocks()
  }
})
