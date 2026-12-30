import { useRef, useState } from 'react'
import { ListMusic, Pencil, Trash2 } from 'lucide-react'
import { TimeSignatureInput } from '../../src/components/ui/TimeSignatureInput'
import { Button } from '../../src/components/ui/Button'
import { clock, FRAME_LIMIT, RATE, uid, type Session } from '../session'
import { bars, nextGridFrame, type Grid } from '../shell/grid'
import { rangeSeconds } from '../stream/range'
import { defaults } from './preferences'
import { METER_LIMIT,meterAt,resizeMeter,type Meter,type MeterMarker,type MeterMap } from './meterMap'

interface Props {
  doc:Session; frame:number; grid:Grid; busy:boolean
  close():void; jump(frame:number):void
  save(doc:Session,description:string):Promise<void>
}
const signatures=[[3,4],[4,4],[5,4],[6,8],[7,8],[9,8],[12,8]]
function signature(m:Meter) { return m.numerator+'/'+m.denominator }

export function MeterEditor({doc,frame,grid,busy,close,jump,save}:Props) {
  const points=doc.meterMarkers??[]
  const base=doc.metronome??defaults
  const active=points.filter(m=>m.frame<=frame).at(-1)
  const here=points.find(m=>m.frame===frame)
  const [id,select]=useState(here?.id)
  const starting=id===''
  const chosen=points.find(m=>m.id===id)
  const [draft,set]=useState<Meter>(active??base)
  const [seconds,locate]=useState(rangeSeconds(frame || nextGridFrame(0,grid,1,true)))
  const [saving,wait]=useState(false)
  const [error,warn]=useState('')
  const form=useRef<HTMLDivElement>(null)
  const at=Math.round(Number(seconds)*RATE)
  const valid=Number.isSafeInteger(at) && at>0 && at<FRAME_LIMIT
  const issue=starting?'':!valid?'Choose a time after zero and before 30 minutes. Use Starting meter for the first bar.':
    points.some(m=>m!==chosen && m.frame===at)?'A time signature already starts here. Edit it or choose another time.':
    !chosen && points.length>=METER_LIMIT?'Remove a change before adding another.':''
  const previous=starting?base:chosen
  const changed=!previous || (!starting && chosen?.frame!==at) || signature(previous)!==signature(draft) ||
    previous.accents.some((value,i)=>value!==draft.accents[i])
  function edit(m?:MeterMarker|'base') {
    warn('')
    select(m==='base'?'':m?.id)
    set(m==='base'?base:m??active??base)
    locate(rangeSeconds(m && m!=='base'?m.frame:(!frame || here)?nextGridFrame(frame,grid,1,true):frame))
    form.current?.scrollIntoView({block:'nearest'})
  }
  async function commit(remove=false) {
    if(busy || saving || (!remove && (!changed || issue))) return
    wait(true)
    warn('')
    const {numerator,denominator,accents}=draft
    const next={...doc}
    if(starting) next.metronome={...base,numerator,denominator,accents}
    else {
      const list=points.filter(m=>m!==chosen)
      if(!remove) list.push({id:chosen?.id??uid(),frame:at,numerator,denominator,accents})
      if(list.length) next.meterMarkers=list.sort((a,b)=>a.frame-b.frame)
      else delete next.meterMarkers
    }
    try {
      await save(next,starting?'starting meter':remove?'remove time signature':chosen?'edit time signature':'add time signature')
      if(!remove && !starting) jump(at)
      close()
    } catch(e) { warn((e as Error).message);wait(false) }
  }
  return <div ref={form} data-saving={busy || saving} className="space-y-3 text-sm">
    <fieldset disabled={busy || saving} className="min-w-0 space-y-3">
      <div className="flex flex-wrap items-center justify-between gap-1">
        <strong>{starting?'Starting meter':chosen?'Edit time signature':'New time signature'}</strong>
        <Button size="xs" onClick={()=>edit()}>New change</Button>
      </div>
      {!starting && <div className="flex flex-wrap items-end gap-2">
        <label className="min-w-28 flex-1">Time in seconds
          <input type="number" inputMode="decimal" aria-label="Meter change time in seconds" value={seconds} step="any" min={0}
            onChange={e=>locate(e.target.value)} className="min-h-11 w-full rounded border border-neutral-600 bg-neutral-950 px-2 font-mono"/>
        </label>
        <button className="action secondary" disabled={!frame} onClick={()=>locate(rangeSeconds(frame))}>At playhead</button>
        <button className="action secondary" onClick={()=>locate(rangeSeconds(nextGridFrame(frame,grid,1,true)))}>Next bar</button>
      </div>}
      {valid && !starting && <p className="font-mono text-xs text-sky-300">{bars(at,grid)} · {clock(at)} · New bar starts here</p>}
      <div className="flex flex-wrap items-center gap-2" role="group" aria-label="Section meter">
        <TimeSignatureInput numerator={draft.numerator} denominator={draft.denominator}
          onChange={(n,d)=>set(m=>resizeMeter(m,n,d))} size="md"/>
        {signatures.map(([n,d])=><button key={n+'/'+d} className="action secondary aria-pressed:text-sky-300"
          aria-pressed={draft.numerator===n && draft.denominator===d} onClick={()=>set(resizeMeter(draft,n,d))}>{n}/{d}</button>)}
      </div>
      <div className="flex flex-wrap items-center gap-1">
        <span className="mr-1 text-xs">Accents</span>
        {draft.accents.map((on,i)=><Button key={i} variant={on?'warning':'default'} size="icon-lg" disabled={!i}
          aria-pressed={on} aria-label={'Accent beat '+(i+1)}
          onClick={()=>set({...draft,accents:draft.accents.map((v,j)=>j===i?!v:v)})}>{i+1}</Button>)}
      </div>
      <div className="flex flex-wrap gap-2">
        <Button variant="ghost" size="sm" onClick={()=>set({...draft,accents:draft.accents.map((_,i)=>!i)})}>First beat only</Button>
        {draft.numerator>3 && draft.numerator%3===0 &&
          <Button variant="ghost" size="sm" onClick={()=>set({...draft,accents:draft.accents.map((_,i)=>i%3===0)})}>Groups of 3</Button>}
        {draft.numerator===7 && [[2,2,3],[3,2,2],[2,3,2]].map(([a,b,c])=>
          <Button key={a+'-'+b} variant="ghost" size="sm" onClick={()=>set({...draft,
            accents:draft.accents.map((_,i)=>i===0 || i===a || i===a+b)})}>{a}+{b}+{c}</Button>)}
      </div>
      {(error || issue) && <p role="alert" className="text-xs text-amber-300">{error || issue}</p>}
      <div className="flex flex-wrap gap-2">
        {chosen && <button className="action secondary" onClick={()=>void commit(true)}><Trash2 size={14}/>Remove</button>}
        <button className="action primary ml-auto" disabled={!changed || !!issue} onClick={()=>void commit()}>
          {starting?'Save starting meter':chosen?'Save time signature':'Add time signature'}</button>
      </div>
    </fieldset>
    <p className="text-xs leading-5 text-neutral-400">Each change starts a new bar, even partway through a measure. Audio and notes keep their timing.
      {doc.metronome?.print && ' Render the click track again after changing meter.'}</p>
    <div className="divide-y divide-neutral-700 border-y border-neutral-700">
      <button className="flex min-h-11 w-full items-center gap-3 text-xs" disabled={busy || saving} onClick={()=>edit('base')}>
        Starting meter <span className="ml-auto font-mono">{signature(base)}</span><Pencil size={14}/></button>
      {points.map(m=><div key={m.id} className="flex items-center gap-2 text-xs">
        <button className="flex min-h-11 min-w-0 flex-1 flex-wrap items-center gap-2 aria-current:text-sky-300" disabled={busy || saving}
          aria-current={active===m} onClick={()=>{jump(m.frame);close()}} aria-label={'Go to meter at '+rangeSeconds(m.frame)+' seconds'}>
          <ListMusic size={14}/>{clock(m.frame)}<span className="ml-auto font-mono">{signature(m)}</span></button>
        <button className="flex size-11 items-center justify-center" disabled={busy || saving}
          aria-label={'Edit time signature at '+rangeSeconds(m.frame)+' seconds'} onClick={()=>edit(m)}><Pencil size={14}/></button>
      </div>)}
    </div>
  </div>
}

export function MeterLane({points,meters,frame,scale,open,seek,busy}:{
  points:MeterMarker[];meters:MeterMap;frame:number;scale:number;open():void;seek(frame:number):void;busy:boolean
}) {
  const groups:{x:number;marker:MeterMarker;count:number}[]=[]
  for(const marker of points) {
    const x=marker.frame*scale/RATE
    const prev=groups.at(-1)
    if(prev && x-prev.x<50) prev.count++
    else groups.push({x,marker,count:1})
  }
  return <div className="flex border-b border-neutral-950 bg-neutral-800">
    <button className="track-head sticky left-0 z-20 flex min-h-(--touch) items-center justify-center gap-2 bg-neutral-800 px-2 text-xs text-amber-300"
      disabled={busy} aria-label="Edit time signatures" title="Time signatures" onClick={open}>
      <ListMusic size={14}/><span aria-label="Current meter" className="font-mono">{signature(meterAt(meters,frame))}</span>
      <span className="rail-label">Meter</span>
    </button>
    <div className="relative w-(--timeline) overflow-hidden bg-neutral-900">
      {groups.map(({marker,x,count},i)=><button key={marker.id} disabled={busy}
        aria-label={count>1?'Open '+count+' meter changes near '+clock(marker.frame):'Jump to meter at '+rangeSeconds(marker.frame)+' seconds'}
        className="absolute inset-y-0 truncate border-l-2 border-amber-400 bg-amber-500/10 px-1 text-left font-mono text-xs text-amber-200 hover:bg-amber-500/30"
        title={clock(marker.frame)+' · '+signature(marker)} onClick={()=>count>1?open():seek(marker.frame)}
        style={{left:x,width:Math.min(80,(groups[i+1]?.x??Infinity)-x)}}>
        {count>1?count+' here':signature(marker)}
      </button>)}
    </div>
  </div>
}
