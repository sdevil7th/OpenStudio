import { patchPins, type InputRoute } from './input'
import type { Session } from '../session'
import { layerRoute, unavailable, type TakeRouting } from './destinations'

export function TakeDestinations({doc,pair,input,plan,change}:{
  doc:Session;pair:boolean;input:InputRoute;plan?:TakeRouting;change(plan?:TakeRouting):void
}) {
  if(!doc.tracks.length) return null
  const pins=patchPins(input.patch)
  const targets=plan?.targets ?? (pair?pins.map(()=>''):[''])
  const stamp=layerRoute(doc,input,targets)
  return <fieldset className="space-y-2">
    <legend className="font-medium">{plan?.repeatLayer?'Armed for repeated layers':'Arm for next take'}</legend>
    {targets.map((target,i)=>{
      const title=pair?'Input '+pins[i]+' destination':'Recording destination'
      return <label key={i} className="block">{title}
        <select aria-label={title} className="choice w-full" value={target}
          onChange={e=>{
            const ids=targets.map((id,index)=>index===i?e.target.value:id)
            change(ids.some(Boolean)?{targets:ids,replace:plan?.replace??false}:undefined)
          }}>
          <option value="">New track</option>
          {doc.tracks.map((t,index)=>{
            const reason=unavailable(doc,t) || (t.id!==target && targets.includes(t.id)?'Already armed':'')
            return <option key={t.id} disabled={!!reason} value={t.id}>
              {index+1} · {t.name}{reason?' · '+reason:''}
            </option>
          })}
        </select>
      </label>
    })}
    {plan && <label className="block">Overlapping audio
      <select className="choice w-full" aria-label="Overlapping audio" value={plan.replace?'replace':'layer'}
        onChange={e=>change({targets,replace:e.target.value==='replace'})}>
        <option value="layer">Layer · play both</option>
        <option value="replace">Replace · mute original under take</option>
      </select>
    </label>}
    {plan&&!plan.replace&&<>
      <label className="flex min-h-11 items-center gap-2">
        <input type="checkbox" disabled={!stamp} checked={!!plan.repeatLayer}
          onChange={e=>change({targets,replace:false,repeatLayer:e.target.checked?stamp:undefined})}/>
        Keep layer assignments
      </label>
      {!stamp&&<p className="text-xs text-zinc-400">Use Find inputs and select a specific recording input to keep assignments. System defaults can change.</p>}
    </>}
    <p className="text-xs text-zinc-400">{plan?.repeatLayer
      ?'Keep these destinations for this open project. New track creates a fresh track each time. Monitoring stays off after each take.'
      :'Assignments clear after one take. Replace also disarms when its clips change.'}
      {' '}Switching routes, leaving Studio or losing a destination disarms. Interrupted takes go to new tracks.</p>
  </fieldset>
}
