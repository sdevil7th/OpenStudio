import {hasTiming,importSourceKey} from '../utils/desktopTempoEligibility'
import {useEffect,useMemo,useRef,useState} from 'react'
import {useShallow} from 'zustand/shallow'
import {nativeBridge} from '../services/NativeBridge'
import {useDAWStore} from '../store/useDAWStore'
import {commandManager} from '../store/commands'
import {clipSourceDescriptor} from '../utils/clipSourceDescriptor'
import {getProjectActivation} from '../utils/projectLifetime'
import {decideTempo, tempoPolicy, roundBpm, refinePulse, type PulseEvidence} from '../utils/importTempo'
import {ImportTempoNotice,type TempoReview} from './ImportTempo'

const current=useDAWStore.getState

export function DesktopImportTempo(){
  const {batch,tracks,blocked,revision,otherTiming}=useDAWStore(useShallow(s=>({
    batch:s.transport.importBatch,
    otherTiming:!!s.transport.importBatch&&hasTiming(s),
    revision:commandManager.getRevision(),
    tracks:s.transport.importBatch?s.tracks:undefined,
    blocked:!!(s.historyBusy||s.transport.isPlaying||s.transport.isRecording||s.globalLocked||s.tempoDetectionTarget||
      s.isProjectLoading||s.projectTabBusy||s.isPreparingToRecord||s.tempoMarkers.length)
  })))
  const key=useMemo(()=>batch&&tracks&&!otherTiming?importSourceKey(tracks,batch):undefined,[tracks,batch,otherTiming])
  const started=useRef<{batch:string[];key:string}|null>(null)
  const [result,publish]=useState<{batch:string[];review:TempoReview}>()
  const [applied,remember]=useState<{revision:number;activation:number;review:TempoReview}>()
  const review=result?.batch===batch&&key?result?.review:undefined
  const active=applied&&applied.activation===getProjectActivation()&&
    revision===applied.revision?applied.review:undefined

  async function accept(bpm:number,report?:TempoReview,manual=false) {
    const s=current()
    if(blocked||s.transport.importBatch!==batch||commandManager.isBusy()||s.transport.isPlaying||s.transport.isRecording) return
    if(batch && (hasTiming(s)||!key||key!==importSourceKey(s.tracks,batch)))return
    if(!batch&&(!applied||applied.revision!==commandManager.getRevision()))return
    const activation=getProjectActivation()
    await current().setTempo(bpm,manual?'manual':'detected')
    if(activation!==getProjectActivation())return
    if(report && current().transport.tempoIntent==='detected'){
      remember({review:{...report,applied:bpm},revision:commandManager.getRevision(),activation:getProjectActivation()})
    }
  }

  useEffect(()=>{
    if(!batch){started.current=null;publish(undefined);return}
    if(key===undefined || tempoPolicy()==='off' || (started.current?.batch===batch&&started.current.key!==key)){
      // Retire transient work only. Never publish a replacement source's tempo.
      if(current().transport.importBatch===batch)
        useDAWStore.setState(s=>({transport:{...s.transport,importBatch:undefined}}))
      return
    }
    // Audition and transport activity suspend review without rescanning completed sources.
    if(!key||blocked||review?.done) return
    started.current={batch,key}
    const activation=getProjectActivation()
    const clips=current().tracks.flatMap(t=>t.clips.map(clip=>({track:t.id,clip})))
    const ready=clips.filter(({clip})=>clip.importStatus==='ready'&&clip.duration>=3)
    if(!clips.some(({clip})=>clip.importStatus==='ready'))return
    let stale=false,request=''
    function valid() {
      const s=current()
      return !stale && activation===getProjectActivation() && s.transport.importBatch===batch &&
        !hasTiming(s) && importSourceKey(s.tracks,batch!)===key && !s.tempoDetectionTarget && !s.transport.isPlaying && !s.transport.isRecording &&
        !s.isProjectLoading && !s.projectTabBusy && !s.isPreparingToRecord && !s.tempoMarkers.length &&
        !s.globalLocked && s.transport.tempoIntent==='unset' && s.transport.tempo===120
    }
    async function analyze(ids:string[]){
      const sources:PulseEvidence[]=[]
      let partial=clips.some(({clip})=>clip.importStatus==='failed')
      for(const [i,{track,clip}] of ready.entries()){
        if(!valid()) return
        publish({batch:ids,review:{completed:i,total:ready.length,done:false,sources:[]}})
        request=crypto.randomUUID()
        try {
          const data=await nativeBridge.analyzeClipTempo(track,clip.id,0,-1,clipSourceDescriptor(clip),request)
          if(!valid()) return
          if(data.error&&!data.abstained) partial=true
          if(!data.error&&data.bpm>0) sources.push({id:clip.id,name:clip.name,bpm:refinePulse(roundBpm(data.bpm),data.attacks??[]),strength:data.confidence,
            sections:data.segments?.map(s=>s.rawBpm??s.bpm)??[],varied:(data.tempoSpreadBpm??0)/data.bpm>=.04,rival:data.rival})
        } catch {partial=true}
        finally {request=''}
      }
      if(!valid()) return
      const final={sources,completed:ready.length,total:ready.length,done:true,incomplete:partial}
      const decision=decideTempo(sources)
      publish({batch:ids,review:final})
      if(decision?.safe&&!partial&&tempoPolicy()==='auto'&&!document.hidden&&
        !document.activeElement?.matches('input,textarea,[contenteditable]')) accept(decision.bpm,final)
    }
    const timer=setTimeout(()=>void analyze(batch),450)
    return ()=>{
      stale=true
      clearTimeout(timer)
      if(request) void nativeBridge.cancelClipTempoAnalysis(request).catch(()=>{})
    }
  },[batch,key,blocked,!!review?.done])

  const display=batch?review:active
  if(!display) return null
  return <div hidden={blocked} className="shrink-0"><ImportTempoNotice tap={bpm=>void accept(bpm,undefined,true)} review={display} disabled={blocked}
    accept={bpm=>accept(bpm)} undo={()=>{
      if(applied && applied.activation===getProjectActivation() &&
         commandManager.getRevision()===applied.revision && !commandManager.isBusy()) current().undo()
      remember(undefined)
    }}
    dismiss={()=>{remember(undefined);if(batch) void current().setTempo(current().transport.tempo,'keep')}}
    listen={id=>{
      const t=current().tracks.find(track=>track.clips.some(c=>c.id===id))
      if(t)current().openTempoDetection(t.id,id)
    }}/></div>
}
