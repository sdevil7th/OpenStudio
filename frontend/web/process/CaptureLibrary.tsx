import {useEffect,useRef,useState} from 'react'
import {Star,Trash2} from 'lucide-react'
import {ampLibrary,ampLimit,localAmp,type LibraryState,type LocalAmp} from './ampStorage'
import type {NamProfile} from './nam'

interface Props {
  active?:{name:string;hash:string;profile:NamProfile;file?:File}
  expected?:string
  monitor?:boolean
  load:(amp:LocalAmp)=>void
}

export function CaptureLibrary({active,expected,load,monitor}:Props) {
  const [items,show]=useState<LocalAmp[]>([])
  const [query,filter]=useState('')
  const [damaged,count]=useState(0)
  const [pending,wait]=useState(false)
  const [message,report]=useState('')
  const generation=useRef(0)
  useEffect(()=>()=>{generation.current++},[])
  async function update(run:()=>Promise<LibraryState>,notice=''){
    const token=++generation.current
    wait(true)
    report('')
    try {
      const result=await run()
      if(generation.current===token){show(result.amps);count(result.damaged);report(notice)}
    }catch(error){
      if(generation.current===token) report(error instanceof Error && error.name==='Error'?
        error.message:'Local amp storage unavailable. Load the .nam file directly.')
    }finally{if(generation.current===token)wait(false)}
  }
  const text=query.toLowerCase().trim()
  const available=items.filter(a=>(a.name+' '+a.profile+' '+a.hash).toLowerCase().includes(text))
  const file=active?.file
  return <details onToggle={e=>{if(e.currentTarget.open)void update(()=>ampLibrary())}}>
    <summary className="cursor-pointer min-h-11 py-3">Amps on this device</summary>
    <fieldset className="min-w-0 grid gap-2" disabled={pending}>
      {monitor?<p className="text-xs text-zinc-400">Test a device copy with the current cabinet. Confirm headphones again before listening. Manage saved amps in Effects, pitch &amp; NAM.</p>:
      <p>Save up to {ampLimit} private copies. Projects keep the fingerprint only. Removing a copy leaves your original file and the loaded sound intact.</p>}
      {!monitor && file && active && !items.some(a=>a.hash===active.hash) &&
        <button className="min-h-11" onClick={()=>void update(async()=>ampLibrary({
          add:await localAmp(file,active.hash,active.profile)
        }),'Amp saved on this device.')}>Save current amp here</button>}
      {items.length>0 && <input className="choice min-h-11 min-w-0 w-full" type="search" aria-label="Find a saved amp"
        placeholder="Name, profile or fingerprint" value={query} onChange={e=>filter(e.target.value)}/>}
      {expected && !active && <p>Re-link only the matching fingerprint. Remove the amp link to change models.</p>}
      {available.map(a=>{
        const label=a.name+' '+a.hash.slice(0,12)
        const linked=active?.hash===a.hash
        return <div key={a.hash} className="rounded border border-neutral-700 p-2 min-w-0">
          <p className="break-all"><bdi>{a.name}</bdi> · {a.profile==='A1'?'A1 WaveNet':'LSTM 1×3'} · {a.hash.slice(0,12)}</p>
          {monitor?<button className="action secondary w-full" aria-label={'Test saved amp '+label}
            onClick={()=>load(a)}>{a.favorite && <Star size={16} fill="currentColor"/>}Test saved amp</button>:
          <div className="fx-line flex-wrap">
            <button className="min-h-11" disabled={linked || (!!expected && expected!==a.hash)}
              onClick={()=>load(a)}>{linked?'Loaded':expected?'Re-link amp':'Use amp'}</button>
            <button className="min-h-11 min-w-11" aria-label={'Favorite '+label} aria-pressed={a.favorite}
              onClick={()=>void update(()=>ampLibrary({hash:a.hash,favorite:!a.favorite}))}>
              <Star size={17} fill={a.favorite?'currentColor':'none'}/></button>
            <button className="min-h-11 min-w-11" aria-label={'Forget '+label} onClick={()=>{
              if(confirm('Remove the device copy of '+label+'? Keep the original file for any saved project links.'))
                void update(()=>ampLibrary({remove:a.hash}),'Removed this device copy.')
            }}><Trash2 size={17}/></button>
          </div>}
        </div>
      })}
      {monitor && damaged>0 && <p>{damaged} unreadable copies. Manage them in Effects, pitch &amp; NAM.</p>}
      {!monitor && damaged>0 && <button className="min-h-11" onClick={()=>{
        if(confirm('Forget unreadable amp copies on this device? Keep original files to re-link any projects.'))
          void update(()=>ampLibrary({forgetDamaged:true}),'Removed damaged device copies.')
      }}>Forget damaged copies · {damaged}</button>}
      {!pending && !message && !available.length && !damaged && <p>{text?'No matching amp.':'No saved amps.'}</p>}
      {(pending||message) && <p aria-live="polite">{pending?'Checking device library…':message}</p>}
    </fieldset>
  </details>
}
