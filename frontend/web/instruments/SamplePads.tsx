import {useEffect,useRef,useState} from 'react'
import type {Snapshot} from '../library'
import {RelinkSamples} from './RelinkSamples'
import {LoopMarkers} from './LoopMarkers'
import {SampleKeys} from './SampleKeys'
import {repairPad} from './sampleInput'
import {SceneQueue} from './SceneQueue'
import {insertSequence,type Launch} from './sceneSequence'
import {PreviewOutput} from '../live/previewOutput'
import {chromatic,importPad,slicePads,type CapturePad} from './padSources'
import {insertKit,readKit,writeKit,type PadKit} from './padExchange'
import {RATE,clock,type Source} from '../session'
import {emptyBank,hits,insertScene,scene,sources,type Pad} from './padBank'

const field='h-11 w-full min-w-0 rounded border border-neutral-600 bg-neutral-900 px-2'
export function SamplePads({state,start,commit,record,decode,download}:{
  download:(file:Blob,name:string)=>void|Promise<void>
  record:(pad:CapturePad)=>void
  decode:(file:File,signal:AbortSignal)=>Promise<Source>
  state:Snapshot;start:number;commit:(s:Snapshot,ids?:string[],reason?:string)=>Promise<void>
}){
  const [bank,set]=useState(state.doc.pads??emptyBank)
  const [index,select]=useState(0)
  const [cycles,count]=useState(2)
  const [threshold,level]=useState('-28')
  const [gap,space]=useState('100')
  const [error,warn]=useState('')
  const [saving,save]=useState(false)
  const [playing,play]=useState(false)
  const [review,show]=useState<PadKit>()
  const pending=useRef<AbortController|undefined>(undefined)
  const clips=sources(state.doc)
  const current=bank[index]
  const group=scene(bank,index)
  function stop(){pending.current?.abort();pending.current=undefined;play(false)}
  useEffect(()=>{
    const hidden=()=>{if(document.hidden)stop()}
    document.addEventListener('visibilitychange',hidden)
    return ()=>{document.removeEventListener('visibilitychange',hidden);pending.current?.abort()}
  },[])
  function change(p:Pad|null){stop();warn('');set(bank.map((v,i)=>i===index?p:v))}
  async function exchange(action:'save'|'accept'|File){
    stop()
    warn('')
    const ctrl=pending.current=new AbortController()
    save(true)
    try{
      if(action==='save'){
        const blob=await writeKit(state,bank,ctrl.signal)
        ctrl.signal.throwIfAborted()
        await download(blob,'OpenStudio-Pads.zip')
      }else if(action==='accept'&&review){
        await commit(insertKit(state,review),undefined,'Import pad kit')
      }else if(typeof action!=='string'){
        const parsed=await readKit(action,ctrl.signal)
        ctrl.signal.throwIfAborted()
        show(parsed)
      }
    }catch(e){
      if(!ctrl.signal.aborted)warn(e instanceof Error?e.message:'Cannot transfer this kit.')
    }finally{save(false)}
  }
  async function add(file?:File) {
    stop()
    warn('')
    const ctrl=pending.current=new AbortController()
    save(true)
    try {
      const pad={bank,index}
      const next=file ? importPad(state,await decode(file,ctrl.signal),pad)
        :await slicePads(state,pad,+threshold,+gap,ctrl.signal)
      ctrl.signal.throwIfAborted()
      await commit(next,undefined,file?'import sample to pad':'slice sample to pads')
    } catch(e) {
      if(!ctrl.signal.aborted) warn(e instanceof Error?e.message:'Could not assign the sample.')
    } finally {save(false)}
  }
  async function arrange(steps:Launch[],crossfade:boolean,live=false) {
    stop()
    warn('')
    const ctrl=pending.current=new AbortController()
    save(true)
    try {
      const {doc,media,ids}=await insertSequence(state,bank,start,steps,ctrl.signal,crossfade)
      ctrl.signal.throwIfAborted()
      await commit({doc,media},ids,live?'record scene launches':'insert scene sequence')
    } catch(e) {
      if(!ctrl.signal.aborted) warn(e instanceof Error?e.message:'Could not insert the scene sequence.')
    } finally { save(false) }
  }
  async function run(pads:Pad[],action:'play'|'save'|'insert'='play'){
    stop()
    warn('')
    const ctrl=pending.current=new AbortController()
    const signal=ctrl.signal
    const interrupted=()=>{if(!signal.aborted){stop();warn('Output changed. Restart the preview.')}}
    save(action!=='play')
    try{
      if(action==='save'){
        await commit({...state,doc:{...state.doc,pads:bank}})
        return
      }
      if(action==='insert'){
        const parts=await hits(state,pads,signal)
        signal.throwIfAborted()
        const {doc,media,ids}=insertScene(state,bank,parts,start,cycles)
        await commit({doc,media},ids)
        return
      }
      play(true)
      const output=new PreviewOutput(interrupted)
      signal.addEventListener('abort',()=>output.close(),{once:true})
      const [context,parts]=await Promise.all([output.resume(),hits(state,pads,signal)])
      if(signal.aborted||!context||!output.active()) return
      const gain=context.createGain()
      gain.gain.value=.7/parts.length
      gain.connect(context.destination)
      let remaining=parts.length
      const voices=parts.map(({sound,loop,loopStart})=>{
        const buffer=context.createBuffer(sound.length,sound[0].length,RATE)
        sound.forEach((plane,i)=>buffer.getChannelData(i).set(plane))
        const node=context.createBufferSource()
        node.buffer=buffer
        node.loop=loop
        if(loopStart) node.loopStart=loopStart/RATE
        node.connect(gain)
        node.onended=()=>{if(!signal.aborted&&!--remaining)stop()}
        return node
      })
      const at=context.currentTime+.025
      for(const source of voices) source.start(at)
    } catch(e){
      if(!signal.aborted){stop();warn(e instanceof Error?e.message:'Could not play these pads.')}
    } finally {if(action!=='play')save(false)}
  }
  if(review)return <fieldset className="grid gap-3 text-sm" disabled={saving} data-saving={saving}>
    <strong>Replace pad assignments?</strong>
    <p>{review.clips.length} samples on one new muted track. The current tracks stay in place. This replaces all pad settings, including unsaved changes.</p>
    <ul>{review.bank.map((p,i)=>p&&<li key={i}>Pad {i+1} · {p.shift} st · {Math.round(p.gain*100)}%{p.loop?' · loop':''}</li>)}</ul>
    {error&&<p role="alert">{error}</p>}
    <button className="action primary" onClick={()=>void exchange('accept')}>Import pad kit</button>
    <button className="action secondary" onClick={()=>{show(undefined);warn('')}}>Keep current pads</button>
  </fieldset>
  return <fieldset className="grid min-w-0 gap-3 text-sm" disabled={saving} data-saving={saving}>
    <p>Each row is a scene. Tap an assigned pad to hear it. Start with a recorded or imported clip. Pads follow clip fades and gain before track effects. Reassign a pad or choose Unassigned and save before trimming or splitting its source.</p>
    <div className="grid grid-cols-4 gap-1.5">
      {bank.map((pad,i)=>{
        const src=clips.find(c=>c.id===pad?.id)
        return <button key={i} aria-pressed={index===i} aria-label={'Pad '+(i+1)} className={'min-h-14 min-w-0 rounded border p-1 text-xs '+(i===index?'border-sky-300 bg-sky-900':pad?'border-sky-900 bg-slate-800':'border-neutral-700 bg-neutral-900')}
          onClick={()=>{select(i);warn('');if(pad) void run([pad]);else stop()}}>
          {i+1}{pad?.loop?' ↻':''}<span className="block truncate">{pad?src?.name??'Missing':'+'}</span>
        </button>
      })}
    </div>
    <label>Sample for pad {index+1}
      <select className={field} value={current?.id??''} onChange={e=>{
        const id=e.target.value
        if(!id) change(null)
        else if(current && !clips.some(c=>c.id===current.id)) {
          const source=clips.find(c=>c.id===id)
          if(!source) return
          const next=repairPad(current,source)
          change(next)
          if(current.cycle && !next.cycle) warn('The replacement is shorter than the loop. Check new loop markers before saving.')
        }
        else change({id,shift:0,loop:false,gain:1})
      }}>
        <option value="">Unassigned</option>
        {current&&!clips.some(c=>c.id===current.id)&&<option disabled value={current.id}>Missing clip</option>}
        {clips.map((c,i)=><option key={c.id} value={c.id}>{i+1} · {c.name} · {clock(c.start)}</option>)}
      </select>
    </label>
    {current&&<RelinkSamples state={state} bank={bank} index={index} stop={stop} decode={decode}
      commit={next=>commit(next,undefined,'relink sample pads')}/>}
    <details>
      <summary className="min-h-11 cursor-pointer">Record or import to pad {index+1}</summary>
      <p>Use a file or the current input for up to 30 seconds. This replaces the pad assignment and saves the bank with a new muted source track. Recording starts at the playhead. Use Stop recording when ready.</p>
      <button className="choice" onClick={()=>{stop();record({bank,index})}}>Record to pad {index+1}</button>
      <label className="block py-2">Import sample to pad {index+1}
        <input className="block min-h-11 w-full min-w-0" type="file" accept="audio/*,.wav" onChange={e=>{
          const file=e.target.files?.[0]
          e.target.value=''
          if(file) void add(file)
        }}/>
      </label>
    </details>
    {current&&<>
      <details>
        <summary className="min-h-11 cursor-pointer">Slice or map this sample</summary>
        <p>Auto-slice puts the first slice here and fills empty pads in order. All slices share a new muted lane. Other assignments stay intact.</p>
        <label>Threshold (dBFS)<input className={field} type="number" min="-72" max="0" value={threshold} onChange={e=>level(e.target.value)}/></label>
        <label>Minimum gap (ms)<input className={field} type="number" min="10" max="1000" value={gap} onChange={e=>space(e.target.value)}/></label>
        <button className="choice" disabled={!threshold||!gap} onClick={()=>void add()}>Auto-slice to pads</button>
        <p className="mt-3">With one sample assigned, fill all 16 pads in semitone steps from −8 to +7. Pad 9 plays the original pitch. Save the bank to keep it.</p>
        <button className="choice" disabled={bank.filter(Boolean).length!==1} onClick={()=>{
          stop();warn('');set(chromatic(bank,index))
        }}>Map chromatic pads</button>
      </details>
      <SampleKeys state={state} stop={stop} key={index+'-'+current.id} bank={bank} index={index} change={change}
        trigger={(p,insert)=>void run([p],insert?'insert':'play')}/>
      <label>Pitch · {current.shift} semitones<input type="range" min={-12} max={12} value={current.shift} className="block h-10 w-full"
        onChange={e=>change({...current,shift:+e.target.value})}/></label>
      <label>Level · {Math.round(100*current.gain)}%<input type="range" min={0} max={100} value={Math.round(100*current.gain)} className="block h-10 w-full"
        onChange={e=>change({...current,gain:+e.target.value/100})}/></label>
      <label className="flex min-h-11 items-center gap-2"><input type="checkbox" checked={current.loop} onChange={e=>change({...current,loop:e.target.checked})}/> Loop this pad</label>
      {(current.loop||current.cycle)&&<LoopMarkers pad={current} length={clips.find(c=>c.id===current.id)?.length??0} change={change}/>}
    </>}
    <SceneQueue state={state} bank={bank} start={start} stop={stop} insert={(steps,fade,live)=>void arrange(steps,fade,live)}/>
    <p>Scene {Math.floor(index/4)+1} · {group.length} pads. Pitch changes playback speed. Each loop repeats at its own length.</p>
    <div className="flex flex-wrap gap-2">
      <button className="action secondary" disabled={!group.length} onClick={()=>void run(group)}>Play scene</button>
      <button className="action secondary" disabled={!playing} onClick={stop}>Stop pads</button>
    </div>
    {group.some(p=>p.loop)&&<label>Loop cycles to insert<select className={field} value={cycles} onChange={e=>count(+e.target.value)}>
      {Array.from({length:16},(_,i)=><option key={i}>{i+1}</option>)}
    </select></label>}
    <details>
      <summary className="min-h-11 cursor-pointer">Transfer a pad kit</summary>
      <p>The full assigned clips travel with pad settings, including audio after a loop end. The ZIP includes audio on muted tracks. Check the samples before sharing. Up to 64 MiB of audio.</p>
      <button className="choice" disabled={!bank.some(Boolean)} onClick={()=>void exchange('save')}>Export pad kit · ZIP</button>
      <label className="block py-2">Open pad kit
        <input className="block min-h-11 w-full min-w-0" type="file" accept=".zip" onChange={e=>{
          const file=e.target.files?.[0]
          e.target.value=''
          if(file)void exchange(file)
        }}/>
      </label>
    </details>
    <p>Insert at {clock(start)} on separate new tracks. Original clips stay in place. Save as a project template to reuse this kit.</p>
    {error && <p className="text-amber-300" role="alert">{error}</p>}
    <button className="action primary" disabled={!group.length} onClick={()=>void run(group,'insert')}>Insert scene</button>
    <button className="action secondary" onClick={()=>void run([],'save')}>Save pad bank</button>
  </fieldset>
}
