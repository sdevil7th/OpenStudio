import {useEffect,useMemo,useRef,useState} from 'react'
import {useShallow} from 'zustand/shallow'
import {useDAWStore,type Track} from '../store/useDAWStore'
import {applyFinish,balancePredicate,removeAssistedStrip} from '../store/finishCommand'
import {nativeBridge} from '../services/NativeBridge'
import {getProjectActivation} from '../utils/projectLifetime'
import {clipSourceDescriptor} from '../utils/clipSourceDescriptor'
import {BandProfile} from '../utils/assistedStrip'
import {analysisWindows,decodePreview,previewDecoder,FinishPreview,finishQueueIdle,finishRequests,previewPassage} from '../utils/finishPreview'
import {commandManager} from '../store/commands'
import {preset,type Finish} from '../utils/masterFinish'
import {proposal,suggest,type Suggestion} from '../utils/mixProposal'
import {AppliedStrips,FinishPanel,MixReview} from './FinishPanel'
import {ProfiledRangeInput} from "./ui/ProfiledRangeInput"
import {Button,Modal} from './ui'

async function analyze(tracks:Track[],signal:AbortSignal){
  if(tracks.some(t=>t.soloed))throw Error('Clear solo before analyzing the mix.')
  const result:Suggestion[]=[]
  const decoder=previewDecoder()
  for(const track of tracks.filter(balancePredicate())){
    const clips=track.clips
    let peak=0,sum=0,n=0
    const profile=new BandProfile(48000)
    for(const {clip:c,start,length} of analysisWindows(clips)){
      signal.throwIfAborted()
      const data=await nativeBridge.getClipTempoPreviewData(track.id,c.id,start,length,clipSourceDescriptor(c))
      signal.throwIfAborted()
      if(!data.wavBase64)throw Error('Cannot read '+track.name+'. Check its source media.')
      const buffer=await decodePreview(decoder,data.wavBase64,signal)
      signal.throwIfAborted()
      // The isolated PlaybackEngine reader already applies clip fades and gain.
      for(let ch=0;ch<buffer.numberOfChannels;ch++){
        const pcm=buffer.getChannelData(ch)
        profile.channel(pcm)
        for(const v of pcm){
          if(!Number.isFinite(v))throw Error('Cannot measure non-finite audio.')
          peak=Math.max(peak,Math.abs(v));sum+=v*v;n++
        }
      }
    }
    const rms=Math.sqrt(sum/Math.max(1,n))
    if(rms>.0001&&Number.isFinite(rms))result.push(suggest({id:track.id,name:track.name,rms,peak,
      db:track.volumeDB,pan:track.pan,ceiling:12,spectrum:profile.read(),previous:track.assistedMix,source:track.clips}))
  }
  return result
}

type State=ReturnType<typeof useDAWStore.getState>
function sessionKey(s:State){
  return {
    activation:getProjectActivation(),history:commandManager.getRevision(),
    current:s.masterFinish,tracks:s.tracks,bpm:s.transport.tempo,
    volume:s.masterVolume,pan:s.masterPan,muted:s.isMasterMuted,mono:s.masterMono,fx:s.masterFxCount,
    automation:s.masterAutomationLanes,playing:s.transport.isPlaying,
    blocked:s.transport.isRecording||s.isPreparingToRecord||s.isProjectLoading||s.globalLocked||
      s.projectTabBusy||s.renderQueueBusy,
    busy:s.metronomePracticeEnabled||s.metronomePracticePending||s.historyBusy||!!s.automationPreviewSession
  }
}
function sameSession(previous:ReturnType<typeof sessionKey>){
  const next=sessionKey(useDAWStore.getState())
  return (Object.keys(previous) as Array<keyof typeof next>).every(k=>next[k]===previous[k])
}
function initialPassage(length:number) {
  const {transport:t,timeSelection}=useDAWStore.getState()
  return previewPassage(length,t.currentTime,timeSelection??(t.loopEnabled?{start:t.loopStart,end:t.loopEnd}:null))
}

export function DesktopFinish(){
  const session=useDAWStore(useShallow(sessionKey))
  const {current,tracks,bpm,playing,blocked,busy}=session
  const [draft,edit]=useState<Finish>(()=>({...current??preset(),bypass:false}))
  const [rows,change]=useState<Suggestion[]>([])
  const [saving,wait]=useState(false)
  const [error,warn]=useState('')
  const [activation]=useState(getProjectActivation)
  const alive=useRef(true)
  const player=useRef<FinishPreview|null>(null)
  const [active,listen]=useState(false)
  const [preview,chooseDraft]=useState(false)
  const [matched,match]=useState(true)
  const [balanceOnly,chooseBalance]=useState(false)
  const [rendering,loading]=useState(false)
  const [message,report]=useState('')
  const length=useMemo(()=>{
    let end=0
    for(const track of tracks)for(const clip of [...track.clips,...track.midiClips])
      end=Math.max(end,clip.startTime+clip.duration)
    return end
  },[tracks])
  const [passage,seek]=useState(()=>initialPassage(length))
  useEffect(()=>{if(passage.end>length || !passage.end)seek(initialPassage(length))},[length,passage.end])
  const changes=rows.some((row,i)=>proposal(row,draft.style==='Clarity',i).changed)
  const balance=balanceOnly && changes
  const close=()=>useDAWStore.setState({showMasterFinish:false})
  function stop(){
    player.current?.close()
    player.current=null
    loading(false)
    listen(false)
    chooseDraft(false)
    report('')
  }
  useEffect(()=>{
    alive.current=true
    const hide=()=>{if(document.hidden)stop()}
    document.addEventListener('visibilitychange',hide)
    return ()=>{
      document.removeEventListener('visibilitychange',hide)
      alive.current=false
      player.current?.close()
      player.current=null
    }
  },[])
  useEffect(()=>{
    if(activation!==session.activation||blocked){close();return}
    if(player.current){
      stop()
      if(!playing)warn('The project changed. Start a new comparison.')
    }
  },[session,activation,blocked,playing])
  useEffect(()=>{
    if(!rows.length){chooseBalance(false);return}
    const eligible=balancePredicate()
    const byId=new Map(tracks.map(t=>[t.id,t]))
    if(rows.some(r=>{
      const track=byId.get(r.id)
      return !track || r.source!==track.clips || r.db!==track.volumeDB || r.pan!==track.pan ||
        r.previous!==track.assistedMix || !eligible(track)
    })){
      change([])
      warn('The mix changed. Analyze the tracks again.')
    }
  },[rows,tracks])

  async function playLoop(){
    if(player.current||blocked||busy||playing||!length)return
    warn('')
    loading(true)
    report('Opening system audio…')
    chooseDraft(true)
    let instance:FinishPreview|undefined
    try {
      instance=player.current=new FinishPreview(()=>{
        if(player.current!==instance)return
        stop()
        warn('Preview interrupted. Check the system audio output.')
      })
      await instance.resume()
      if(player.current!==instance)return
      if(!sameSession(session)){stop();return}
      listen(true)
    } catch {
      if(alive.current&&(!instance||player.current===instance)){stop();warn('Cannot start preview. Check the system audio output.')}
    }
  }

  useEffect(()=>{
    if(!active)return
    const instance=player.current
    if(!instance)return
    loading(true)
    report('Rendering comparison…')
    let valid=true
    const timer=setTimeout(async()=>{
      try {
        const requests=finishRequests(passage,bpm,balance?current:draft,rows,draft.style==='Clarity')
        const result=await instance.update(requests,()=>valid&&player.current===instance&&sameSession(session))
        if(valid && player.current===instance){report(result);loading(false)}
      }catch(e){
        if(valid && player.current===instance){
          stop()
          warn(e instanceof Error?e.message:'Cannot prepare this comparison.')
        }
      }
    },160)
    return ()=>{valid=false;clearTimeout(timer);instance.cancel()}
  },[active,session,passage,bpm,current,balance,draft,rows])
  useEffect(()=>{player.current?.compare(!preview,matched)},[active,preview,matched])

  async function apply(value?:Finish,withBalance=false,removeId?:string){
    if(saving||blocked||rendering||activation!==getProjectActivation())return
    stop()
    wait(true)
    try {
      await finishQueueIdle()
      if(!alive.current || !sameSession(session) || !await (removeId
          ?removeAssistedStrip(removeId):applyFinish(value,withBalance?rows:[],draft.style==='Clarity')))
        throw Error('The mix changed or the engine rejected this pass. Review again.')
      if(alive.current)close()
    }catch(e){if(alive.current){warn(e instanceof Error?e.message:'Could not apply settings.');wait(false)}}
  }
  const canPlay=!playing&&!busy&&!blocked&&length>0
  return <Modal isOpen title="Mix & Master" size="md" onClose={()=>{if(!saving)close()}}>
    <fieldset disabled={blocked||saving} className="grid min-w-0 gap-3 text-sm text-neutral-200">
      <section aria-label="Rendered comparison" className="sticky top-0 z-10 grid min-w-0 gap-2 rounded border border-neutral-700 bg-neutral-900 p-2 text-xs">
        <div className="flex flex-wrap items-center gap-2">
          {playing?<Button onClick={()=>void useDAWStore.getState().togglePlayPause()}>Pause transport</Button>:
            <Button active={active} disabled={!canPlay&&!active&&!rendering}
              onClick={()=>active||rendering?stop():void playLoop()}>{rendering?'Cancel render':active?'Stop loop':'Play loop'}</Button>}
          <Button active={preview} disabled={!canPlay}
            onClick={()=>{
              if(!preview&&!player.current&&canPlay)void playLoop()
              chooseDraft(!preview)
            }}>{preview?'Hear original':balance?'Hear balance':'Preview style'}</Button>
          <label className="flex items-center gap-1"><input type="checkbox" checked={matched}
            onChange={e=>match(e.currentTarget.checked)}/>Match level</label>
          {changes&&<label className="flex items-center gap-1"><input type="checkbox" checked={balance}
            onChange={e=>chooseBalance(e.currentTarget.checked)}/>Preview balance only</label>}
        </div>
        {length>0&&<div className="flex flex-wrap items-center gap-2">
          <span className="tabular-nums">{passage.start.toFixed(2)} – {passage.end.toFixed(2)} s</span>
          <ProfiledRangeInput className="min-w-20 flex-1 accent-sky-500" aria-label="Comparison start in seconds"
            wheelPolicy="navigation" min={0} max={Math.max(.01,length-.05)} step={.01}
            value={passage.start} onValueChange={start=>seek({start,end:Math.min(length,start+8)})}/>
          <Button size="sm" onClick={()=>seek(initialPassage(length))}>Use selection</Button>
        </div>}
        <p role="status" className="text-neutral-300">{message||(playing?'Pause to compare without moving the playhead.':
          busy?'Finish the current operation before comparing.':!length?'Add audio or MIDI to compare the mix.':
          'Compare the saved mix with the draft on the system audio output. Matching affects this loop only.')}</p>
      </section>
      {error&&<p role="alert" className="text-red-300">{error}</p>}
      <p className="text-xs text-neutral-400">After Master FX · before the final fader.{session.fx>0?' Existing master effects stay in the chain. Check dynamics and headroom.':''}</p>
      <FinishPanel Range={ProfiledRangeInput} value={draft} edit={edit}/>
      {!rows.length&&<AppliedStrips tracks={tracks} disabled={rendering||busy} remove={id=>void apply(current,false,id)}/>}
      <MixReview rows={rows} change={change} count={tracks.length} finish={draft} edit={edit} analyze={signal=>analyze(tracks,signal)}/>
      {changes&&<p className="text-xs text-neutral-400">Track changes save a mixer snapshot of your previous mix. Apply to mix includes the chosen master.</p>}
      <fieldset disabled={rendering} className="sticky bottom-0 z-10 flex flex-wrap gap-2 bg-neutral-900 py-2">
        <Button onClick={()=>void apply(draft,true)}>Apply to mix</Button>
        {changes&&<Button onClick={()=>void apply(current,true)}>Apply balance only</Button>}
        {current&&<Button onClick={()=>void apply({...current,bypass:!current.bypass})}>{current.bypass?'Enable':'Bypass'}</Button>}
        {current&&<Button onClick={()=>void apply()}>Remove</Button>}
      </fieldset>
    </fieldset>
  </Modal>
}
