import {useLayoutEffect,useMemo,useRef,useState} from 'react'
import type {Session} from '../session'
import {findEntries,workspaceEntries,type WorkspaceEntry,type WorkspaceRegion} from './workspaceEntries'

const pageSize=20
const sections:WorkspaceRegion[]=['Timeline','Transport','Commands']
const action='min-h-11 min-w-0 rounded border border-neutral-600 bg-neutral-800 px-2 py-1 text-sm hover:bg-neutral-700'

export function Navigator({doc,busy,linked,selected,tracks,choose,focus}:{
  doc:Session;busy:boolean;linked:boolean;selected:ReadonlySet<string>;tracks:readonly string[]
  choose:(item:WorkspaceEntry,edit:boolean)=>boolean
  focus:(region:WorkspaceRegion)=>void
}){
  const [query,search]=useState('')
  const [page,go]=useState(0)
  const [error,warn]=useState('')
  const field=useRef<HTMLInputElement>(null)
  const list=useRef<HTMLUListElement>(null)
  const entries=useMemo(()=>workspaceEntries(doc,linked),[doc,linked])
  const results=useMemo(()=>findEntries(entries,query),[entries,query])
  const offset=Math.min(page,Math.max(0,Math.ceil(results.length/pageSize)-1))*pageSize
  const rows=results.slice(offset,offset+pageSize)
  useLayoutEffect(()=>{
    const dialog=field.current!.closest('dialog')!
    const id=requestAnimationFrame(()=>field.current?.focus())
    // WebKit can omit buttons from Tab order. Follow the actual enabled
    // controls in this modal (including Close), in both directions.
    function tab(event:KeyboardEvent){
      if(event.key!=='Tab'||event.defaultPrevented||event.ctrlKey||event.altKey||event.metaKey||
          event.isComposing||!dialog.open)return
      const controls=Array.from(dialog.querySelectorAll<HTMLElement>('input:enabled,button:enabled'))
        .filter(el=>el.tabIndex>=0&&el.getClientRects().length&&!el.closest('[inert],[hidden],[aria-hidden="true"]'))
      const index=controls.indexOf(document.activeElement as HTMLElement)
      if(index<0)return
      event.preventDefault()
      controls[(index+(event.shiftKey?-1:1)+controls.length)%controls.length].focus()
    }
    dialog.addEventListener('keydown',tab)
    return ()=>{
      cancelAnimationFrame(id)
      dialog.removeEventListener('keydown',tab)
    }
  },[])
  function move(page:number){
    go(page)
    requestAnimationFrame(()=>list.current?.querySelector<HTMLButtonElement>('button:enabled')?.focus())
  }
  function reveal(item:WorkspaceEntry,edit=false){
    if(!busy&&!choose(item,edit)){
      warn('The workspace changed. Close and search again.')
      field.current?.focus()
    }
  }
  return <div className="grid min-w-0 gap-2 text-sm">
    <label>Find tracks and clips
      <input ref={field} className="block min-h-11 w-full min-w-0 select-text rounded bg-neutral-950 px-2 text-base"
        autoComplete="off" autoCapitalize="none" spellCheck={false} maxLength={120} value={query}
        placeholder="Name, folder, audio or MIDI" onChange={e=>{search(e.target.value);go(0);warn('')}}
        onKeyDown={e=>{
          if(e.nativeEvent.isComposing||e.ctrlKey||e.metaKey||e.altKey||!rows.length)return
          if(e.key==='Enter'){
            e.preventDefault()
            if(!e.repeat&&!busy)reveal(rows[0])
          }else if(e.key==='ArrowDown'){
            e.preventDefault()
            list.current?.querySelector<HTMLButtonElement>('button:enabled')?.focus()
          }
        }}/>
    </label>
    <nav className="flex flex-wrap gap-1" aria-label="Workspace panels">
      {sections.map(name=><button key={name} className={action} disabled={busy}
        onClick={()=>focus(name)}>{name}</button>)}
    </nav>
    <p className="text-xs text-zinc-300">Reveal selects without moving the playhead. Enter reveals the first result on this page.</p>
    <p role="status" aria-atomic="true">{!results.length?'No matching tracks or clips.':
      'Showing '+(offset+1)+'–'+(offset+rows.length)+' of '+results.length+' results.'}</p>
    {error&&<p role="alert" className="text-amber-300">{error}</p>}
    {results.length>pageSize&&<div className="flex gap-2">
      <button className={action} disabled={!offset} onClick={()=>move(page-1)}>Previous results</button>
      <button className={action} disabled={offset+pageSize>=results.length} onClick={()=>move(page+1)}>Next results</button>
    </div>}
    <ul ref={list} aria-label="Arrangement entries" className="grid min-w-0 gap-2" onKeyDown={e=>{
      if(e.altKey||e.metaKey||e.ctrlKey||e.shiftKey||!['ArrowDown','ArrowUp'].includes(e.key))return
      e.preventDefault()
      const node=(e.target as HTMLElement).closest('li')
      const next=e.key==='ArrowDown'?node?.nextElementSibling:node?.previousElementSibling
      if(next)next.querySelector<HTMLButtonElement>('button:enabled')?.focus()
      else if(e.key==='ArrowUp')field.current?.focus()
    }}>
      {rows.map(item=>{
        const {track,clip,label,edit}=item
        const picked=clip?selected.has(clip.id):tracks.includes(track.id)
        const details=item.detail+(picked?' · Selected':'')
        const editLabel=edit==='edit-pattern'?'Edit MIDI':edit==='track'?'Track properties':'Clip properties'
        return <li key={clip?'clip:'+clip.id:'track:'+track.id} className="grid min-w-0 gap-1 [overflow-wrap:anywhere] rounded border border-zinc-700 bg-black/30 p-2">
          <bdi>{label}</bdi>
          <p className="text-xs text-zinc-300">{details}</p>
          <div className="flex flex-wrap gap-2">
            <button className={action+' text-sky-200'} aria-label={'Reveal '+label} aria-description={details}
              disabled={busy} onClick={()=>reveal(item)}>Reveal</button>
            {edit&&<button className={action} aria-label={editLabel+' for '+label}
              disabled={busy} onClick={()=>reveal(item,true)}>{editLabel}</button>}
          </div>
        </li>
      })}
    </ul>
  </div>
}
