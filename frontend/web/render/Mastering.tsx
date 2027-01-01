import {ComparePass} from './MasterAudition'
import {useEffect,useRef,useState,useMemo} from 'react'
import {AppliedStrips,FinishPanel,MixReview,type FinishRangeProps} from '../../src/components/FinishPanel'
import {preset,type Finish} from '../../src/utils/masterFinish'
import {proposal,suggest,type Suggestion} from '../../src/utils/mixProposal'
import {withoutStrip} from '../../src/utils/assistedStrip'
import {beforeBalance} from '../mixSnapshots'
import {planBalance} from '../mixBalance'
import {loadMixer} from '../host'
import type {Snapshot} from '../library'
import {PreviewOutput} from '../live/previewOutput'
import {clock,RATE,type Sound} from '../session'
import type {MasterResult} from './master'
import {defaultTone,masters,toneMatch,type MasterStyle,type Tone} from './tone'
import {framesOf,readFrames,type Source} from '../session'

function PortableRange({onValueChange,...rest}:FinishRangeProps){
  return <input type="range" {...rest} onChange={e=>onValueChange(e.currentTarget.valueAsNumber)}/>
}
export function Mastering({state,cursor,save,apply,decode}:{apply:(doc:Snapshot['doc'])=>Promise<void>;decode:(f:File,s:AbortSignal)=>Promise<Source>;state:Snapshot;cursor:number;save:(b:Blob,n:string)=>void|Promise<void>}) {
  const [draft,setDraft]=useState<Tone>({...state.doc.tone??{...defaultTone,style:'Neutral',finish:preset()},bypass:false})
  const [tail,extend]=useState(2)
  const [goal,target]=useState(-14),[ceiling,limit]=useState(-1)
  const [rows,change]=useState<Suggestion[]>([])
  const [analysisDoc,remember]=useState<Snapshot['doc']>()
  const stale=rows.length>0&&analysisDoc!==state.doc
  const {style,amount,low,high,finish}=draft
  function edit(p:Partial<Tone>){reset();setDraft({...draft,...p})}
  function profile(value:Finish){reset();setDraft({...defaultTone,style:'Neutral',finish:value})}
  function proposed(){
    if(!rows.length||stale) return state.doc
    const byId=new Map(rows.map((row,i)=>[row.id,i]))
    return {...state.doc,tracks:state.doc.tracks.map(t=>{
      const i=byId.get(t.id)
      if(i===undefined||rows[i].pin)return t
      const {db,pan,changed,assistedMix}=proposal(rows[i],finish?.style==='Clarity',i)
      if(!changed) return t
      return {...t,volume:db===rows[i].db?t.volume:Math.min(1,10**(db/20)),pan,assistedMix}
    })}
  }
  const audition=useMemo(()=>({doc:{...proposed(),tone:draft},media:state.media}),[draft,rows,state])
  async function remove(id:string){
    if(saving)return
    reset();writing(true)
    try{
      const tracks=state.doc.tracks.map(t=>t.id===id&&t.assistedMix?.strip?
        {...t,assistedMix:withoutStrip(t.assistedMix)}:t)
      await apply({...state.doc,tracks})
    }catch(e){warn(e instanceof Error?e.message:'Could not remove the channel strip.')}
    finally{writing(false)}
  }
  async function install(next?:Tone,includeBalance=!!next) {
    if(stale)return
    reset();writing(true)
    try{
      const updated=includeBalance?proposed():state.doc
      const changed=updated.tracks.some((track,i)=>track!==state.doc.tracks[i])
      const saved=changed?beforeBalance(state.doc):state.doc
      await apply({...saved,tracks:updated.tracks,tone:next})
    }
    catch(e){warn(e instanceof Error?e.message:'Could not save the master.')}
    finally{writing(false)}
  }
  async function match(file:File){
    if(!result) return
    stop();writing(true)
    try{
      const source=await decode(file,new AbortController().signal)
      const ref=await readFrames(source,0,Math.min(12*RATE,framesOf(source)))
      const trims=toneMatch(result.dry,ref)
      if(finish)profile({...finish,...trims})
      else edit({style:'Neutral',...trims})
    } catch(e){warn(e instanceof Error?e.message:'Choose a readable audio reference.')}
    finally{writing(false)}
  }
  const [result,show]=useState<MasterResult>()
  const [progress,report]=useState<number>()
  const [saving,writing]=useState(false)
  const [error,warn]=useState('')
  const [playing,listen]=useState(false)
  const worker=useRef<Worker|undefined>(undefined)
  const player=useRef<PreviewOutput|undefined>(undefined)
  function stop(){player.current?.close();player.current=undefined;listen(false)}
  function cancel(){worker.current?.terminate();worker.current=undefined;report(undefined)}
  function reset(){cancel();stop();show(undefined);warn('')}
  useEffect(()=>{
    if(!stale)return
    reset()
    change([]);remember(undefined)
    warn('The mix changed. Analyze the tracks again.')
  },[stale])
  useEffect(()=>{
    const hide=()=>{if(document.hidden){stop();cancel()}}
    document.addEventListener('visibilitychange',hide)
    return ()=>{
      document.removeEventListener('visibilitychange',hide)
      worker.current?.terminate();worker.current=undefined
      player.current?.close();player.current=undefined
    }
  },[])
  async function render(){
    reset()
    report(0)
    try {
      const job=worker.current=new Worker(new URL('./master.worker.ts',import.meta.url),{type:'module'})
      job.onerror=job.onmessageerror=()=>{
        if(worker.current===job){cancel();warn('Render stopped. Check available memory.')}
      }
      job.onmessage=({data})=>{
        if(worker.current!==job) return
        if(data.progress!==undefined){report(data.progress);return}
        cancel()
        if(data.error) warn(data.error)
        else show(data.result)
      }
      const wasm=await loadMixer().catch(()=>undefined)
      if (worker.current!==job) return
      if(!wasm) throw Error()
      job.postMessage({state:{...state,doc:proposed()},style,amount,cursor,wasm,low,high,finish,delivery:finish?{goal:goal||undefined,ceiling,tail}:undefined})
    } catch {cancel();warn('Could not prepare the master. Check available memory.')}
  }
  async function preview(sound:Sound) {
    stop()
    const interrupt=()=>{stop();warn('Check your playback device.')}
    try {
      const output=player.current=new PreviewOutput(interrupt)
      listen(true)
      const ctx=await output.resume()
      if(!ctx || player.current!==output) return
      const audio=ctx.createBuffer(2,sound[0].length,RATE)
      sound.forEach((pcm,i)=>audio.getChannelData(i).set(pcm))
      const source=ctx.createBufferSource()
      source.buffer=audio
      source.connect(ctx.destination)
      source.onended=()=>{if(player.current===output)stop()}
      source.start()
    } catch {interrupt()}
  }
  async function download() {
    if(!result) return
    stop();writing(true)
    try {await save(result.file,'OpenStudio-master-'+(finish?.style??style)+'.wav')}
    catch {warn('Could not save the WAV. Check storage and try again.')}
    finally {writing(false)}
  }
  return <fieldset className="grid min-w-0 gap-3 text-sm" disabled={saving} data-saving={saving}>
    {progress===undefined&&!result&&<ComparePass state={audition} original={state} cursor={cursor} stopOther={stop}/>}
    <FinishPanel Range={PortableRange} value={finish} edit={profile}/>
    {!rows.length&&<AppliedStrips tracks={state.doc.tracks} remove={id=>void remove(id)}/>}
    <MixReview count={state.doc.tracks.length} rows={rows} change={items=>{reset();change(items)}} finish={finish} edit={profile}
      analyze={async signal=>{
        const measured=await planBalance(state,signal,true)
        signal.throwIfAborted()
        remember(state.doc)
        const byId=new Map(state.doc.tracks.map(t=>[t.id,t]))
        return measured.map(t=>{
          const track=byId.get(t.id)!
          return suggest({...t,db:20*Math.log10(t.before),previous:track.assistedMix,
            source:track.clips,pan:track.pan??0,ceiling:0})
        })
      }}/>
    <label>Classic master<select aria-label="Master preset" className="choice" value={finish?'':style} onChange={e=>{
      reset();setDraft({...defaultTone,style:e.target.value as MasterStyle})
    }}>
      <option disabled value="">Choose a legacy style</option>
      {Object.keys(masters).map(name=><option key={name}>{name}</option>)}
    </select></label>
    {!finish&&<><p>{masters[style].description}</p>
    {style!=='Neutral' && <label>Intensity · {amount}%<input type="range" min="0" max="100" className="block h-11 w-full"
      value={amount} onChange={e=>edit({amount:+e.target.value})}/></label>}
    <details>
      <summary className="text-choice">Master EQ · low {low} dB / high {high} dB</summary>
      {(['low','high'] as const).map(band=><label key={band}>{band==='low'?'Low shelf':'High shelf'} · {draft[band]} dB
        <input type="range" min="-6" max="6" className="block h-11 w-full" value={draft[band]} onChange={e=>edit({[band]:+e.target.value})}/>
      </label>)}
    </details></>}
    {rows.length>0&&<p>Original plays the saved mix. The separate WAV comparison uses the new balance for both sides. Apply saves both in one edit. {(state.doc.snapshots?.length??0)<8?'A mixer snapshot preserves the previous balance.':'All snapshot slots are full. Use Undo to restore the previous balance.'}</p>}
    <div className="flex flex-wrap gap-2">
      <button className="action primary grow" onClick={()=>void install(draft)}>Apply to mix</button>
      {rows.some((t,i)=>proposal(t,finish?.style==='Clarity',i).changed)&&<button className="action secondary" onClick={()=>void install(state.doc.tone,true)}>Apply balance only</button>}
      <button className="action secondary" onClick={()=>profile(preset())}>Reset</button>
      {state.doc.tone && <button className="action secondary" onClick={()=>void install()}>Remove mastering</button>}
    </div>
    <p>Apply updates playback and exports. Switch it on or off in the mixer. Check peak levels after applying.</p>
    {!!finish?.space&&<label>Mastered WAV tail<select className="choice" value={tail} onChange={e=>{reset();extend(+e.target.value)}}>
      {[0,1,2,4,6].map(n=><option key={n} value={n}>{n?n+' s · fade out':'Trim at end'}</option>)}
    </select></label>}
    {finish?<details>
      <summary className="text-choice">24-bit WAV · {goal?goal+' LUFS':'Peak only'} · {ceiling} dBTP</summary>
      <p className="text-xs text-neutral-400">Applies only to the separate 48 kHz WAV. The estimated true peak ceiling takes priority. Short or silent passages may have no loudness reading.</p>
      <label>Loudness goal<select className="choice" value={goal} onChange={e=>{reset();target(+e.target.value)}}>
        {[0,-10,-12,-14,-16,-18,-23].map(n=><option key={n} value={n}>{n?n+' LUFS':'Peak only'}</option>)}
      </select></label>
      <label>Peak ceiling<select className="choice" value={ceiling} onChange={e=>{reset();limit(+e.target.value)}}>
        {[-.5,-1,-1.5,-2,-3].map(n=><option key={n} value={n}>{n} dBTP</option>)}
      </select></label>
    </details>:<p>Prepare a separate 24-bit stereo WAV at 48 kHz with these settings. Only this file is normalized to −1 dBFS. Quiet sounds may get louder.</p>}
    {progress!==undefined?<><progress value={progress} max={1} aria-label="Master render" className="w-full"/>
      <button className="action secondary" onClick={cancel}>Cancel render</button></>:
      <button className="action secondary" onClick={()=>void render()}>Prepare master</button>}
    {result && <>
      <p>Gain {result.gainDb.toFixed(1)} dB · {result.measured?((result.measured.integrated?.toFixed(1)??"—")+" LUFS · estimated "+(result.measured.peakDb?.toFixed(2)??"—")+" dBTP"):"sample peak only"}. Preview starts at {clock(result.at)} and lasts up to 12 seconds.</p>
      {result.rms>0?<><p>Preview levels match by RMS. Preview attenuation does not affect the WAV.</p>
        <div className="grid grid-cols-2 gap-2">
          <button className="action secondary" onClick={()=>void preview(result.dry)}>Original mix</button>
          <button className="action secondary" onClick={()=>void preview(result.wet)}>Master preview</button>
        </div>
        <button className="action secondary" disabled={!playing} onClick={stop}>Stop preview</button>
      </>:<p>Silent preview window. Move the playhead to audible material and prepare again.</p>}
      <details><summary className="text-choice">Match a reference</summary>
        <p>Compare this original window with the first 12 seconds of a local file. Suggest two EQ trims up to ±6 dB. Prepare again to hear the changes. The file stays on this device.</p>
        <input className="my-3 w-full" aria-label="Master reference" type="file" accept="audio/*" onChange={e=>{
          const file=e.target.files?.[0];e.target.value='';if(file) void match(file)
        }}/>
      </details>
      <button className="action primary" onClick={()=>void download()}>Save mastered WAV</button>
    </>}
    {error && <p role="alert">{error}</p>}
  </fieldset>
}
