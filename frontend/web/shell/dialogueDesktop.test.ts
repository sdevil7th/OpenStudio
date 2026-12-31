import {expect,it,vi} from 'vitest'
import {useDAWStore,createDefaultTrack} from '../../src/store/useDAWStore'
import {parseProductionDocument} from '../../src/utils/productionDocument'
import {parseValidatedProject} from '../../src/utils/projectValidation'
import {desktopDialogue,readDialogueReturn} from '../archive'
import {commandManager} from '../../src/store/commands'
import {nativeBridge} from '../../src/services/NativeBridge'
import {insertDialogueScene} from '../../src/services/productionWorkflows'
import {deliveryAudio} from '../../src/utils/dialoguePlacement'
import {addTake,blank,framesOf,RATE,readFrames} from '../session'
import {reviewTake} from './cues'
import {approveSelections} from './dialogueReview'
import {createDialogueReturn,planDialogueReturn} from './dialogueReturn'

async function desktopDescriptor(zip:Blob){
  const bytes=Buffer.from(await zip.arrayBuffer())
  const start=30+bytes.readUInt16LE(26)+bytes.readUInt16LE(28)
  return parseValidatedProject(bytes.toString('utf8',start,start+bytes.readUInt32LE(18)))
}

it('returns the alternate chosen in an actual desktop snapshot with its native absolute paths, trim and exact PCM',async()=>{
  const source=addTake(addTake(blank(),'one','First',0,RATE),'two','Second',0,RATE)
  const cue={id:'line',from:0,to:RATE,text:'Test line',line:{language:'en',speaker:'A'}}
  source.cues=[cue]
  for(const track of source.tracks){
    const current=source.cues[0]
    source.cues=approveSelections(source,[{cue:current,take:reviewTake(current,track.clips[0])}])
  }
  const media=new Map(['one','two'].map(key=>[key,[new Float32Array(RATE)]]))
  media.get('one')![0][411]=.25
  const zip=await desktopDialogue(source,media,'self','Local test',undefined,true)
  const data=await desktopDescriptor(zip)
  if(typeof data.projectPersistentId!=='string')throw Error('Missing exchange identity')
  const production=parseProductionDocument(data.productionDocument)
  const line=production.cues[0],dialogue=line.dialogue!,selected=dialogue.takes[1]
  for(const voice of production.voices)voice.filePath='/private/synthetic/'+voice.filePath
  selected.offset=411/RATE
  selected.duration=.5
  dialogue.accepted={...dialogue.accepted!,takeId:selected.id}
  line.voiceId=selected.voiceId
  const initial=useDAWStore.getState()
  let saved:string
  try{
    vi.stubGlobal('localStorage',{getItem:()=>null,setItem:vi.fn()})
    vi.stubGlobal('window',{location:{hostname:'test.local'},dispatchEvent:vi.fn(),addEventListener:vi.fn(),removeEventListener:vi.fn()})
    const backup=createDefaultTrack('backup','Muted backup')
    backup.muted=true
    useDAWStore.setState({projectPersistentId:data.projectPersistentId,projectSampleRate:RATE,
      tracks:[backup],productionDocument:production,projectPath:'/private/synthetic/session.osproj'})
    saved=await useDAWStore.getState().captureProjectSnapshot()
  }finally{
    useDAWStore.setState(initial,true)
    vi.unstubAllGlobals()
  }
  expect(saved).toContain('/private/synthetic/media/take-')
  const bank=await readDialogueReturn(zip,new Blob([saved]))
  const takes=bank.lines[0].takes
  expect(takes.map(t=>t.accepted)).toEqual([false,true])
  expect(takes[1]).toMatchObject({id:selected.id,offset:411,length:RATE/2})
  const doc=blank(),assets=new Map()
  const plan=planDialogueReturn(doc,assets,bank,takes.map(t=>t.id))
  const restored=createDialogueReturn(doc,assets,plan,true)
  expect(restored.doc.tracks.every(track=>track.muted)).toBe(true)
  expect(restored.doc.cues![0].take).toBeUndefined()
  expect(JSON.stringify(restored.doc)).not.toContain('/private/synthetic')
  const clip=restored.doc.tracks.flatMap(track=>track.clips).find(clip=>clip.offset===411)!
  expect((await readFrames(restored.media.get(clip.asset)!,clip.offset,1))[0][0]).toBe(.25)
})

it('places overlapping portable approvals once on desktop and keeps alternates out of delivery through Undo and Redo',async()=>{
  const first=addTake(blank(),'old','Old',0,RATE)
  const source=addTake(addTake(first,'new','Replacement',0,RATE),'reply','Reply',RATE/2,RATE)
  source.cues=[
    {id:'a',from:0,to:RATE,text:'First line',line:{speaker:'A',language:'en'}},
    {id:'b',from:RATE/2,to:RATE*1.5,text:'Reply',line:{speaker:'B',language:'en'}},
  ]
  for(const [index,track] of source.tracks.entries()){
    const cue=source.cues[index===2?1:0]
    source.cues=approveSelections(source,[{cue,take:reviewTake(cue,track.clips[0])}])
  }
  const media=new Map(['old','new','reply'].map((id,i)=>[id,[new Float32Array(RATE).fill((i+1)/8)]]))
  const zip=await desktopDialogue(source,media,'permission','Synthetic test',undefined,true)
  const bank=await readDialogueReturn(zip)
  const data=await desktopDescriptor(zip)
  const production=parseProductionDocument(data.productionDocument)
  const {voices,cues}=production
  expect(voices).toHaveLength(3)
  expect(data.tracks).toMatchObject([{muted:true}])
  const audio=new Map(voices.map(v=>[v.filePath,bank.source(v.id)]))
  const state=useDAWStore.getState
  const initial=state()
  try{
    vi.spyOn(nativeBridge,'importMediaFile').mockImplementation(async filePath=>{
      const duration=framesOf(audio.get(filePath)!)/RATE
      return {filePath,duration,sampleRate:RATE,numChannels:1,format:'wav'}
    })
    vi.spyOn(nativeBridge,'addTrack').mockImplementation(async id=>id??'')
    vi.spyOn(nativeBridge,'removeTrack').mockResolvedValue(true)
    const play=vi.spyOn(nativeBridge,'addPlaybackClip').mockResolvedValue(true)
    const backup={...createDefaultTrack('backup','Backup'),...data.tracks[0]}
    useDAWStore.setState({tracks:[backup],productionDocument:production,syncClipsWithBackend:async()=>{}})
    const deliver=()=>deliveryAudio(state().tracks,cues,voices,'en',[],0,1.5).items
    expect(()=>deliver()).toThrow(/place/i)
    await insertDialogueScene('en')
    const items=deliver()
    expect(items.map(c=>[c.start,c.duration])).toEqual([[0,1],[.5,1]])
    expect(play.mock.calls.map(call=>call[1])).toEqual(items.map(c=>c.filePath))
    const samples=await Promise.all(items.map(async c=>(await readFrames(audio.get(c.filePath)!,0,1))[0][0]))
    expect(samples).toEqual([.25,.375])
    await expect(insertDialogueScene('en')).rejects.toThrow(/placement/)
    expect(commandManager.undo()).toBe(true)
    await commandManager.whenIdle()
    expect(state().tracks).toEqual([backup])
    expect(()=>deliver()).toThrow(/place/i)
    expect(commandManager.redo()).toBe(true)
    await commandManager.whenIdle()
    expect(deliver()).toEqual(items)
  }finally{
    commandManager.clear()
    useDAWStore.setState(initial,true)
    vi.restoreAllMocks()
  }
})
