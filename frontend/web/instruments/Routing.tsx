import { useState } from 'react'
import { Plus, Power, Trash2 } from 'lucide-react'
import { emptyMatrix, matrixSources, matrixTargets, maxRoutes, sourceSlots, type Matrix, type Route } from './matrix'
import type { Synth } from './synth'
import { control } from './parameters'
import { Setting } from './Setting'

const sourceName=(source:number)=>matrixSources[sourceSlots.findIndex(id=>id===source)]
const describes=(route:Route)=>sourceName(route.source)+' → '+matrixTargets[route.target]

function hint(synth:Synth,{target,source,enabled,amount}:Route) {
  if (!enabled) return 'This route is bypassed. Its settings stay in the patch.'
  if (!amount) return 'Set a positive or negative amount to hear a change.'
  if (!synth.filterMode && [0,7,18,19].includes(target)) return 'Select a pass filter on the Filter page to hear this route.'
  if ([14,15,16,17].includes(target) && !synth.filterEnvelopeSource && !synth.matrix?.routes.some(r=>r.enabled && r.source===6))
    return 'Use the independent filter envelope or route it as a source.'
  if ([26,27].includes(target) && (target===26?synth.oscillatorAShape:synth.oscillatorBShape)!==1)
    return 'Choose Square for this oscillator or route its shape through Square.'
  if (source>=9 && !synth.matrix?.macros[source-9]) return 'Open Macros and raise '+sourceName(source)+' to hear this route.'
  if (source===3) return 'Write a pitch bend in MIDI → Edit controllers to hear this source.'
  if (source===2) return 'Use the expression lane in MIDI → Edit controllers. It also controls volume.'
  if (source===7) return 'Set the waveform and speed on the LFO page. This route uses its own depth.'
  return 'Amounts add at each destination. Negative amounts reverse the direction.'
}

export function Routing({synth,macros,change}:{synth:Synth;macros:boolean;change(matrix?:Matrix):void}) {
  const [chosen,select]=useState(0)
  const matrix=synth.matrix ?? emptyMatrix()
  const {routes}=matrix
  const index=Math.max(0,Math.min(chosen,routes.length-1))
  const route=routes[index]
  function replace(next:Matrix) {
    change(!next.routes.length && next.macros.every(n=>n===0)?undefined:next)
  }
  function edit(partial:Partial<Route>) {
    replace({...matrix,routes:routes.map((r,i)=>i===index?{...r,...partial}:r)})
  }
  function add(source=1,target=0) {
    select(routes.length)
    replace({...matrix,routes:[...routes,{source,target,amount:.5,enabled:true}]})
  }
  if (macros) return <>
    <p>Each macro can move several controls at once. Choose it as the source in Matrix.</p>
    <div className="os-synth-settings">
      {matrix.macros.map((value,i)=>
        <Setting key={i} range={control('Macro '+(i+1))} value={value}
          change={v=>replace({...matrix,macros:matrix.macros.map((n,j)=>i===j?v:n)})}/>)}
    </div>
    <div className="os-matrix-list">
      {routes.map((r,i)=>r.source>=9 &&
        <div key={i}><span>{describes(r)}</span><span>{r.enabled?r.amount:'Off'}</span></div>)}
    </div>
    {!routes.some(r=>r.source>=9) && routes.length<maxRoutes &&
      <button type="button" className="os-matrix-add" onClick={()=>add(9,0)}>Route Macro 1 to Cutoff</button>}
  </>

  return <>
    <div className="os-matrix-slots" role="group" aria-label="Modulation routes">
      {routes.map((r,i)=>
        <button type="button" key={i} aria-pressed={index===i} data-bypassed={!r.enabled}
          aria-label={'Route '+(i+1)+' · '+describes(r)} title={describes(r)} onClick={()=>select(i)}>{i+1}</button>)}
      {routes.length<maxRoutes && <button type="button" aria-label="Add route" onClick={()=>add()}><Plus size={17}/></button>}
    </div>
    {!route ? <p>Add a route to control pitch, tone or envelopes with velocity, an LFO, controllers or macros. Use up to eight routes.</p> :
      <>
        <div className="os-synth-settings">
          <label>Source<select aria-label="Modulation source" value={route.source} onChange={e=>edit({source:+e.target.value})}>
            {sourceSlots.map(id=><option key={id} value={id}>{sourceName(id)}</option>)}
          </select></label>
          <label>Destination<select aria-label="Modulation destination" value={route.target} onChange={e=>edit({target:+e.target.value})}>
            {matrixTargets.map((name,id)=>name && <option key={id} value={id}>{name}</option>)}
          </select></label>
          <Setting range={control('Amount',-1,1)} value={route.amount} change={amount=>edit({amount})}/>
        </div>
        <div className="os-matrix-actions">
          <button type="button" aria-pressed={route.enabled} aria-label="Enable route" onClick={()=>edit({enabled:!route.enabled})}>
            <Power size={15}/>{route.enabled?'Enabled':'Bypassed'}
          </button>
          <button type="button" onClick={()=>replace({...matrix,routes:routes.filter((_,i)=>i!==index)})}><Trash2 size={15}/>Remove route</button>
        </div>
        <p>{hint(synth,route)}</p>
      </>}
  </>
}
