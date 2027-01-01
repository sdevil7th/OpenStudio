/** Standard CC4 direction. The separate Pedal pad is a foot strike. */
export function HatPedal({value,change,disabled=false}:{
  value:number;change:(value:number)=>void;disabled?:boolean
}){
  const description=value===0?'Open':value===127?'Closed':value>=112?'Choke':Math.round(100*value/127)+'% closed'
  return <label className="os-hat-pedal" title="Close the pedal while an open hat rings to choke it.">
    <span>Hi-hat <output>{value}</output></span>
    <span>Open</span>
    <input aria-label="Hi-hat pedal" type="range" dir="ltr" min={0} max={127} step={1}
      aria-valuetext={description+' · CC4 '+value} disabled={disabled} value={value}
      onChange={e=>change(e.currentTarget.valueAsNumber)}/>
    <span>Closed</span>
  </label>
}
