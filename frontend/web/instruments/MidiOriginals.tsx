import {useEffect,useRef,useState} from 'react'
import type {MidiSong} from './midi'
import {forgetOriginal,keepOriginal,originalFile,originals,type Original} from './originalMidiStore'

interface Props{
  file?:File
  song?:MidiSong
  save(blob:Blob,name:string):void|Promise<void>
  lock(value:boolean):void
}

export function MidiOriginals({file,song,lock,save}:Props){
  const [list,show]=useState<Original[]>()
  const [choice,select]=useState<Original>()
  const [deleting,confirm]=useState(false)
  const [status,report]=useState('')
  const active=useRef(true)
  useEffect(()=>{
    active.current=true
    show(undefined);select(undefined);report('');confirm(false)
    return ()=>{active.current=false}
  },[file])
  const events=song?.sourceEvents
  async function run(task:()=>Promise<Original[]|void>,notice=''){
    lock(true);report('');confirm(false)
    try{
      const rows=await task()
      if(rows){show(rows);select(undefined)}
      report(notice)
    }catch(e){report(e instanceof Error?e.message:'Cannot access this original. Keep your source file.')}
    finally{lock(false)}
  }

  if(file&&!song)return null
  return <div className="flex min-w-0 flex-col gap-2">
    {file&&events&&<>
      <p><strong>Original events</strong> · {events.controllers} CC · {events.programs} program · {events.pressure} pressure · {events.sysEx} SysEx · {events.otherMeta} other metadata</p>
      <p>Edits use supported notes and controls. Exporting edits can lose device messages, text and exact timing.</p>
    </>}
    <details className="min-w-0 max-w-full">
    <summary className="flex min-h-11 cursor-pointer items-center text-sky-300">{file?'Keep original MIDI…':'Original MIDI files on device…'}</summary>
    <div className="flex min-w-0 flex-col gap-2">
    {file&&<p>Optional · Keep every byte, including private text, unencrypted on this device. Shared by projects here. No account sync. Keep a separate backup.</p>}
    {file&&<button className="choice" onClick={()=>void run(()=>keepOriginal(file),'Original kept on this device.')}>Keep original MIDI on device</button>}
    <button className="choice" onClick={()=>void run(originals)}>{list?'Refresh originals':'Show originals'}</button>
    {list&&<>
      <p>{list.length} of 4 originals · Local to this app or browser. Files exclude later edits.</p>
      {list.length>0&&<label>Choose original
        <select className="w-full" value={choice?.revision??''}
          onChange={e=>{confirm(false);report('');select(list.find(item=>item.revision===e.target.value))}}>
          <option value="">Select a file</option>
          {list.map(item=><option key={item.revision} value={item.revision}>{item.hash.slice(0,8)} · {Array.from(item.name).slice(0,9).join('')}{Array.from(item.name).length>9?'…':''}</option>)}
        </select>
      </label>}
      {choice&&<div style={{wordBreak:'break-word',overflowWrap:'anywhere'}}>
        <p>{choice.name} · {choice.bytes} bytes. The untouched file can contain SysEx or private data. Only open it with a trusted destination.</p>
        <button className="choice" onClick={()=>void run(async()=>{
          const copy=await originalFile(choice)
          if(active.current)await save(copy,'Original-'+choice.hash.slice(0,12)+'.mid')
        })}>Save untouched MIDI</button>
        {deleting?<><p>This removes the local original for all projects on this device. Imported notes stay in place.</p>
          <button className="choice" onClick={()=>void run(()=>forgetOriginal(choice),'Local copy removed.')}>Confirm removal</button>
          <button className="choice" onClick={()=>confirm(false)}>Keep copy</button></>:
          <button className="choice" onClick={()=>confirm(true)}>Remove selected local copy</button>}
      </div>}
      <button className="choice" onClick={()=>{show(undefined);select(undefined);report('');confirm(false)}}>Hide originals</button>
    </>}
    {status&&<p role="status">{status}</p>}
    </div>
    </details>
  </div>
}
