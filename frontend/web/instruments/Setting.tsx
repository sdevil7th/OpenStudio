import type { Range } from './parameters'

export function Setting({range,value,change}:{range:Range;value:number;change(value:number):void}) {
  const {label,min,max,step,unit,choices}=range
  if (choices) return <label>{label}<select value={value} aria-label={label}
    onChange={e=>change(Number(e.target.value))}>
    {choices.map((choice,index)=><option key={choice} value={index}>{choice}</option>)}
  </select></label>

  // Logarithmic frequency and time controls leave room for small steps.
  // Enter a number directly for exact values. A field's value is committed
  // on every valid input, including a final edit immediately before Apply.
  const log=min>0 && max/min>100
  const position=!Number.isFinite(value) || value<min ? 0 :
    log ? Math.log(value/min)/Math.log(max/min) : (value-min)/(max-min)
  function setPosition(t:number) {
    const amount=log ? min*(max/min)**t : min+t*(max-min)
    change(Math.max(min,Math.min(max,Number((Math.round(amount/step)*step).toFixed(3)))))
  }
  return <div className="os-synth-amount">
    <span>{label}</span>
    <input type="range" aria-label={label+' slider'} aria-valuetext={value+' '+unit}
      min={0} max={1000} value={Math.round(position*1000)} onChange={e=>setPosition(e.target.valueAsNumber/1000)}/>
    <input type="number" aria-label={label} value={Number.isNaN(value)?'':value}
      required min={min} max={max} step="any" onChange={e=>change(e.target.valueAsNumber)}/>
    <small>{unit}</small>
  </div>
}
