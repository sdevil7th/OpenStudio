import {useState} from 'react'
import { ArrowDown, ArrowUp, X } from 'lucide-react'
import { MAX_CUSTOM_ACTION_STEPS } from '../../src/utils/customActions'
import { uid } from '../session'
import { labels, problem, steps, type CustomAction, type Tools } from './actions'
import type { Group } from './Commands'

function reorder(list:string[], i:number, to:number) {
  const next=[...list]
  next.splice(to,0,...next.splice(i,1))
  return next
}
export function ToolsEditor({toolbar,settings,menus,save}:{
  toolbar:boolean; settings:Tools; menus:Group[]; save(next:Tools):void
}) {
  const [id,selected]=useState('')
  const [name,rename]=useState('')
  const [list,change]=useState(toolbar?settings.toolbar:[])
  const [error,fail]=useState('')
  const commands=menus.flatMap(group=>group.items)
  const titles:Record<string,string>=toolbar?Object.fromEntries(commands.map(c=>[c.id,c.name])):labels
  const available=toolbar?commands.filter(c=>!list.includes(c.id)).map(c=>c.id):steps
  const limit=toolbar?24:MAX_CUSTOM_ACTION_STEPS
  const [step,choose]=useState('')
  const choice=available.includes(step)?step:available[0]??''
  function load(value:string) {
    const action=settings.actions.find(a=>a.id===value)
    selected(value)
    rename(action?.name??'')
    change(action?.steps??[])
    fail('')
  }
  function persist(next:Tools) {
    try {save(next)} catch {fail('Could not save tools on this device. Check browser storage.')}
  }
  function submit() {
    if(toolbar) return persist({...settings,toolbar:list,show:true})
    const action:CustomAction={id:id||uid(),name:name.trim(),steps:list}
    const issue=problem(action)
    if(issue) return fail(issue)
    if(!id && settings.actions.length>=128) return fail('There are already 128 actions.')
    if(commands.some(c=>c.id!=='custom.'+id && c.name.toLowerCase()===action.name.toLowerCase()))
      return fail('Choose a unique action name.')
    persist({...settings,actions:id?settings.actions.map(a=>a.id===id?action:a):[...settings.actions,action]})
  }
  function remove() {
    if(!id || !confirm('Delete this saved custom action on this device?')) return
    persist({...settings,actions:settings.actions.filter(a=>a.id!==id),
      toolbar:settings.toolbar.filter(key=>key!=='custom.'+id)})
  }
  const input='block mt-1 w-full h-11 rounded border border-neutral-700 bg-[#121212] px-2'
  return <div className="grid gap-3 text-sm">
    {toolbar ? <p>Keep up to 24 commands within reach on this device. Drag the toolbar sideways on narrow screens.</p> : <>
      <p>Run up to {limit} edits as one Undo step. If a step fails, the original clips stay in place.</p>
      <label>Saved custom action<select value={id} className={input} onChange={e=>load(e.target.value)}>
        <option value="">New custom action</option>
        {settings.actions.map(a=><option key={a.id} value={a.id}>{a.name}</option>)}
      </select></label>
      <label>Action name<input type="text" value={name} maxLength={80} className={input} onChange={e=>rename(e.target.value)}/></label>
    </>}
    <div className="flex min-w-0 items-end gap-2">
      <label className="min-w-0 flex-1">{toolbar?'Command':'Edit step'}
        <select className={input} value={choice} onChange={e=>choose(e.target.value)}>
          {available.map(key=><option key={key} value={key}>{titles[key]}</option>)}
        </select>
      </label>
      <button className="action secondary min-h-11" disabled={!choice || list.length>=limit}
        onClick={()=>{change([...list,choice]);fail('')}}>{toolbar?'Pin':'Add step'}</button>
    </div>
    <ol className="max-h-[32dvh] overflow-y-auto">
      {list.map((key,i)=><li className="flex items-center gap-1 border-b border-neutral-800" key={i}>
        <span className="min-w-0 flex-1 text-xs break-words">{i+1}. {titles[key]??'Unavailable command'}</span>
        <button className="tool" aria-label={'Move '+(i+1)+' up'} disabled={!i} onClick={()=>change(reorder(list,i,i-1))}><ArrowUp size={15}/></button>
        <button className="tool" aria-label={'Move '+(i+1)+' down'} disabled={i===list.length-1} onClick={()=>change(reorder(list,i,i+1))}><ArrowDown size={15}/></button>
        <button className="tool" aria-label={'Remove '+(i+1)} onClick={()=>change(list.filter((_,j)=>i!==j))}><X size={15}/></button>
      </li>)}
    </ol>
    {error && <div role="alert" className="text-amber-200">{error}</div>}
    <div className="flex flex-wrap gap-2">
      {id && <button className="action secondary" onClick={remove}>Delete action</button>}
      <button className="action primary flex-1" onClick={submit}>{toolbar?'Save toolbar':'Save custom action'}</button>
    </div>
  </div>
}

export function Toolbar({settings,menus,edit,busy}:{busy:boolean;settings:Tools;menus:Group[];edit():void}) {
  if (!settings.show || !settings.toolbar.length) return null
  const commands=new Map(menus.flatMap(g=>g.items).map(c=>[c.id,c]))
  return <nav className="custom-rail" aria-label="Custom toolbar">
    {settings.toolbar.map(key=>{
      const item=commands.get(key)
      return item && <button key={key} title={item.shortcut||item.name} aria-pressed={item.checked}
        disabled={busy || item.disabled} onClick={()=>item.run()}>{item.name}</button>
    })}
    <button onClick={edit} disabled={busy}>Customize…</button>
  </nav>
}
