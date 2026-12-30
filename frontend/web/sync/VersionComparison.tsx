import {useEffect,useMemo,useState} from 'react'
import {clock,end,RATE} from '../session'
import type {Snapshot} from '../library'
import {compareVersions,summary} from '../projectLibrary'
import {ComparePass} from '../render/MasterAudition'
import type {MirrorIndex,RevisionRow} from './mirror'

export function VersionComparison({current,saved,row,remote=false}:{
  current:Snapshot;saved:Snapshot;row:{id:string;note?:string;parent?:string};remote?:boolean
}){
  const changes=useMemo(()=>compareVersions(current,saved),[current,saved])
  const [cursor,seek]=useState(0)
  const duration=Math.max(end(saved.doc),end(current.doc))
  const length=Math.min(8*RATE,duration)
  return <div className="grid min-w-0 gap-2 [overflow-wrap:anywhere]">
    <h3 className="font-semibold">{remote?'Compare before opening':'Compare with saved version'}</h3>
    <div className="grid gap-2 sm:grid-cols-2">
      {[current,saved].map((s,i)=><div key={i} className="min-w-0 rounded bg-zinc-950 p-2">
        <strong>{i?'Saved · '+row.id.slice(0,8):'Open now'}</strong>
        <p>{summary(s)}</p>
        {i===1&&<p>{row.note}</p>}
      </div>)}
    </div>
    {row.parent&&<p>Copied from version {row.parent.slice(0,8)}</p>}
    {changes.length?<ul className="ml-4 list-disc">{changes.map((label,i)=><li key={i}>{label}</li>)}</ul>:
      <p>No arrangement or settings differences detected.</p>}
    <p className="text-xs text-zinc-300">Source comparison checks IDs, lengths and channels. Audio samples can still differ.</p>
    {!!length&&<>
      <p>Compare the same passage in both mixes. The shorter version plays silence beyond its end.</p>
      <p>{clock(cursor)} – {clock(cursor+length)}</p>
      {duration>length&&<label>Preview start
        <input type="range" value={cursor} min={0} max={duration-length} step={1} aria-valuetext={clock(cursor)}
          className="block h-11 w-full" onChange={e=>seek(e.target.valueAsNumber)}/></label>}
      <ComparePass versions key={cursor} state={saved} original={current} cursor={cursor} stopOther={()=>{}}/>
    </>}
  </div>
}

// Hold at most one downloaded snapshot, in memory only. Never carry a review
// into a different account, project or revision. Opening remains a separate,
// fresh verified read using the active grant and ordinary workspace safeguards.
export function useVersionReview(current:Snapshot,index?:MirrorIndex){
  const [preview,show]=useState<{workspace:Snapshot;row:RevisionRow;saved:Snapshot;space:string}>()
  const valid=preview&&preview.workspace===current&&index?.space===preview.space&&
    preview.saved.doc.id===index.project&&index.rows.some(r=>r.id===preview.row.id&&r.saved===preview.row.saved)
  useEffect(()=>{if(preview&&!valid)show(undefined)},[preview,valid])
  function inspect(row:RevisionRow,saved:Snapshot){
    if(!index||saved.doc.id!==index.project)throw Error('This version belongs to a different project.')
    show({workspace:current,row,saved,space:index.space})
  }
  const panel=preview&&valid?<div className="grid min-w-0 gap-3">
    <button className="action secondary" autoFocus onClick={()=>show(undefined)}>Back to versions</button>
    <p>Read-only preview · {new Date(preview.row.saved).toLocaleString()}. Return to the list and select the version to verify and open it.</p>
    <VersionComparison current={current} saved={preview.saved} row={preview.row} remote/>
  </div>:null
  return {inspect,panel}
}
