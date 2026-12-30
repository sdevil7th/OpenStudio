import {useEffect,useRef,useState,type ComponentType} from 'react'
import {checkFinish,preset,styles,type Finish,type FinishStyle} from '../utils/masterFinish'
import type {AssistedMix} from '../utils/assistedStrip'
import {channelAdvice,inputTrim,proposal,type Suggestion,type Role} from '../utils/mixProposal'

export interface FinishRangeProps {min:number;max:number;value:number;onValueChange:(n:number)=>void;className:string}
export function FinishPanel({value,edit,Range}:{value?:Finish;edit:(next:Finish)=>void;Range:ComponentType<FinishRangeProps>}){
  const slider=(key:'amount'|'low'|'mid'|'high'|'input'|'haze'|'space'|'hiss',name:string,max=100)=>
    value&&<label className="grid grid-cols-[5.5rem_1fr_3.5rem] items-center gap-2 text-xs">
      {name}
      <Range className="h-7 w-full min-w-0 pointer-coarse:h-11 accent-sky-500" min={max===100?0:-max} max={max}
        value={value[key]} onValueChange={n=>edit({...value,[key]:n})}/>
      <span className="text-right tabular-nums">{value[key]}{max===100?'%':' dB'}</span>
    </label>
  return <div className="grid min-w-0 gap-2">
    <div role="group" aria-label="Master styles" className="grid grid-cols-3 gap-1">
      {(Object.keys(styles) as FinishStyle[]).map(id=><button key={id} type="button"
        className="min-h-8 rounded border border-neutral-700 bg-neutral-800 px-1 text-xs hover:border-sky-500 aria-pressed:border-sky-400 aria-pressed:bg-sky-900 pointer-coarse:min-h-11"
        title={styles[id].description} aria-pressed={value?.style===id}
        onClick={()=>edit({...preset(id),amount:value?.amount??65,input:value?.input??0})}>{id}</button>)}
    </div>
    {value&&<>
      <div className="text-xs text-sky-200">{styles[value.style].description}</div>
      {slider('amount','Intensity')}
      <div className="grid grid-cols-3 gap-1">{['Light','Normal','Heavy'].map((name,i)=><button key={name} type="button"
        className="rounded py-1 text-xs text-neutral-300 hover:bg-neutral-700 aria-pressed:bg-neutral-700 pointer-coarse:min-h-11"
        aria-pressed={value.amount===[30,65,100][i]} onClick={()=>edit({...value,amount:[30,65,100][i]})}>{name}</button>)}</div>
      {value.style==='Fire'&&slider('haze','Haze')}
      {value.style==='Tape'&&slider('hiss','Hiss')}
      {(value.style==='Spiral'||value.style==='Cinematic')&&<>
        {slider('space','Space')}
        <p className="text-xs text-neutral-400">Set Space to zero for a dry finish. Include a render tail to hear the decay.</p>
      </>}
      <details>
        <summary className="cursor-pointer py-2 text-xs">Input gain and three-band EQ</summary>
        {slider('input','Input',12)}{slider('low','Low',6)}{slider('mid','Mid',6)}{slider('high','High',6)}
      </details>
      <SavedStyles draft={value} select={edit}/>
    </>}
  </div>
}

interface AppliedChannel {id:string;name:string;assistedMix?:AssistedMix}
export function AppliedStrips({tracks,remove,disabled}:{
  tracks:readonly AppliedChannel[];remove:(id:string)=>void;disabled?:boolean
}){
  const channels=tracks.filter(t=>t.assistedMix?.strip)
  if(!channels.length)return null
  return <details className="min-w-0 text-xs">
    <summary className="cursor-pointer py-2 pointer-coarse:min-h-11">Applied channel strips · {channels.length}</summary>
    <p className="text-neutral-400">Remove only the suggested EQ and compression. Faders, inserts and automation stay in place. This closes the draft. Undo restores the strip.</p>
    {channels.map(t=>{
      const s=t.assistedMix!.strip!
      return <div key={t.id} className="grid min-w-0 grid-cols-[1fr_auto] items-center gap-2 border-b border-neutral-700 py-2">
        <div className="min-w-0"><div className="truncate">{t.name}</div>
          <div className="text-neutral-400">Low {s.low} dB · High {s.high} dB · Compression {Math.round(100*s.compression)}%</div>
        </div>
        <button type="button" className="rounded border border-neutral-600 p-2 pointer-coarse:min-h-11"
          disabled={disabled} aria-label={'Remove channel strip for '+t.name} onClick={()=>remove(t.id)}>Remove</button>
      </div>
    })}
  </details>
}

export function MixReview({rows,change,analyze,count,finish,edit}:{rows:Suggestion[];change:(rows:Suggestion[])=>void
  count:number;finish?:Finish;edit:(f:Finish)=>void;analyze:(signal:AbortSignal)=>Promise<Suggestion[]>}){
  const job=useRef<AbortController|null>(null)
  const [busy,set]=useState(false),[message,report]=useState('')
  useEffect(()=>()=>job.current?.abort(),[])
  const clarity=finish?.style==='Clarity'
  async function measure(){
    const control=job.current=new AbortController()
    set(true);report('')
    try {
      const eligible=await analyze(control.signal)
      if(control.signal.aborted)return
      change(eligible)
      report(eligible.length?'':'No eligible tracks with audible samples.')
    }catch(e){if(!control.signal.aborted)report(e instanceof Error?e.message:'Cannot analyze tracks.')}
    finally {if(!control.signal.aborted)set(false)}
  }
  return <div className="grid min-w-0 gap-2 text-xs">
    {!rows.length?<button type="button" className="min-h-9 rounded border border-neutral-600 pointer-coarse:min-h-11"
      onClick={()=>{if(busy){job.current?.abort();set(false)}else void measure()}}>{busy?'Cancel analysis':'Balance tracks and review'}</button>:<>
      <div>{rows.length} of {count} tracks · sampled levels · ±3 dB from the starting mix</div>
      {rows.length!==count&&<p>Silent, protected or complex routes stay unchanged.</p>}
      <p className="text-neutral-400">EQ and compression use a separate channel strip. Review each suggestion before applying. Repeating the same settings keeps the same balance.</p>
      {rows.map((t,i)=>{
        const next=proposal(t,clarity,i)
        const advice=channelAdvice(t)
        const show=(db:number)=>(db>0?'+':'')+db.toFixed(1)+' dB'
        function patch(value:Partial<Suggestion>){change(rows.map(other=>other===t?{...t,...value}:other))}
        return <div key={t.id} className="grid min-w-0 gap-1 border-t border-neutral-700 py-2">
          <div className="truncate font-medium">{t.name}</div>
          {t.manual&&t.pin&&<p className="text-amber-300">Your fader or pan changed since the last pass. Unpin to use your edit as a new starting point.</p>}
          <div className="flex flex-wrap items-center gap-3">
            <select aria-label={'Role for '+t.name} disabled={t.pin} className="rounded bg-neutral-800 p-1 pointer-coarse:min-h-11" value={t.role}
              onChange={e=>patch({role:e.target.value as Role})}>
              {['Music','Lead','Bass','Drums','Backing'].map(name=><option key={name}>{name}</option>)}
            </select>
            <label className="flex items-center gap-1 pointer-coarse:min-h-11"><input type="checkbox" aria-label={'Pin '+t.name} checked={t.pin} onChange={e=>patch({pin:e.target.checked})}/> Pin</label>
            <label className="flex items-center gap-1 pointer-coarse:min-h-11"><input type="checkbox" aria-label={'Allow pan for '+t.name} disabled={t.pin||t.role==='Music'} checked={t.allowPan} onChange={e=>patch({allowPan:e.target.checked})}/> Allow pan</label>
          </div>
          <div className="grid gap-1">
            <label className="flex items-center gap-2 pointer-coarse:min-h-11">
              <input type="checkbox" aria-label={'EQ for '+t.name} disabled={t.pin||(!advice.low&&!advice.high&&!t.eq)}
                checked={t.eq} onChange={e=>patch({eq:e.target.checked})}/>
              EQ · low {show(advice.low)} · high {show(advice.high)}
            </label>
            <label className="flex items-center gap-2 pointer-coarse:min-h-11">
              <input type="checkbox" aria-label={'Compression for '+t.name} disabled={t.pin}
                checked={t.compress} onChange={e=>patch({compress:e.target.checked})}/>
              Compression · {Math.round(100*advice.compression)}% · stereo linked
            </label>
          </div>
          <span className="tabular-nums">{t.db.toFixed(1)} → {next.db.toFixed(1)} dB · Pan {Math.round(t.pan*100)} → {Math.round(next.pan*100)}{!next.changed&&!t.pin?' · unchanged':''}</span>
        </div>
      })}
      {finish&&rows.length===count&&<button type="button" className="min-h-9 rounded border border-neutral-600 pointer-coarse:min-h-11"
        onClick={()=>edit({...finish,input:inputTrim(rows,clarity)})}>Auto gain from sampled peaks</button>}
      <button type="button" className="min-h-9 text-sky-300 pointer-coarse:min-h-11" onClick={()=>change([])}>Discard balance</button>
    </>}
    {message&&<p role="status">{message}</p>}
  </div>
}

interface Saved {name:string;settings:Finish}
const shelfKey='openstudio.masterShelf.v2'
function readShelf():Saved[]{
  try{
    const rows:Saved[]=JSON.parse(localStorage.getItem(shelfKey)??'[]')
    if(!Array.isArray(rows)||rows.length>32)return []
    for(const row of rows){
      if(!row||typeof row.name!=='string'||!row.name.trim()||row.name.length>48)return []
      checkFinish(row.settings)
    }
    return rows
  }catch{return []}
}
function SavedStyles({draft,select}:{draft:Finish;select:(value:Finish)=>void}){
  const [shelf,refresh]=useState(readShelf)
  const [name,rename]=useState('')
  const [error,warn]=useState('')
  function save(){
    const rows=readShelf()
    if(!name.trim()||rows.some(s=>s.name===name.trim()))return warn('Choose a unique name.')
    if(rows.length>=32)return warn('This device already has 32 custom presets.')
    const next=[...rows,{name:name.trim(),settings:draft}]
    try{
      localStorage.setItem(shelfKey,JSON.stringify(next))
      refresh(next);warn('');rename('')
    }catch{warn('Cannot save a preset on this device.')}
  }
  return <details className="min-w-0 text-xs">
    <summary className="cursor-pointer py-2">My presets · {shelf.length}</summary>
    <div className="grid min-w-0 grid-cols-[1fr_auto] gap-2">
      <input className="min-w-0 rounded border border-neutral-700 bg-neutral-950 p-2 pointer-coarse:min-h-11"
        value={name} aria-label="Custom master name" maxLength={48} placeholder="Name this sound" onChange={e=>rename(e.target.value)}/>
      <button type="button" disabled={!name.trim()} className="rounded bg-sky-800 px-2 disabled:opacity-50" onClick={save}>Save copy</button>
    </div>
    {error&&<p role="alert">{error}</p>}
    <p className="py-1 text-neutral-400">Saved on this device. Track changes are excluded.</p>
    {shelf.map(row=><div className="flex min-w-0 items-center justify-between gap-2 py-1" key={row.name}>
      <button type="button" className="truncate text-sky-200 pointer-coarse:min-h-11" onClick={()=>select(row.settings)}>{row.name}</button>
      <button type="button" aria-label={'Delete preset '+row.name} className="shrink-0 p-2 pointer-coarse:min-h-11" onClick={()=>{
        if(!confirm('Delete the local preset “'+row.name+'”?'))return
        try {
          const next=readShelf().filter(s=>s.name!==row.name)
          localStorage.setItem(shelfKey,JSON.stringify(next));refresh(next)
        }catch{warn('Cannot update presets on this device.')}
      }}>Delete</button>
    </div>)}
  </details>
}
