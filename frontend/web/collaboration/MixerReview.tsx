import {useMemo,useState} from 'react'
import type { Session } from '../session'
import type { ReviewChannel, RoomStatus } from './reviewChannel'
import { changeMix, conflict, controls, key, master, maxChanges, readMix, stripNames, titles,
  type Change, type Control } from './reviewMix'

export type AuditionSource='draft'|'selected'
type Props={
  doc:Session; room:ReviewChannel; state:RoomStatus
  playing:boolean; disabled:boolean
  audition?:(rows:Change[],source:AuditionSource)=>void
  canStart:boolean
  comparison?:{source:AuditionSource;original:boolean;show(original:boolean):void}
  apply(rows:Change[],stay:boolean):void
}

function value(c:Control,n:number) {
  if(c==='volume') return Number((n*100).toFixed(2))+'%'
  if(c==='pan') return n===0?'Center':Number((Math.abs(n)*100).toFixed(2))+(n<0?' L':' R')
  return n?'On':'Off'
}

function display(names:Map<number,string>,[strip,c,before,after]:Change) {
  return <span className="min-w-0 break-words">
    {names.get(strip)??'Unavailable channel'} · {titles[c]}
    <span className="block text-xs text-sky-300">{value(c,before)} → {value(c,after)}</span>
  </span>
}

function Compare({comparison,source}:{comparison:Props['comparison'];source:AuditionSource}) {
  if(comparison?.source!==source) return null
  return <div className="flex flex-wrap gap-2" role="group" aria-label="Compare locally">
    <button className={'action '+(comparison.original?'primary':'secondary')} aria-pressed={comparison.original}
      onClick={()=>comparison.show(true)}>A · My mix</button>
    <button className={'action '+(comparison.original?'secondary':'primary')} aria-pressed={!comparison.original}
      onClick={()=>comparison.show(false)}>{source==='draft'?'B · Draft':'B · Selected'}</button>
  </div>
}

function Received({room,doc,playing,audition,disabled,apply,rows,names,comparison,canStart}:Props & {rows:Change[];names:Map<number,string>}) {
  const [chosen,select]=useState<string[]>([])
  const selection=rows.filter(row=>chosen.includes(key(row)) && !conflict(doc,row))
  return <>
    <p>Check the settings to accept. A different starting value or missing channel blocks that change. Groups and sends match. Levels, automation and effects can still differ.</p>
    {rows.map(row=>{
      const [i,c]=row
      const id=key(row),stale=conflict(doc,row)
      const current=readMix(doc,i,c)
      return <label key={id} className="flex min-h-11 items-center gap-2 border-t border-neutral-700 py-1">
        <input type="checkbox" className="size-5 shrink-0" disabled={stale || disabled || playing}
          checked={!stale && chosen.includes(id)} onChange={e=>select(e.target.checked?[...chosen,id]:chosen.filter(k=>k!==id))}/>
        <span className="min-w-0">{display(names,row)}
          {stale && <span className="block text-xs text-amber-300">Conflict · {current===undefined?'missing here':'here '+value(c,current)}</span>}
        </span>
      </label>
    })}
    <p className="text-xs text-neutral-300">Each Apply saves one edit here, including in configured backups. {room.rounds?'Continue sends only a receipt for this proposal. The other person cannot see which settings you accepted.':'Applying ends this review.'}</p>
    {audition && <button className="action secondary" disabled={disabled || !playing && (!selection.length || !canStart)}
      onClick={()=>audition(selection,'selected')}>{playing?'Stop listening':'Hear selected changes'}</button>}
    <Compare comparison={comparison} source="selected"/>
    <button className="action primary" disabled={disabled || playing || !selection.length}
      onClick={()=>apply(selection,false)}>{room.rounds?'Apply and leave review':'Apply selected mix changes'}</button>
    {room.rounds && <button className="action secondary" disabled={disabled || playing || !selection.length}
      onClick={()=>apply(selection,true)}>Apply and continue review</button>}
  </>
}

export function MixerReview(props:Props) {
  const {room,state:{incoming,outgoing},doc,playing,disabled,audition}=props
  const names=useMemo(()=>stripNames(doc),[doc])
  const [selected,choose]=useState(0)
  const [changes,set]=useState<Change[]>([])
  const [error,report]=useState('')
  const stale=changes.some(row=>conflict(doc,row))
  const strip=names.has(selected)?selected:master
  if(!room.canMix) return <p className="text-xs text-zinc-400">Notes and positions are available. Update both editors to share mixer proposals.</p>
  function act(action:()=>void) {
    try {action();report('')} catch(e){report((e as Error).message)}
  }
  function edit(c:Control,after:number) {
    act(()=>set(changeMix(doc,changes,strip,c,after)))
  }
  return <div className="space-y-2 rounded border border-neutral-700 bg-neutral-950 p-3">
    {incoming && <section aria-label="Incoming mix" key={incoming.id} className="space-y-2 border-b border-neutral-700 pb-3">
      <strong>Peer mixer proposal</strong>
      {incoming.stage==='ask' && <>
        <p>Allow one proposal of up to eight mixer controls and a routing fingerprint? You can listen and select changes before saving. Your settings stay private.</p>
        <button className="action primary" disabled={disabled} onClick={()=>act(()=>room.allowMix(incoming.id))}>
          Allow one proposal</button>
      </>}
      {incoming.stage==='allowed' && <p>Waiting for the peer to send. Decline to discard a proposal even if it is already on the way.</p>}
      {incoming.stage==='received' && <Received key={incoming.id} {...props} rows={incoming.changes} names={names}/>}
      <button className="action secondary" disabled={playing || disabled}
        onClick={()=>act(()=>room.declineMix(incoming.id))}>Decline mix</button>
    </section>}
    <details>
      <summary className="min-h-10 cursor-pointer py-2 font-medium">Suggest mix changes</summary>
      <p>Try settings on your copy. Your saved mix stays unchanged. Send shares the listed controls, strip numbers, old and new values and a fingerprint of track and group routing. Both editors need this routing check.</p>
      <fieldset className="min-w-0 space-y-1" disabled={disabled || playing || !!outgoing}>
        <select className="my-2 block min-h-11 w-full min-w-0 rounded bg-neutral-800 p-2" aria-label="Proposal strip"
          value={strip} onChange={e=>choose(Number(e.target.value))}>
          {Array.from(names,([i,title])=><option key={i} value={i}>{title}</option>)}
        </select>
        {controls(strip).map(c=>{
          const saved=readMix(doc,strip,c)!
          const n=changes.find(([i,k])=>i===strip && k===c)?.[3]??saved
          if(c==='volume' || c==='pan') return <label key={c} className="flex min-h-11 items-center gap-2">
            {titles[c]}
            <input type="range" className="h-11 w-0 min-w-0 flex-1" min={c==='pan'?-100:0} max={100}
              aria-label={'Proposed '+titles[c]} value={Math.round(n*100)} aria-valuetext={value(c,n)}
              onChange={e=>edit(c,Number(e.target.value)/100)}/>
            <span className="text-xs tabular-nums">{value(c,n)}</span>
          </label>
          return <button key={c} className="action secondary mr-2" aria-pressed={!!n}
            onClick={()=>edit(c,n?0:1)}>{titles[c]} · {n?'On':'Off'}</button>
        })}
        <p>{changes.length} of {maxChanges} changes</p>
        {stale && <p className="text-amber-300">Local values changed. Withdraw any unsent request and reset or edit the affected controls before sharing.</p>}
        {changes.map(row=><div key={key(row)} className="flex items-center gap-2 border-t border-neutral-700 py-1">
          {display(names,row)}
          {conflict(doc,row)&&<span>Changed here</span>}
          <button className="text-choice ml-auto" onClick={()=>act(()=>set(changes.filter(item=>item!==row)))}>Reset</button>
        </div>)}
      </fieldset>
      <div className="mt-2 flex flex-wrap gap-2">
        {audition && <button className="action secondary" disabled={disabled || !playing && (!changes.length || stale || !props.canStart)}
          onClick={()=>audition(changes,'draft')}>{playing?'Stop audition':'Hear draft mix'}</button>}
        <Compare comparison={props.comparison} source="draft"/>
        {!outgoing && <button className="action primary" disabled={playing || disabled || !changes.length || stale}
          onClick={()=>act(()=>room.requestMix())}>Ask to share mix</button>}
        {outgoing?.stage==='asking' && <p>Waiting for permission. No mixer values sent.</p>}
        {outgoing?.stage==='allowed' && <button className="action primary" disabled={playing || disabled || !changes.length || stale}
          onClick={()=>act(()=>room.sendMix(outgoing.id,changes))}>Send mix changes</button>}
        {outgoing && outgoing.stage!=='sent' && <button className="action secondary" disabled={disabled}
          onClick={()=>act(()=>room.withdrawMix(outgoing.id))}>Withdraw request</button>}
        {outgoing?.stage==='sent' && <p>Sent for review. Disconnecting cannot recall a copy already received.</p>}
      </div>
    </details>
    {error && <p role="alert" className="text-amber-300">{error}</p>}
  </div>
}
