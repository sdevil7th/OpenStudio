import {RATE} from '../session'
import type {Pad} from './padSchema'
import {padLimit} from './padSources'

const minimum=RATE/1000
const seconds=(frames:number)=>(frames/RATE).toFixed(3)

export function LoopMarkers({pad,length,change}:{pad:Pad;length:number;change(pad:Pad):void}){
  const {from,to}=pad.cycle??{from:0,to:length}
  const reset=()=>{
    const next={...pad}
    delete next.cycle
    change(next)
  }
  if(length<minimum||length>padLimit||to>length) return <div>
    <p role="status">{to>length?'The source was trimmed. Reset this pad’s loop markers.':'Choose a sample from 1 ms to 30 seconds to set loop markers.'}</p>
    {pad.cycle && <button className="choice" onClick={reset}>Reset loop markers</button>}
  </div>
  if(!pad.loop) return null
  const marker=(label:string,value:number,min:number,max:number,update:(frames:number)=>void)=>
    <label className="block">{label} · {seconds(value)} s
      <input type="range" className="block h-11 w-full" aria-label={label} min={min} max={max} value={value}
        aria-valuetext={seconds(value)+' seconds'} onChange={e=>update(+e.target.value)}/>
    </label>
  return <details>
    <summary className="min-h-11 cursor-pointer">Loop markers · {seconds(from)}–{seconds(to)} s</summary>
    <p>The first pass plays from the sample start. Later passes repeat between the markers. Times refer to the original pitch.</p>
    {marker('Loop start',from,0,to-minimum,from=>change({...pad,cycle:{from,to}}))}
    {marker('Loop end',to,from+minimum,length,to=>change({...pad,cycle:{from,to}}))}
    <button className="choice" disabled={!pad.cycle} onClick={reset}>Reset loop markers</button>
  </details>
}
