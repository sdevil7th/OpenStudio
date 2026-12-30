import { useLayoutEffect, useRef, useState } from 'react'
import { duckInput, type DuckResult, type KeyPreview } from './sidechain'
import { PreviewOutput } from './live/previewOutput'
import { RATE, type Media, type Session, type Track } from './session'
import type { Span } from './stream/range'

// Live keying runs before sends. Printed volume points are an independent,
// one-time alternative for ranges and hand editing.
export function Sidechain({doc,track,media,range,busy,patch}:{
  doc:Session;track:Track;media:Media;range?:Span;busy:boolean
  patch(change:Partial<Track>,reason:string):void
}) {
  const keys=doc.tracks.filter(t=>t!==track && t.clips.length)
  const [source,select]=useState(track.duck?.key??'')
  const key=keys.find(t=>t.id===source)
  const [threshold,sense]=useState(track.duck?.threshold??-30)
  const [depth,amount]=useState(track.duck?.depth??6)
  const [release,decay]=useState(track.duck?.release??300)
  const [highPass,cut]=useState(track.duck?.highPass)
  const [listening,listen]=useState(false)
  const output=useRef<PreviewOutput|null>(null)
  const playing=useRef<AudioBufferSourceNode|null>(null)
  const [limited,limit]=useState(false)
  const [result,show]=useState<DuckResult>()
  const [error,report]=useState('')
  const [working,wait]=useState(false)
  const job=useRef<Worker|null>(null)
  const issue=track.bypassAutomation?'Enable automation on this channel first.':
    track.automation?.length?'Volume automation already exists. Edit it below or undo the last change.':''
  function retire(){
    const node=playing.current
    if(node){
      playing.current=null
      node.onended=null
      node.disconnect()
      try{node.stop()}catch{/* The source may have failed to start. */}
    }
    output.current?.close(!!node)
    output.current=null
    job.current?.terminate()
    job.current=null
  }
  function cancel(){
    retire()
    listen(false)
    wait(false)
  }
  useLayoutEffect(()=>{
    cancel()
    report('')
    show(undefined)
    const hidden=()=>{if(document.hidden)cancel()}
    window.addEventListener('pagehide',cancel)
    document.addEventListener('visibilitychange',hidden)
    return ()=>{
      window.removeEventListener('pagehide',cancel)
      document.removeEventListener('visibilitychange',hidden)
      retire()
    }
  },[doc,media,range,busy,source,threshold,depth,release,limited,highPass])
  useLayoutEffect(()=>{
    if(!track.duck)return
    select(track.duck.key)
    sense(track.duck.threshold)
    amount(track.duck.depth)
    decay(track.duck.release)
    cut(track.duck.highPass)
    limit(false)
  },[track.duck])
  async function analyze(audition=false){
    if(!key || busy || job.current || (!audition && (issue || (limited && !range))))return
    report('')
    if(!audition)show(undefined)
    let worker:Worker|undefined
    try{
      const input=duckInput(doc,media,key,track,{threshold,depth,release,highPass},
        audition||limited?range:undefined,audition)
      worker=job.current=new Worker(new URL('./sidechain.worker.ts',import.meta.url),{type:'module'})
      wait(true)
      listen(audition)
      worker.onerror=worker.onmessageerror=()=>{
        if(job.current===worker){cancel();report('The analysis stopped. The volume lane is unchanged.')}
      }
      const device=audition?output.current=new PreviewOutput(()=>{
        cancel();report('Output changed. Restart the key preview.')
      }):undefined
      const ctx=await device?.resume()
      if(job.current!==worker)return
      worker.onmessage=({data}:MessageEvent<DuckResult|KeyPreview|{error:string}>)=>{
        if(job.current!==worker)return
        if('error' in data){cancel();report(data.error);return}
        if('points' in data){cancel();show(data);return}
        try{
          if(!ctx || !device?.active()){cancel();return}
          const source=playing.current=ctx.createBufferSource()
          source.buffer=ctx.createBuffer(2,data.left.length,RATE)
          source.buffer.getChannelData(0).set(data.left)
          source.buffer.getChannelData(1).set(data.right)
          source.connect(ctx.destination)
          source.onended=()=>{if(output.current===device)cancel()}
          source.start()
          worker?.terminate()
          job.current=null
        }catch{cancel();report('Cannot play the key. Check the selected output.')}
      }
      worker.postMessage({input,listen:audition})
    }catch(e){
      if(worker&&worker!==job.current)return
      cancel();report(e instanceof Error?e.message:'Choose another key track.')
    }
  }
  return <details onToggle={e=>{if(!e.currentTarget.open)cancel()}} className="my-2 rounded border border-neutral-700 px-2">
    <summary className="cursor-pointer py-3 font-medium" onClick={cancel}>Sidechain ducking</summary>
    <p className="break-words">Lower {track.name} when another track plays. The key follows its clips before effects and fader, even if its track is muted.</p>
    {track.duck&&<>
      <p role="status" className="break-words">{keys.find(t=>t.id===track.duck?.key)?
        'Live key · '+keys.find(t=>t.id===track.duck?.key)!.name:'Key unavailable · ducking paused'}</p>
      <button className="action secondary" disabled={busy} onClick={()=>patch({duck:undefined},'remove live ducking')}>Remove live ducking</button>
    </>}
      <fieldset className="min-w-0" disabled={working||busy}>
        <select aria-label="Sidechain key" value={key?.id??''} onChange={e=>select(e.currentTarget.value)}>
          <option value="">Choose key track…</option>
          {keys.map(t=><option value={t.id} key={t.id}>{doc.tracks.indexOf(t)+1} · {t.name}</option>)}
        </select>
        {!track.duck&&!issue&&(range||limited)&&<label><input type="checkbox" checked={limited} onChange={e=>limit(e.currentTarget.checked)}/>Time selection only</label>}
        {limited&&!track.duck&&!issue&&!range&&<p role="alert">Restore a time selection or clear this option to analyze the whole song.</p>}
        <label className="flex min-h-11 items-center gap-2"><input type="checkbox" checked={highPass!==undefined}
          onChange={e=>cut(e.currentTarget.checked?80:undefined)}/>Low cut on key</label>
        {highPass!==undefined&&<label>Low cut · {highPass} Hz<input type="range" aria-label="Key low cut frequency"
          min={20} max={500} step={1} value={highPass} onChange={e=>cut(+e.currentTarget.value)}/></label>}
        <label>Threshold · {threshold} dBFS<input type="range" aria-label="Sidechain threshold" min={-60} max={-3}
          value={threshold} onChange={e=>sense(+e.currentTarget.value)}/></label>
        <label>Reduce by {depth} dB<input type="range" aria-label="Ducking depth" min={1} max={24}
          value={depth} onChange={e=>amount(+e.currentTarget.value)}/></label>
        <label>Release · {release} ms<input type="range" aria-label="Ducking release" min={40} max={1500} step={10}
          value={release} onChange={e=>decay(+e.currentTarget.value)}/></label>
      </fieldset>
      <button className="action secondary" disabled={!key||busy||(working&&!listening)}
        onClick={()=>listening?cancel():void analyze(true)}>{listening?'Stop key preview':'Listen to key'}</button>
      <p>Up to 3 seconds from the first key clip{range?' in the selection':''}. Low cut filters the preview and detector. The track mix stays unchanged.</p>
      {(!limited||issue||track.duck)&&<button className="action primary" disabled={busy||working||!key}
        onClick={()=>key&&patch({duck:{key:key.id,threshold,depth,release,...(highPass?{highPass}:{})}},'live sidechain')}>
        {track.duck?'Update live ducking':'Enable live ducking'}
      </button>}
      {!track.duck&&(issue?<p role="status">{issue}</p>:<>
      <p>Or analyze up to 32 phrases once and write editable volume points.</p>
      {result?<div className="mb-2">
        <p role="status">{result.phrases} {result.phrases===1?'phrase':'phrases'} · {result.points.length} volume points</p>
        <button className="action primary" disabled={working||busy} onClick={()=>patch({automation:result.points},'sidechain ducking')}>Write ducking</button>
      </div>:<button className="action secondary" disabled={busy || listening || !key || (limited && !range)}
        onClick={()=>working?cancel():analyze()}>{working&&!listening?'Cancel analysis':'Analyze key track'}</button>}
      </>)}
      {error && <p role="alert">{error}</p>}
  </details>
}
