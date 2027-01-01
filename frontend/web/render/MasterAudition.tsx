import {useEffect,useRef,useState} from 'react'
import {loadMixer} from '../host'
import type {Snapshot} from '../library'
import {PreviewOutput} from '../live/previewOutput'
import {RATE,type Sound} from '../session'

// Keep both sides on one audio clock. A style change replaces the processed
// loop at the current offset, with a short fade to avoid a step at the join.
export class MasterAudition {
  readonly output:PreviewOutput
  private context?:AudioContext
  private start=0
  private active?:{node:AudioBufferSourceNode;gain:GainNode}
  private original?:{node:AudioBufferSourceNode;gain:GainNode}
  private weights=[1,1]
  private job?:Worker
  private request=0
  private dry=false
  private matched=true
  constructor(private readonly failed:()=>void){this.output=new PreviewOutput(failed)}
  async begin(){this.context=await this.output.resume();return !!this.context}
  close(){this.request++;this.job?.terminate();this.output.close()}
  compare(dry:boolean,matched:boolean){
    this.dry=dry;this.matched=matched
    if(!this.context||!this.active||!this.original)return
    const time=Math.max(this.start,this.context.currentTime)
    for(const [i,voice] of [this.original,this.active].entries()){
      const parameter=voice.gain.gain
      parameter.cancelScheduledValues(time)
      parameter.setTargetAtTime((i===0)===dry?(matched?this.weights[i]:1):0,time,.006)
    }
  }
  async update(snapshot:Snapshot,original:Snapshot,cursor:number,done:()=>void){
    this.job?.terminate()
    const version=++this.request
    const wasm=await loadMixer()
    if(version!==this.request||!this.context)return
    const job=this.job=new Worker(new URL('./audition.worker.ts',import.meta.url),{type:'module'})
    job.onerror=job.onmessageerror=()=>{if(version===this.request)this.failed()}
    job.onmessage=({data})=>{
      if(version!==this.request||!this.context)return
      job.terminate()
      if(data.error){this.failed();return}
      try {
        const ctx=this.context,time=ctx.currentTime+.03
        if(!this.original)this.start=time
        function voice(sound:Sound,start:number){
          const buffer=ctx.createBuffer(2,sound[0].length,RATE)
          sound.forEach((pcm,i)=>buffer.getChannelData(i).set(pcm))
          const node=ctx.createBufferSource(),gain=ctx.createGain()
          gain.gain.value=0
          node.loop=true;node.buffer=buffer;node.connect(gain).connect(ctx.destination)
          node.start(time,(time-start)%buffer.duration)
          return {node,gain}
        }
        if(this.active){
          const p=this.active.gain.gain
          p.cancelScheduledValues(time)
          p.setTargetAtTime(0,time,.006)
          this.active.node.stop(time+.06)
        }
        if(!this.original)this.original=voice(data.dry,this.start)
        this.active=voice(data.wet,this.start)
        this.weights=data.weights
        this.compare(this.dry,this.matched)
        done()
      } catch {
        // A low-memory device can reject a buffer or node after creating
        // the first voice. Retire this owner and both voices together.
        if(version===this.request)this.failed()
      }
    }
    // Version reviews may have different audio behind identical source IDs.
    job.postMessage({wasm,doc:snapshot.doc,original:original.doc,media:snapshot.media,
      originalMedia:original.media===snapshot.media?undefined:original.media,cursor})
  }
}

export function ComparePass({state,original,cursor,stopOther,versions=false}:{state:Snapshot;original:Snapshot;cursor:number;stopOther:()=>void;versions?:boolean}){
  const [playing,start]=useState(false),[dry,compare]=useState(false),[matched,match]=useState(true)
  const [opening,wait]=useState(false)
  const [message,report]=useState('')
  const owner=useRef<MasterAudition|null>(null)
  function stop(){owner.current?.close();owner.current=null;wait(false);start(false);report('')}
  function failed(){stop();report('Preview stopped. Check the output and available audio.')}
  async function play(){
    if(owner.current)return
    stopOther()
    wait(true)
    let instance:MasterAudition|null=null
    const fail=()=>{if(owner.current===instance)failed()}
    try{
      instance=owner.current=new MasterAudition(fail)
      const ready=await instance.begin()
      if(owner.current!==instance)return
      wait(false)
      if(ready)start(true)
      else failed()
    }catch{fail()}
  }
  useEffect(()=>{
    const hide=()=>{if(document.hidden)stop()}
    document.addEventListener('visibilitychange',hide)
    return ()=>{owner.current?.close();owner.current=null;document.removeEventListener('visibilitychange',hide)}
  },[])
  useEffect(()=>{
    if(!playing||!owner.current)return
    report('Preparing loop…')
    const active=owner.current
    const timer=setTimeout(()=>void active.update(state,original,cursor,()=>report(''))
      .catch(()=>{if(active===owner.current)failed()}),120)
    return ()=>clearTimeout(timer)
  },[state,original,cursor,playing])
  useEffect(()=>owner.current?.compare(dry,matched),[dry,matched,playing])
  return <div className="master-audition grid grid-cols-2 gap-1 bg-neutral-900 py-1">
    <button className="action secondary" onClick={playing||opening?stop:play}>{opening?'Cancel preview':playing?'Stop loop':'Play loop'}</button>
    <button className="action secondary aria-pressed:bg-sky-800" aria-pressed={dry} onClick={()=>compare(!dry)}>{versions?'Hear current':'Original'}</button>
    {versions&&<span className="col-span-2 text-xs" role="status">{dry?'Current arrangement':'Saved arrangement'}</span>}
    <label className="col-span-2 flex min-h-8 items-center gap-2 text-xs">
      <input type="checkbox" checked={matched} onChange={e=>match(e.target.checked)}/> Match level · RMS
      <span role="status">{message}</span>
    </label>
  </div>
}
