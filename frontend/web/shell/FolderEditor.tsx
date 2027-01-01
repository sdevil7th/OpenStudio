import {useEffect,useMemo,useRef,useState} from 'react'
import type {Track} from '../session'
import {commonFolder,folderDepth,folderNameLimit,folders,type FolderEdit} from './trackFolders'

interface Props {
  rows:Track[]
  picks:Track[]
  run(action:FolderEdit):void
  from?:string[]
  choose(ids:string[],path:string[]):void
}

export function FolderEditor({rows,picks,run,choose,from}:Props) {
  const [target,setTarget]=useState('')
  const [text,rename]=useState(from?.at(-1)??'')
  const [dissolve,confirm]=useState(false)
  const heading=useRef<HTMLElement>(null)
  useEffect(()=>{if(from)heading.current?.focus()},[from])
  const groups=useMemo(()=>folders(rows).all,[rows])
  const common=from??commonFolder(picks)
  const active=groups.find(item=>JSON.stringify(item.path)===target)
  const path=active?.path??[]
  const name=text.trim()
  const nested=Math.max(0,...picks.map(t=>(t.folderPath?.length??0)-common.length))
  const same=JSON.stringify(path)===JSON.stringify(common)
  const tooDeep=path.length+nested>folderDepth
  const exists=groups.some(item=>JSON.stringify(item.path)===JSON.stringify([...path,name]))
  const parent=from?.slice(0,-1)
  const sameParent=JSON.stringify(path)===JSON.stringify(parent)
  const inside=(destination:string[])=>from?.every((part,i)=>destination[i]===part)
  return <details open={!!from||undefined} className="min-w-0">
    <summary ref={heading} tabIndex={0} className="min-h-11 cursor-pointer py-3 text-sky-300">Folders and spacers</summary>
    <div className="grid min-w-0 gap-2">
      <p className="text-xs text-zinc-300">Visual only. Track order and audio routing stay unchanged. Folder names travel in the editable ZIP. Use a current version of Studio to reopen it.</p>
      {from&&<p className="wrap-anywhere text-sm text-sky-200">Folder · <bdi>{from.join(' › ')}</bdi></p>}
      <label className="grid min-w-0 gap-1">{from?'Move folder under':'Destination folder'}
        <select className="choice min-w-0 w-full truncate" value={active?target:''}
          onChange={e=>{setTarget(e.target.value);confirm(false)}}>
          <option value="">Top level</option>
          {groups.filter(group=>!inside(group.path)).map(group=><option key={JSON.stringify(group.path)} value={JSON.stringify(group.path)}>
            {group.path.join(' › ')} · {group.ids.length}
          </option>)}
        </select>
      </label>
      {!from&&active&&<button className="action secondary" onClick={()=>choose(active.ids,active.path)}>Select folder and subfolders</button>}
      <p role="status" className="wrap-anywhere text-xs text-zinc-300">
        {!picks.length?'Select tracks to organize.':
          picks.length+' selected · '+(common.join(' › ')||'Top level')+(nested?' · Nested folders stay together.':'')}
      </p>
      <fieldset className="grid min-w-0 gap-2" disabled={!picks.length}>
        {from?<div className="grid min-w-0 gap-2">
          <button className="action secondary" disabled={sameParent||path.length+1+nested>folderDepth}
            onClick={()=>run({folder:'move',from,parent:path})}>Move whole folder</button>
          {path.length+1+nested>folderDepth&&<p className="text-xs text-amber-200">Four levels maximum. Choose a higher parent.</p>}
          <form className="grid min-w-0 gap-2" onSubmit={e=>{
            e.preventDefault()
            if(name&&name!==from.at(-1))run({folder:'rename',from,name})
          }}>
            <label className="grid min-w-0 gap-1">Folder name
              <input required maxLength={folderNameLimit} value={text} onChange={e=>{rename(e.target.value);confirm(false)}}
                className="h-11 w-full min-w-0 rounded bg-zinc-950 px-2"/>
            </label>
            <button className="action secondary" disabled={!name||name===from.at(-1)}>Rename folder</button>
          </form>
          {dissolve?<><p className="text-xs text-amber-200">Remove this folder and move its tracks and subfolders up one level? Audio stays in place.</p>
            <button className="action secondary" onClick={()=>run({folder:'dissolve',from})}>Confirm dissolve</button>
            <button className="action secondary" onClick={()=>confirm(false)}>Keep folder</button>
          </>:<button className="action secondary" onClick={()=>confirm(true)}>Dissolve folder</button>}
        </div>:<>
        <button className="action secondary" disabled={same||tooDeep} onClick={()=>run({folder:path,from})}>
          {active?'Move into folder':'Move to top level'}</button>
        <button className="action secondary" disabled={!common.length}
          onClick={()=>run({folder:common.slice(0,-1),from})}>Move up one folder</button>
        <form className="grid min-w-0 gap-2" onSubmit={e=>{
          e.preventDefault()
          if(name&&!exists&&path.length+nested<folderDepth)run({folder:[...path,name],from})
        }}>
          <label className="grid gap-1">New folder name
            <input required maxLength={folderNameLimit} value={text} onChange={e=>rename(e.target.value)}
              className="h-11 w-full min-w-0 rounded bg-zinc-950 px-2"/>
          </label>
          {exists&&<p className="text-xs text-amber-200">That folder already exists. Choose it as the destination.</p>}
          {path.length+nested>=folderDepth&&<p className="text-xs text-amber-200">Four levels maximum. Choose a higher destination to create a folder.</p>}
          <button className="action secondary" disabled={!name||exists||path.length+nested>=folderDepth}>
            {active?'Create subfolder with selection':'Create folder with selection'}</button>
        </form>
        </>}
        <div className="grid grid-cols-2 gap-2">
          <button className="action secondary" disabled={picks.every(t=>t.spacer)} onClick={()=>run({spacer:true})}>Add space above</button>
          <button className="action secondary" disabled={!picks.some(t=>t.spacer)} onClick={()=>run({spacer:false})}>Remove space</button>
        </div>
      </fieldset>
    </div>
  </details>
}
