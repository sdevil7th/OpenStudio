import {useEffect,useState} from 'react'
import {listHistory,readHistory,removeHistory,retain,reviseHistory,type Entry,type Envelope} from './jobHistory'
import {clock,findClip,type Session} from './session'

export function JobHistory({doc,ready,current,change,run,open}:{
  doc:Session; ready:boolean; current?:Envelope; change:(value?:Envelope)=>void
  run:(task:(signal:AbortSignal)=>Promise<void>)=>Promise<void>; open:(file:Blob,entry:Entry)=>Promise<void>
}){
  const [items,setItems]=useState<Entry[]>([])
  const [failed,fail]=useState(false)
  const [revision,refresh]=useState(0)
  useEffect(()=>{
    let live=true
    listHistory().then(rows=>{if(live){setItems(rows);fail(false)}}).catch(()=>{if(live)fail(true)})
    return ()=>{live=false}
  },[revision])
  async function keep(signal:AbortSignal){
    if(!current||current.entry)return
    try {change({...current,entry:await retain(current,signal)})}
    catch(error){
      if(signal.aborted)throw Error('No history copy was added. Keep Studio open and try again.')
      if(error instanceof DOMException)throw Error('Could not keep a copy. Check device space and local storage access.')
      throw error
    }
    refresh(v=>v+1)
  }
  function entry(row:Entry){
    const here=row.project===doc.id
    const present=here&&row.reference&&(row.kind==='translation'
      ?doc.cues?.some(c=>c.id===row.reference):!!findClip(doc,row.reference))
    return <li key={row.id} className="grid gap-2 border-t border-neutral-700 pt-2">
      <p>{here?row.stage:'Other project'} · {new Date(row.created).toLocaleString()} · {Math.ceil(row.size/1024)} KiB</p>
      {here&&<>
        <p>{row.model} · {clock(row.start)}{row.kind==='music'&&<> · {row.seconds} s · {row.tempo} BPM · Seed {row.seed??'random'}</>}</p>
        {row.reference&&<p>{present?'Inserted item in project':'Inserted item no longer in project'}</p>}
        <button className="action secondary" disabled={!ready}
          onClick={()=>void run(async()=>open(await readHistory(row,doc.id),row))}>Open {row.stage}</button>
        {(row.stage==='candidate'||row.stage==='rejected')&&
          <button className="action secondary" onClick={()=>void run(async()=>{
            const updated=await reviseHistory(row,row.stage==='rejected'?'candidate':'rejected')
            if(current?.entry?.id===row.id)change({...current,entry:updated})
            refresh(v=>v+1)
          })}>{row.stage==='rejected'?'Restore candidate':'Mark rejected'}</button>}
      </>}
      <button className="action secondary" onClick={()=>void run(async()=>{
        if(!confirm('Remove this encrypted history copy'+(here?'':' from another project')+'? Project media and exported files stay intact.'))return
        await removeHistory(row)
        if(current?.entry?.id===row.id)change(undefined)
        refresh(v=>v+1)
      })}>Remove local copy</button>
    </li>
  }
  return <details className="min-w-0">
    <summary className="min-h-11 cursor-pointer">Local job history · {items.filter(i=>i.project===doc.id).length} in project</summary>
    <div className="grid gap-2">
      <p>Optional encrypted copies on this device. Job settings, time, status and project links stay readable. Keep the code separately. Enter it above to reopen a copy. No sync. Clearing app data removes history.</p>
      <p>Up to 32 copies or 64 MiB. Model names reflect requests. The exact runtime is unknown and results can vary.</p>
      {current&&!current.entry&&<button className="action secondary" onClick={()=>void run(keep)}>Keep encrypted {current.stage}</button>}
      {failed&&<p role="status">Local history unavailable.</p>}
      <button className="action secondary" onClick={()=>refresh(v=>v+1)}>Refresh history</button>
      <ul className="grid gap-3">{items.filter(i=>i.project===doc.id).map(entry)}</ul>
      {items.some(i=>i.project!==doc.id)&&<details>
        <summary className="min-h-11 cursor-pointer">Manage copies from other projects</summary>
        <ul className="grid gap-3">{items.filter(i=>i.project!==doc.id).map(entry)}</ul>
      </details>}
    </div>
  </details>
}
