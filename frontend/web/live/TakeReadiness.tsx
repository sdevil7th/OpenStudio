import { useEffect, useState } from 'react'
import { RATE, clock } from '../session'
import { recordPlan, type TakePlan } from './recordPlan'
import { deviceShift, inputName, type InputRoute } from './input'

export function TakeReadiness({plan,input,jump,clear}:{
  plan:TakePlan
  input:InputRoute
  jump(section:'input'|'monitor'|'delay'):void
  clear():void
}){
  const [space,update]=useState<StorageEstimate>()
  useEffect(()=>{
    let mounted=true
    async function estimate(){
      try {
        const result=await navigator.storage?.estimate?.()
        if(mounted) update(result)
      }catch { /* Unsupported or private storage. Show only the project bound. */ }
    }
    void estimate()
    return ()=>{mounted=false}
  },[])
  const status=recordPlan(plan,input,space)
  const measurement=input.correction?.calibration
  const duration=status.frames===undefined?'':status.frames<48?'<1 ms':
    status.frames<RATE?clock(status.frames):clock(status.frames).slice(0,5)
  return <div className="min-w-0 space-y-1" role="group" aria-label="Next recording">
    <div className="break-words text-sm font-medium text-neutral-100">
      {input.deviceLabel || (input.device?'Selected device':'System input')} · {inputName(input)}
    </div>
    <div aria-live="polite" className={status.error?'text-amber-200':'text-sky-200'}>
      {status.error ?? (plan.punchEnd!==undefined?'Punch length':status.estimated?'Estimated maximum':'Project limit')+
        ' · '+duration}
    </div>
    <p className="text-xs text-neutral-400">Keep Studio visible and the screen unlocked. Switching apps stops recording. Studio rechecks space at Record. Opening setup mutes input monitoring.</p>
    <div className="flex flex-wrap items-center gap-x-3 text-xs">
      <span>{measurement?'Measured · '+measurement.samples+' samples · ±'+measurement.residual+' at 48 kHz':'Delay · '+deviceShift(input)+' ms'}</span>
      {!!input.correction && <button className="text-choice text-sky-300" onClick={clear}>Clear delay</button>}
    </div>
    {plan.following && <p className="text-xs text-sky-200">With MIDI clock, delay adjusts the live capture cursor and does not shift the clip again.</p>}
    <div className="flex gap-1 border-y border-neutral-700 py-1">
      <button className="text-choice grow bg-neutral-800" onClick={()=>jump('input')}>Inputs</button>
      <button className="text-choice grow bg-neutral-800" onClick={()=>jump('monitor')}>Monitor</button>
      <button className="text-choice grow bg-neutral-800" onClick={()=>jump('delay')}>Delay</button>
    </div>
  </div>
}
