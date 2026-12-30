import type {Snapshot} from '../library'
import { LiveKeys } from './LiveKeys'
import { useState } from 'react'
import { checkBank, sampleKey, type Pad, type PadBank } from './padBank'
import { pitchName } from './pattern'

const field='min-h-11 w-full min-w-0 rounded border border-neutral-600 bg-neutral-950 px-2'
const labels={root:'Root note',low:'Lowest note',high:'Highest note',soft:'Minimum velocity',hard:'Maximum velocity'}
export function SampleKeys({state,stop,bank,index,change,trigger}:{
  state:Snapshot; stop():void; bank:PadBank; index:number; change(p:Pad):void; trigger(p:Pad,insert:boolean):void
}) {
  const pad=bank[index]!
  const [note,select]=useState(pad.keys?.root??60)
  const [velocity,strike]=useState(pad.keys?.hard??100)
  const [error,warn]=useState('')
  const [fields,set]=useState(()=>{
    const k=pad.keys??{root:60,low:48,high:72,soft:1,hard:127}
    return {root:String(k.root),low:String(k.low),high:String(k.high),soft:String(k.soft),hard:String(k.hard)}
  })
  function assign() {
    const {root,low,high,soft,hard}=fields
    const keys={root:+root,low:+low,high:+high,soft:+soft,hard:+hard}
    const replacement={...pad,keys}
    try {
      if (Object.values(fields).some(v=>!v.trim())) throw Error('Enter all five numbers.')
      checkBank(bank.map((p,i)=>i===index?replacement:p))
      change(replacement)
      select(keys.root)
      strike(keys.hard)
      warn('')
    } catch(e) { warn(e instanceof Error?e.message:'Check the key range.') }
  }
  const key=sampleKey(bank,note,velocity)
  return <details>
    <summary className="cursor-pointer py-3">Sample keyboard · {bank.filter(p=>p?.keys).length} ranges</summary>
    <p>Set a root for pad {index+1}. Map up to one octave on each side. Split velocities between pads to play soft and loud samples on the same key.</p>
    <div className="my-2 grid grid-cols-2 gap-2">
      {(Object.keys(labels) as (keyof typeof labels)[]).map(k=><label key={k}>{labels[k]}
        <input className={field} type="number" min={k==='soft'||k==='hard'?1:0} max={127} value={fields[k]}
          onChange={e=>set({...fields,[k]:e.target.value})}/>
      </label>)}
    </div>
    <button className="choice" onClick={assign}>Assign key range</button>
    {pad.keys && <button className="choice" onClick={()=>{
      const next={...pad}
      delete next.keys
      change(next)
      warn('')
    }}>Remove key range</button>}
    {error && <p role="alert" className="text-amber-300">{error}</p>}
    <label>Keyboard note<select className={field} value={note} onChange={e=>select(+e.target.value)}>
      {Array.from({length:128},(_,n)=><option key={n} value={n}>{pitchName(n,false)} · {n}</option>)}
    </select></label>
    <label>Key velocity · {velocity}<input className="block h-11 w-full" aria-label="Key velocity" type="range"
      min={1} max={127} value={velocity} onChange={e=>strike(+e.target.value)}/></label>
    <p role="status">{key?'Pad '+(key.index+1)+' · '+key.pad.shift+' semitones':'No sample for this note and velocity.'}</p>
    <button className="choice" disabled={!key} onClick={()=>key && trigger(key.pad,false)}>Play key</button>
    <button className="choice" disabled={!key} onClick={()=>key && trigger(key.pad,true)}>Insert key at playhead</button>
    <LiveKeys state={state} stop={stop} bank={bank} note={note} velocity={velocity}/>
    <p>Save pad bank to keep these assignments. Loop markers follow the pitch of the key. At lower pitches the sample may exceed the 48-second limit. Shorten the source or raise the pitch.</p>
  </details>
}
