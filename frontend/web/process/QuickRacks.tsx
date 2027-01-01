import {useState} from 'react'
import {Slider} from './Slider'
import {rackMacro,type Macro,type Target} from './macro'
import {pairId,readPairs,recallPair,writePairs,type PairEdit,type PairList} from './macroStorage'
import type {Reply} from './render.worker'
import {Star} from 'lucide-react'
import {defaults} from './devices'
import {rackDefaults,type Rack} from './rack'
import {readPreset,type Preset} from './preset'

const cleanup={...defaults.gate,mode:1,threshold:-44,range:-18,release:160,lowCut:90}
export const patches:Record<string,Partial<Rack>>={
  'Voice cleanup':{gate:cleanup,bass:-3,threshold:-16,ratio:2},
  'Clear lead vocal':{bass:-2,treble:3,threshold:-18,ratio:3,room:9},
  'Vocal double':{modulation:{...defaults.modulation,rate:.55,depth:21,mix:22},room:8},
  'Voice on tape':{bass:1,treble:-2,threshold:-16,ratio:2,saturator:{...defaults.saturator,mix:35}},
  'Phone vocal':{bass:-12,mid:6,treble:-10,threshold:-19,ratio:4,output:-2},
  'Guitar space':{delay:21,time:325,feedback:36,room:19,decay:2.7,output:-2},
  'Guitar grit':{mid:2,saturator:{...defaults.saturator,drive:10,mix:57},room:7},
  'Bass anchor':{bass:2,mid:1,threshold:-19,ratio:4,output:-1},
  'Drum room':{room:19,decay:.6,threshold:-11,ratio:2},
  'Keys after dark':{treble:-3,room:16,delay:12,time:390,decay:2},
}
const key='studio.rack-stars.v1'
function read(){
  try{
    const items=JSON.parse(localStorage.getItem(key)??'[]')
    if(Array.isArray(items))return new Set<string>(items.filter(k=>typeof k==='string'&&Object.hasOwn(patches,k)))
  }catch{/* Device preferences can be unavailable. */}
  return new Set<string>()
}

interface Draft {
  preset:Preset
  capture?:Extract<Reply,{kind:'capture'}>
  cab?:Extract<Reply,{kind:'cabinet'}>
}
export function QuickRacks({draft,apply}:{draft:Draft;apply(p:Draft):void}){
  const current=draft.preset
  // Retain just one pre-browse draft, including already linked local amp files.
  const [preview,setPreview]=useState<{name:string;rack:Rack;previous:Draft}>()
  const selected=preview?.rack===current.rack&&!current.chain&&!current.amp&&!current.cabinet ? preview : undefined
  const [term,search]=useState('')
  const [saved,only]=useState(false)
  const [stars,update]=useState(read)
  const [notice,report]=useState('')
  const found=Object.keys(patches).filter(k=>(!saved||stars.has(k))&&k.toLowerCase().includes(term.toLowerCase().trim()))
  function load(name:string){
    if(selected?.name===name){
      apply(selected.previous)
      setPreview(undefined)
      report('Previous rack restored.')
      return
    }
    const next=readPreset({version:1,rack:{...rackDefaults,...patches[name]}})
    setPreview({name,rack:next.rack,previous:selected?.previous??draft})
    apply({preset:next})
    report('')
  }
  return <details className="quick-racks">
    <summary>Browse FX presets</summary>
    <p>Choose a preset to replace the draft rack. Tap it again to restore the previous rack. With live preview enabled, playback continues until the new render is ready. External amp and cabinet files need a separate render.</p>
    <div className="flex flex-wrap gap-1 py-2">
      <input type="search" aria-label="Search FX" placeholder="Voice, guitar, keys…" className="h-11 min-w-0 flex-1 bg-black px-2" value={term} onChange={e=>search(e.target.value)}/>
      <button aria-pressed={saved} onClick={()=>only(!saved)}>Favorites</button>
    </div>
    {selected&&<p role="status">{selected.name} loaded. Apply keeps the rendered sound.</p>}
    {notice&&<p role="status">{notice}</p>}
    <div className="grid grid-cols-1 gap-1 py-2 sm:grid-cols-2">
      {found.map(name=><div key={name} className="flex gap-1">
        <button className="grow" aria-pressed={selected?.name===name} onClick={()=>load(name)}>{name}</button>
        <button aria-label={'Favorite '+name} aria-pressed={stars.has(name)} onClick={()=>{
          const next=new Set(stars)
          if(next.has(name))next.delete(name)
          else next.add(name)
          update(next)
          try{localStorage.setItem(key,JSON.stringify([...next]))}
          catch{report('Favorites will only last until this rack closes.')}
        }}><Star size={16} fill={stars.has(name)?'currentColor':'none'}/></button>
      </div>)}
    </div>
    {!found.length&&<p>No matching presets.</p>}
  </details>
}

function Assignments({macro,value,change}:{macro:Macro;value:number;change(next:Macro):void}){
  const [id,select]=useState('')
  const [draft,edit]=useState<{owner:Target;from:string;to:string;curve:string}>()
  const [feedback,report]=useState<{owner:Macro;message:string;failed?:boolean}>()
  const target=macro.targets.find(t=>t.id===id)??macro.targets.find(t=>t.from!==t.to)!
  const form=draft?.owner===target?draft:{
    owner:target,from:String(target.from),to:String(target.to),curve:String(target.curve),
  }
  function reset(){
    report(undefined)
    edit(undefined)
  }
  function commit(hold:boolean){
    report(undefined)
    try{
      if(!hold&&Number(form.from)===Number(form.to))throw Error('Choose two different endpoints or hold this control.')
      const next=hold?macro.hold(target.id,value):
        macro.assign(target.id,Number(form.from),Number(form.to),Number(form.curve))
      select(target.id)
      edit(undefined)
      change(next)
      report({owner:next,message:target.name+(hold?' held at its current value.':' assigned.')})
    }catch(e){report({owner:macro,failed:true,message:e instanceof Error?e.message:'Choose valid endpoints for this control.'})}
  }
  return <details className="fx-library">
    <summary>Control assignments · {macro.changed.length}</summary>
    <p>Choose the values at A and B. Reverse them for a falling range. Curve 1 is linear. Higher values change slowly near A.</p>
    <label className="mt-2 block text-sm">Assignment target
      <select className="truncate" value={target.id} onChange={e=>{reset();select(e.target.value)}}>
        {macro.targets.map(t=><option key={t.id} value={t.id}>{t.name}{t.from===t.to?'':' · Linked'}</option>)}
      </select>
    </label>
    <form className="mt-2 grid min-w-0 gap-2 text-sm" onSubmit={e=>{e.preventDefault();commit(false)}}>
      <p>{target.min} to {target.max} · Step {target.step} · Curve 0.25 to 4</p>
      <div className="grid min-w-0 grid-cols-2 gap-2">
        {(['from','to','curve'] as const).map(field=>{
          const curve=field==='curve'
          return <label key={field} className="min-w-0">{curve?'Curve':field==='from'?'Value at A':'Value at B'}
            <input type="number" required step="any" min={curve?.25:target.min} max={curve?4:target.max}
              inputMode={curve||target.min>=0?'decimal':undefined}
              value={form[field]} onChange={e=>{report(undefined);edit({...form,[field]:e.target.value})}}/>
          </label>
        })}
        <button className="self-end" type="button" onClick={()=>{
          report(undefined);edit({...form,from:form.to,to:form.from})
        }}>Reverse range</button>
      </div>
      <button type="submit">Set assignment</button>
      <button type="button" disabled={target.from===target.to||macro.changed.length===1} onClick={()=>commit(true)}>Hold current value</button>
    </form>
    <p>Hold removes this assignment and keeps the knob at the current setting. Keep at least one control linked. Changes stop preview.</p>
    {feedback?.owner===macro&&<p role={feedback.failed?'alert':'status'}>{feedback.message}</p>}
  </details>
}
function SavedPairs({macro,preset,recall}:{macro?:Macro;preset:Preset;recall(next:Macro):void}){
  const [library,setLibrary]=useState<PairList>()
  const [name,setName]=useState('')
  const [pending,confirm]=useState<PairEdit>()
  const [writing,setWriting]=useState(false)
  const [error,warn]=useState('')
  const [notice,announce]=useState('')
  const selected=library?.names.find(n=>pairId(n)===pairId(name))
  const approval=pending&&(pending.action==='delete'||pending.macro===macro)?pending:undefined

  function clear(){
    confirm(undefined)
    announce('')
    warn('')
  }
  function fail(reason:unknown){
    warn(reason instanceof Error&&!(reason instanceof DOMException)
      ?reason.message:'Device storage unavailable. Your active macro is unchanged.')
  }
  function refresh(){
    clear()
    try{setLibrary(readPairs(localStorage))}
    catch(reason){setLibrary(undefined);fail(reason)}
  }
  function load(){
    if(!library||!selected||writing)return
    clear()
    try{
      recall(recallPair(localStorage,library,selected,preset))
      announce('Recalled '+selected+' at A. Render to listen.')
    }catch(reason){fail(reason)}
  }
  async function save(edit:PairEdit){
    if(!library||writing)return
    clear()
    setWriting(true)
    try{
      setLibrary(await writePairs(library,name,edit))
      setName(edit.action==='delete'?'':name.trim())
      announce(edit.action==='delete'?'Saved pair removed. Active controls are unchanged.':'A and B saved on this device.')
    }catch(reason){fail(reason)}
    finally{setWriting(false)}
  }
  return <details className="fx-library" onToggle={event=>{
    if(event.currentTarget.open&&!writing)refresh()
    else confirm(undefined)
  }}>
    <summary>Saved macro pairs</summary>
    <p>Keep up to 32 pairs on this device, outside projects. Only controls and file fingerprints are stored. Recall replaces the draft controls at A and stops preview.</p>
    {macro&&!!Object.keys(macro.curves).length&&<p className="text-amber-200">Saving a curve requires this version of Studio or newer to open the saved pairs.</p>}
    {library&&<fieldset disabled={writing} className="min-w-0">
      {!!library.names.length&&<select aria-label="Saved pair" className="truncate" value={selected??''}
        onChange={event=>{clear();setName(event.target.value)}}>
        <option value="">New pair…</option>
        {library.names.map(n=><option key={n} value={n}>{n}</option>)}
      </select>}
      <input aria-label="Pair name" placeholder="Pair name" autoComplete="off" maxLength={64}
        value={name} onChange={event=>{clear();setName(event.target.value)}}/>
      {selected&&<p>{approval?(approval.action==='delete'?'Delete ':'Replace '):'Saved pair · '}<bdi>{selected}</bdi>{approval?'?':''}</p>}
      <div className="fx-line flex-wrap">
        {approval?<><button onClick={()=>void save(approval)}>{approval.action==='delete'?'Confirm pair deletion':'Confirm pair replacement'}</button>
          <button onClick={clear}>Cancel</button></>:selected?<>
          <button onClick={load}>Recall pair at A</button>
          <button disabled={!macro} onClick={()=>macro&&confirm({action:'replace',macro})}>Replace pair</button>
          <button onClick={()=>confirm({action:'delete'})}>Delete pair</button>
        </>:<button disabled={!macro||!name.trim()} onClick={()=>macro&&void save({action:'add',macro})}>Save pair</button>}
      </div>
    </fieldset>}
    {notice&&<p aria-live="polite">{notice}</p>}
    {error&&<><p role="alert">{error}</p><button onClick={refresh}>Reload pairs</button></>}
  </details>
}

// Keep endpoints in the processor while the keyed tab contents remount.
// The generated setting is an ordinary preset and never embeds a file.
export function useRackMacro(preset:Preset,apply:(next:Preset)=>void){
  const [start,capture]=useState<Preset>()
  const [pair,link]=useState<{macro:ReturnType<typeof rackMacro>;last:Preset;value:number}>()
  const [error,warn]=useState('')
  const active=pair&&pair.last.rack===preset.rack&&pair.last.blend===preset.blend&&
    pair.last.chain===preset.chain&&pair.last.amp?.hash===preset.amp?.hash&&
    pair.last.amp?.drive===preset.amp?.drive&&pair.last.amp?.trim===preset.amp?.trim&&
    pair.last.cabinet?.hash===preset.cabinet?.hash&&pair.last.cabinet?.mix===preset.cabinet?.mix
  function first(next?:Preset){
    capture(next)
    link(undefined)
    warn('')
  }
  function second(){
    if(!start)return
    try{
      const linear=rackMacro(start,preset)
      const curves=Object.fromEntries(linear.targets.filter(t=>t.from!==t.to&&pair?.macro.curves[t.id]!==undefined)
        .map(t=>[t.id,pair!.macro.curves[t.id]]))
      link({macro:Object.keys(curves).length?rackMacro(start,preset,undefined,curves):linear,last:preset,value:100})
      warn('')
    }catch(e){warn(e instanceof Error?e.message:'Check both rack settings.')}
  }
  return <details className="min-w-0">
    <summary className="min-h-11 cursor-pointer py-3">Rack macro{active?' · '+pair.value+'%':start?' · A captured':''}</summary>
    <p>Capture A, adjust controls or load a matching preset, then capture B. Move between them with one slider.</p>
    <div className="fx-line flex-wrap">
      <button className="min-h-11" onClick={()=>first(preset)}>{start?'Replace A':'Capture A'}</button>
      <button className="min-h-11" disabled={!start} onClick={second}>{pair?'Replace B':'Capture B'}</button>
      {start&&<button className="min-h-11" onClick={()=>first()}>Clear macro</button>}
    </div>
    {error&&<p role="alert">{error}</p>}
    {active?<div className="min-w-0">
      <Slider name="A to B" value={pair.value} unit="%" min={0} max={100} update={value=>{
        const last=pair.macro.at(value)
        apply(last)
        link({...pair,value,last})
      }}/>
      <p className="wrap-anywhere">Linked controls · {pair.macro.changed.join(', ')}</p>
      <Assignments macro={pair.macro} value={pair.value} change={macro=>{
        const last=macro.at(pair.value)
        apply(last)
        capture(macro.at(0))
        link({macro,last,value:pair.value})
        warn('')
      }}/>
    </div>:pair&&<p role="status">The rack changed. Replace B with these settings to continue.</p>}
    <p>Render to listen. Apply saves the current settings. Save the pair below to reuse both endpoints.</p>
    <SavedPairs preset={preset} macro={active?pair.macro:undefined} recall={macro=>{
      const last=macro.at(0)
      apply(last)
      capture(last)
      link({macro,last,value:0})
      warn('')
    }}/>
  </details>
}
