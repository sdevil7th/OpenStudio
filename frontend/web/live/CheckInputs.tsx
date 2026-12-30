import {useEffect,useState} from 'react'
import {patchPins,type InputRoute} from './input'
import {comparePins} from './pinMeter'
import type {PinLevels} from './checkPins'

export function CheckInputs({input,test,running}:{
  input:InputRoute
  test:(report:(levels:PinLevels)=>void)=>void
  running:boolean
}){
  const [seen,display]=useState<PinLevels & {highest:number[]}>()
  const [target,choose]=useState(0)
  const pins=input.mode==='stereo'?patchPins(input.patch):[]
  useEffect(()=>{display(undefined);choose(0)},[input])
  function begin(){
    display(undefined)
    test(levels=>display(old=>({...levels,highest:levels.pins.map((_,i)=>Math.max(old?.highest[i]??0,levels.peaks[i]))})))
  }
  return <section aria-label="Input signal check" className="min-w-0">
    {pins.length>1&&<label className="mb-1 block">Expected input
      <select className="choice w-full min-w-0" value={target}
        onChange={e=>{choose(Number(e.target.value));display(undefined)}}>
        <option value={0}>Compare all selected inputs</option>
        {pins.map((pin,i)=><option key={pin} value={pin}>Input {pin} · {input.separate?'Position '+(i+1):i?'Right':'Left'}</option>)}
      </select>
    </label>}
    {target>0&&<p className="mb-1 text-xs text-sky-200">Send one signal to input {target}. Compare the highest peak after stopping. Browser numbers can differ from physical connections.</p>}
    <button type="button" className="choice" onClick={begin}>Check input levels · 10 s</button>
    <p className="text-xs text-zinc-400">Uses the microphone without recording or playing sound. Test one selected input at a time.</p>
    {seen && <div className="my-1 rounded border border-neutral-700 p-2 text-xs">
      <p className="mb-1 break-words text-neutral-300">{running?'Live':'Last check'} · {seen.label}</p>
      {seen.pins.map((pin,i)=>{
        const peak=seen.highest[i]
        const name=input.mode==='mono'?'Mono':'Input '+pin
        const level=running?seen.peaks[i]:peak
        const label=peak>=1?'Clipped':peak===0?'Silent':Math.round(20*Math.log10(peak))+' dBFS'
        return <div key={pin} className="flex min-h-7 items-center gap-2">
          <span className="w-14">{name}</span>
          <meter aria-label={name+' level'} className="min-w-0 flex-1" min={-72} max={0} high={-3}
            optimum={-18} value={Math.max(-72,Math.min(0,20*Math.log10(level||1e-6)))}/>
          <span className={'w-20 text-right tabular-nums '+(peak>=1?'text-red-300':'text-neutral-200')}>{label}</span>
        </div>
      })}
      {!running && seen.pins.length>1 && <p role="status" className="mt-1 text-sky-200">{comparePins(seen.pins,seen.highest,target||undefined)}</p>}
      <p className="mt-1 text-neutral-300">{seen.format}</p>
      <p className="mt-1 text-neutral-400">Numbers show the highest level. Lower input gain if a channel clips.</p>
    </div>}
  </section>
}
