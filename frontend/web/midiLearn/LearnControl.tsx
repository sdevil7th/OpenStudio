import { useLayoutEffect, useRef, useState } from 'react'
import { examples, formats, movement, standard, steps, type Encoder, type Format } from './encoder'
import { bindingName, type Message } from './mapping'
import type { MixerInput } from './MixerInput'
import type { Destination } from './targets'

interface Props {
  engine?:MixerInput
  selected:Destination
  saved?:Encoder
  learning:boolean
  pending:boolean
  enabled:boolean
  sample?:Message
}

// Keyed by the selected target. A change in these draft settings never edits
// a working assignment until Learn and, for encoders, explicit confirmation.
export function LearnControl({engine,selected,saved,learning,pending,enabled,sample}:Props) {
  const continuous='read' in selected && selected.kind!=='switch'
  const [relative,choose]=useState(!!saved)
  const [config,set]=useState(saved??standard)
  const actions=useRef<HTMLDivElement>(null)
  const captured=!!sample
  const [up,down]=examples[config.format]
  // Confirmation moves into view once. Subsequent CCs must not fight scrolling.
  useLayoutEffect(()=>{
    if(relative && learning) actions.current?.scrollIntoView({block:'nearest'})
  },[captured,learning,relative])
  const delta=sample ? movement(config,sample.value) : 0
  return <>
    {continuous && <label className="group-destination">Input mode
      <select aria-label="MIDI input mode" value={relative?'relative':'absolute'} disabled={learning || !enabled}
        onChange={e=>choose(e.target.value==='relative')}>
        <option value="absolute">Absolute CC</option>
        <option value="relative">Relative encoder</option>
      </select>
    </label>}
    {relative && continuous && <fieldset disabled={!enabled} className="mb-2">
      <label className="group-destination">Format
        <select aria-label="Encoder format" value={config.format}
          onChange={e=>set({...config,format:e.target.value as Format})}>
          {Object.entries(formats).map(([key,label])=><option key={key} value={key}>{label}</option>)}
        </select>
      </label>
      <p>One step up sends {config.reverse?down:up}. One step down sends {config.reverse?up:down}.</p>
      <label className="group-destination">Step
        <select aria-label="Encoder step" value={config.step}
          onChange={e=>set({...config,step:Number(e.target.value)})}>
          {steps.map(n=><option value={n} key={n}>{n}%</option>)}
        </select>
      </label>
      <div className="flex flex-wrap gap-x-4">
        <label><input type="checkbox" checked={config.reverse}
          onChange={e=>set({...config,reverse:e.target.checked})}/>Reverse direction</label>
        <label><input type="checkbox" checked={config.accelerated}
          onChange={e=>set({...config,accelerated:e.target.checked})}/>Use device acceleration</label>
      </div>
      {!learning && <p>Learn to check the direction and save these settings. Each message moves one step unless device acceleration is on.</p>}
      {learning && <>
        <p>Check one click in each direction. Change the format or reverse direction here. The mix stays unchanged.</p>
        <div role="status" className="rounded bg-neutral-950 px-2 py-2 text-sky-300">
          {sample?bindingName(sample)+' · Value '+sample.value+' → '+(delta>0?'+':'')+Math.round(delta*10)/10+'%':'Waiting for CC…'}
        </div>
        {sample && <button className="action primary mt-2 w-full" onClick={()=>engine?.confirm(config)}>
          Assign encoder</button>}
      </>}
    </fieldset>}
    <div ref={actions} className="flex flex-wrap gap-2">
      <button className={'action grow '+(learning?'secondary':'primary')} disabled={!learning && !enabled}
        onClick={()=>engine?.learn(learning?undefined:selected,continuous && relative)}>
        {learning?'Cancel learn':'Learn control'}</button>
      {pending && <button className="action secondary grow" onClick={()=>engine?.cancel()}>Cancel move</button>}
    </div>
    {continuous && !relative && <p>Match the saved position before moving an absolute knob or fader.</p>}
    {!continuous && <p>Use a momentary pad or CC switch for buttons.</p>}
  </>
}
