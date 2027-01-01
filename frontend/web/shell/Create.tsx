import {useEffect,useState} from 'react'
import {AudioLines,Drum,Guitar,Headphones,Import,Mic,Piano,SquareStack} from 'lucide-react'
import type {Host} from '../host'
import type {Snapshot,Version} from '../library'
import {checkVersion} from '../projectLibrary'
import {clock} from '../session'

const tools={
  Practice:{metronome:'Metronome',tuner:'Tuner',input:'Input & latency',hardware:'MIDI routing'},
  Compose:{starters:'Starter Library',beats:'Beat library',chords:'Chord track',cues:'Lyrics & captions'},
  Produce:{balance:'Balance tracks',mastering:'Mastering',analysis:'Notes & stems',process:'FX, pitch & NAM'},
}
type Category=keyof typeof tools
type Section='manage-tracks'|'instrument'|'pads'|'versions'|'project'|'collaboration'|'artist'|'templates'|'guitar'|'bass'|'kit'|'range'
  |{[K in Category]:keyof typeof tools[K]}[Category]
interface Props {
  host:Host; start:number; space:number; playable:boolean; canEdit:boolean; selected:boolean
  open(id:Section):void; record():void; importFile():void; quick?:()=>void; fresh():void
  restore(state:Snapshot):Promise<void>
}

export function Create({host,start,space,playable,canEdit,selected,open,record,importFile,quick,fresh,restore}:Props){
  const [category,filter]=useState<Category>('Compose')
  const [recent,list]=useState<Version[]>([])
  const [warning,warn]=useState('')
  const [busy,wait]=useState(false)
  useEffect(()=>{
    let alive=true
    void host.versions().then(rows=>{
      if(alive)list(rows.filter(v=>!v.trashed&&!v.template&&!v.hiddenRecent).slice(0,6))
    }).catch(()=>{if(alive)warn('Cannot read local versions.')})
    return()=>{alive=false}
  },[host])
  async function clearRecent(){
    if(!confirm('Clear the recent list? All saved versions stay in Project library.')) return
    wait(true)
    try{await host.versions({clearRecent:true});list([])}
    catch{warn('Could not clear recent versions. Try again.')}
    finally{wait(false)}
  }
  async function load(v:Version){
    wait(true)
    try{await restore(checkVersion(v,await host.version(v.id)))}
    catch(e){warn(e instanceof Error?e.message:'Could not open that version.')}
    finally{wait(false)}
  }
  return <fieldset className="studio-create min-w-0 text-sm" disabled={busy} data-saving={busy}>
    <p className="mb-3 text-xs text-zinc-300">At {clock(start)} · {clock(space).slice(0,5)} available. Use headphones for overdubs.</p>
    <div className="grid grid-cols-2 gap-2">
      <button className="action primary" onClick={record}><Mic size={17}/>Record a new take</button>
      <button className="action secondary" onClick={importFile}><Import size={17}/>Import from device</button>
      <button className="action secondary" onClick={()=>open('guitar')}><Guitar size={17}/>Guitar</button>
      <button className="action secondary" onClick={()=>open('bass')}><AudioLines size={17}/>Bass</button>
      <button className="action secondary" onClick={()=>open('instrument')}><Piano size={17}/>Instruments & drums</button>
      <button className="action secondary" onClick={()=>open('kit')}><Drum size={17}/>Drum machine</button>
      <button className="action secondary" onClick={()=>open('pads')}><SquareStack size={17}/>Sample pads</button>
      <button className="action secondary" onClick={()=>open('input')}><Headphones size={17}/>Monitor & NAM</button>
    </div>
    {quick && <button className="choice" onClick={quick}>Quick recorder and saved takes</button>}
    <div className="my-3 flex items-center justify-between">
      <strong>Recent versions</strong>
      <button className="text-choice text-sky-300" onClick={()=>open('versions')}>Project library</button>
    </div>
    {warning && <p role="alert">{warning}</p>}
    {!!recent.length && <div className="mb-3 flex gap-2 overflow-auto">{recent.map(v=>
      <button key={v.id} className="w-44 shrink-0 rounded border border-neutral-600 bg-neutral-800 p-3 text-left" onClick={()=>void load(v)}>
        <span className="block truncate">{v.name}</span><small className="text-zinc-400">{new Date(v.saved).toLocaleString()} · {v.id.slice(0,8)}</small>
      </button>)}</div>}
    {!!recent.length&&<button className="text-choice mb-2" onClick={()=>void clearRecent()}>Clear recent list</button>}
    <div className="mb-2 grid grid-cols-2 gap-1">
      <button className="action secondary" onClick={fresh}>Start new project</button>
      <button className="action secondary" onClick={()=>open('project')}>Project Settings</button>
    </div>
    <div className="my-2 grid grid-cols-3 gap-1 border-t border-neutral-700 pt-3">
      {(Object.keys(tools) as Category[]).map(c=><button className="text-choice rounded aria-pressed:bg-sky-900" key={c}
        aria-pressed={category===c} onClick={()=>filter(c)}>{c}</button>)}
    </div>
    <div className="grid grid-cols-2 gap-1">
      {Object.entries(tools[category]).map(([id,title])=>
        <button key={id} className="action secondary" disabled={category==='Produce'&&
          (id==='analysis'?!selected:id==='process'?!canEdit:!playable)} onClick={()=>open(id as Section)}>{title}</button>)}
    </div>
    {category==='Produce'&&!canEdit&&<p className="my-2 text-xs text-neutral-400">Select one unlocked clip for FX or stems.</p>}
    <button className="choice" onClick={()=>open('manage-tracks')}>Manage tracks</button>
    <button className="choice" onClick={()=>open('templates')}>Project templates</button>
    <button className="choice" onClick={()=>open('collaboration')}>Private collaboration</button>
    <button className="choice" onClick={()=>open('artist')}>Artist preview</button>
  </fieldset>
}
