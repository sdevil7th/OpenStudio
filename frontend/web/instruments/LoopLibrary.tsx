import { useEffect,useRef,useState } from 'react'
import { RATE, readFrames, uid } from '../session'
import { PreviewOutput } from '../live/previewOutput'
import { tempoAtPosition } from '../metronome/tempoMap'
import type { ArrangementContext } from './arrange'
import { arrangeLoops, keyIndex, keyNames, sections, tags, type Loop } from './loopIdeas'

interface Props {context:ArrangementContext;back():void}
const field='block min-h-11 w-full min-w-0 rounded border border-neutral-700 bg-neutral-950 px-2'
function Key({name,value,change}:{name:string;value:number;change(value:number):void}) {
  return <select className={field} aria-label={name} value={value} onChange={e=>change(Number(e.target.value))}>
    <option value={-1}>Keep pitch</option>
    {keyNames.map((name,i)=><option key={name} value={i}>{name}</option>)}
  </select>
}

export function LoopLibrary({context,back}:Props) {
  const {doc}=context.state
  const [files,setFiles]=useState<Loop[]>([])
  const [query,search]=useState('')
  const [target,key]=useState(()=>keyIndex(doc.key))
  const [busy,report]=useState('')
  const [saving,save]=useState(false)
  const [error,warn]=useState('')
  const job=useRef<AbortController|null>(null)
  const selected=files.filter(item=>item.section>=0)
  const matches=files.filter(item=>item.section<0 &&
    [item.file.name,item.bpm,keyNames[item.key]].join(' ').toLowerCase().includes(query.trim().toLowerCase()))
  function change(id:string,patch:Partial<Loop>){
    warn('')
    setFiles(previous=>previous.map(item=>item.id===id?{...item,...patch}:item))
  }
  useEffect(()=>{
    const stop=()=>job.current?.abort()
    const hide=()=>{if(document.hidden) stop()}
    document.addEventListener('visibilitychange',hide)
    navigator.mediaDevices?.addEventListener('devicechange',stop)
    return ()=>{
      document.removeEventListener('visibilitychange',hide)
      navigator.mediaDevices?.removeEventListener('devicechange',stop)
      stop()
    }
  },[])
  async function run(preview:boolean) {
    if(job.current) return
    const owner=job.current=new AbortController()
    const {signal}=owner
    let output:PreviewOutput|undefined
    warn('')
    try {
      report('Preparing loops…')
      if(preview) output=new PreviewOutput(()=>owner.abort())
      const ctx=await output?.resume()
      if(preview && !ctx) return
      const {snapshot,selected:ids}=await arrangeLoops(context,selected,target,signal,report)
      signal.throwIfAborted()
      if(!ctx) {
        save(true)
        report('Saving loops…')
        await context.commit(snapshot,ids[0])
        return
      }
      const clips=snapshot.doc.tracks.flatMap(t=>t.clips).filter(c=>ids.includes(c.id))
      const starts=[...new Set(clips.map(c=>c.start))]
      const players:{player:AudioBufferSourceNode;delay:number}[]=[]
      let duration=0
      for(const start of starts) {
        let span=0
        const layer=clips.filter(c=>c.start===start)
        for(const clip of layer) {
          signal.throwIfAborted()
          const count=Math.min(clip.length,RATE*8)
          const planes=await readFrames(snapshot.media.get(clip.asset)!,0,count)
          signal.throwIfAborted()
          const buffer=ctx.createBuffer(planes.length,count,RATE)
          const level=.35/layer.length
          for(const [c,plane] of planes.entries()) {
            const out=buffer.getChannelData(c)
            for(let i=0;i<count;i++) out[i]=Math.max(-1,Math.min(1,plane[i]))*level*Math.min(1,i/240,(count-i-1)/240)
          }
          const player=ctx.createBufferSource()
          player.buffer=buffer
          player.connect(ctx.destination)
          players.push({player,delay:duration})
          span=Math.max(span,count/RATE)
        }
        duration+=span
      }
      if(!output?.active() || signal.aborted) return
      report('Previewing chosen loops…')
      await new Promise<void>(resolve=>{
        signal.addEventListener('abort',()=>resolve(),{once:true})
        const zero=ctx.currentTime+.05
        let left=players.length
        for(const {player,delay} of players){
          player.onended=()=>{if(--left===0)resolve()}
          player.start(zero+delay)
        }
      })
    }catch(error){
      if(!signal.aborted) warn(error instanceof Error?error.message:'Could not prepare those loops.')
    }finally{
      output?.close()
      job.current=null
      save(false)
      report('')
    }
  }
  return <div className="grid min-w-0 gap-2 text-sm" data-saving={saving}>
    <fieldset className="grid min-w-0 gap-3" disabled={!!busy}>
      <button className="text-choice justify-self-start" onClick={back}>← Starter sounds</button>
      <h3 className="font-semibold">My loop combinations</h3>
      <p className="text-xs text-neutral-300">Choose local WAVs up to 30 seconds each. Only selected loops enter the project. Leaving this panel clears the list.</p>
      <label className="action secondary relative focus-within:outline-2">Choose WAV loops
        <input type="file" multiple accept=".wav,audio/wav" aria-label="Choose WAV loops" className="absolute inset-0 w-full cursor-pointer opacity-0"
          onChange={e=>{
            const incoming=Array.from(e.target.files??[])
            e.target.value=''
            if(incoming.length+files.length>128){warn('Keep up to 128 WAVs in this list.');return}
            warn('')
            setFiles([...files,...incoming.map(file=>({id:uid(),file,section:-1,...tags(file.name)}))])
          }}/>
      </label>
      {files.length>0 && <>
        <input type="search" className={field} placeholder="Search WAV names, BPM or key" aria-label="Search my loops" value={query}
          onChange={e=>search(e.target.value)}/>
        <div className="max-h-36 overflow-y-auto">
          {matches.map(item=><button className="text-choice w-full" disabled={selected.length>=8} key={item.id}
            onClick={()=>change(item.id,{section:0})}><span className="min-w-0 truncate">+ {item.file.name}</span></button>)}
          {!matches.length&&<p className="text-xs text-neutral-400">No more matching files.</p>}
        </div>
        <label>Target key · {tempoAtPosition(doc,context.frame)} BPM at playhead
          <Key name="Target loop key" value={target} change={key}/>
        </label>
        <p className="text-xs text-neutral-300">Check tags inferred from filenames. Blank BPM keeps original timing. Set a key to transpose within the same mode. Layers start together in each section. The longest layer sets the next start.</p>
        {selected.map((item,i)=><div key={item.id} className="grid min-w-0 gap-2 rounded bg-neutral-950 p-2">
          <p className="truncate">{item.file.name}</p>
          <div className="grid grid-cols-2 gap-2">
            <label>Section<select aria-label={'Loop '+(i+1)+' section'} className={field} value={item.section}
              onChange={e=>change(item.id,{section:Number(e.target.value)})}>
              {sections.map((name,n)=><option value={n} key={name}>{name}</option>)}
            </select></label>
            <label>Source BPM<input type="number" min="10" max="300" step=".1" className={field} aria-label={'Loop '+(i+1)+' tempo'} value={item.bpm}
              onChange={e=>change(item.id,{bpm:e.target.value})}/></label>
            <Key name={'Loop '+(i+1)+' key'} value={item.key} change={key=>change(item.id,{key})}/>
            <button className="text-choice" onClick={()=>change(item.id,{section:-1})}>Remove</button>
          </div>
        </div>)}
        {!!selected.length && <p className="text-xs text-neutral-300">Preview the first eight seconds of each section. Insert full loops on editable tracks with muted originals for changed sounds.</p>}
      </>}
    </fieldset>
    {!!selected.length && !busy && <div className="flex flex-wrap gap-2">
      <button className="action secondary" onClick={()=>void run(true)}>Preview sections</button>
      <button className="action primary" onClick={()=>void run(false)}>Insert {selected.length} {selected.length===1?'loop':'loops'}</button>
    </div>}
    {busy && <p role="status">{busy}</p>}
    {busy && !saving && <button className="action secondary" onClick={()=>job.current?.abort()}>Stop loop preview</button>}
    {error && <p role="alert">{error}</p>}
  </div>
}
