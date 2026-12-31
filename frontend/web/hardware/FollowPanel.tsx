import {useRef,useState,useEffect} from 'react'
import {inputSupported} from '../instruments/controllerInput'
import {findClocks} from './clockPort'
import { Locate } from './Locate'
import type { Session } from '../session'
import type {Follow} from './follow'

export function FollowPanel({value,change,doc,seek}:{doc:Session;seek?:(frame:number)=>void;value?:Follow;change(v?:Follow):void}){
  const [ports,list]=useState<Follow[]>([])
  const [message,report]=useState('')
  const owner=useRef<AbortController|undefined>(undefined)
  useEffect(()=>()=>owner.current?.abort(),[])
  async function find(){
    owner.current?.abort()
    const token=owner.current=new AbortController()
    list([]);report('Looking for inputs…')
    try{
      const inputs=await findClocks(token.signal)
      if(token.signal.aborted) return
      const options:Follow[]=[]
      for(const p of inputs.inputs.values()) if(p.state==='connected' && p.id)
        options.push({id:p.id,name:p.name??'',start:'transport'})
      list(options);report(options.length?'':'No MIDI inputs found.')
    }catch{if(!token.signal.aborted) report('MIDI input unavailable. Check permissions.')}
    finally{token.abort()}
  }
  const replacement=ports.find(p=>p.id===value?.id && p.name!==value.name)
  return <>
    <p>Follow a drum machine or sequencer. Turn Send sync off on every output first.</p>
    <button className="action secondary w-full" disabled={!inputSupported()} onClick={()=>void find()}>Find sync inputs</button>
    {message&&<p role="status">{message}</p>}
    {(ports.length>0||value)&&<label className="block">Follow MIDI input
      <select className="action block w-full" aria-label="Follow MIDI input" value={value?.id??''} onChange={e=>change(ports.find(p=>p.id===e.target.value))}>
        <option value="">Off · internal clock</option>
        {value&&(replacement||!ports.some(p=>p.id===value.id))&&
          <option value={value.id} disabled={!!replacement}>{value.name||'Unnamed input'}{replacement?' (changed)':''}</option>}
        {ports.map((p,i)=>p!==replacement&&<option key={p.id} value={p.id}>{p.name||'Input '+(i+1)}</option>)}
      </select>
    </label>}
    {value&&replacement&&<div className="grid min-w-0 gap-2">
      <p role="status">A different device is using this input. Confirm it before following its clock.</p>
      <button className="action secondary w-full whitespace-normal [overflow-wrap:anywhere]"
        onClick={()=>change({...value,name:replacement.name})}>Use {replacement.name||'unnamed input'}</button>
    </div>}
    {value&&<>
      <label className="block">When I press Play
        <select className="action block w-full" aria-label="Clock start mode" value={value.start} onChange={e=>change({...value,start:e.target.value as Follow['start']})}>
          <option value="transport">Wait for Start or Continue</option>
          <option value="pulse">Use incoming pulses immediately</option>
        </select>
      </label>
      {value.start==='transport'&&<Locate key={JSON.stringify([value.id,value.name])} doc={doc} source={value} seek={seek}/>}
      <label className="block">Playback speed
        <select aria-label="Playback speed" className="action block w-full" value={value.varispeed?'tape':'pitch'}
          onChange={e=>change({...value,varispeed:e.target.value==='tape'})}>
          <option value="pitch">Preserve pitch</option>
          <option value="tape">Varispeed · pitch follows speed</option>
        </select>
      </label>
      <p>Apply and press Play or Record to arm. Recording waits for the clock and fits the take to project time. Choose Preserve pitch to keep the input key. Punch starts with a lead-in. Start the source within 30 seconds. Keep its tempo between half and twice the project tempo. External Stop ends playback. Press Play again to rearm.</p>
    </>}
  </>
}
