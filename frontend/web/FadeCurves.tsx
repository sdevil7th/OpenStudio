import { fadeCurve } from '../src/utils/fadeUtils'
import { curveNames } from './clipLevel'

interface Shapes { attack:number; release:number; incoming:number; linked:boolean }

// Normalized time per edge. A paired preview shares one overlap interval.
function curve(shape:number,descending=false) {
  return Array.from({length:65},(_,i)=>{
    const gain=fadeCurve(descending?1-i/64:i/64,shape)
    return (i?'L':'M')+(3+i*2)+' '+(45-gain*42)
  }).join(' ')
}
function Plot({attack,release}:{attack?:number;release?:number}) {
  return <svg viewBox="0 0 134 48" className="h-12 w-full rounded border border-neutral-700 bg-neutral-950"
    aria-hidden="true" preserveAspectRatio="none" fill="none">
    <path d="M67 0V48 M0 24H134" stroke="#363636" strokeDasharray="3 2"/>
    {attack!==undefined && <path d={curve(attack)} stroke="#52c0ff" strokeWidth="2" vectorEffect="non-scaling-stroke"/>}
    {release!==undefined && <path d={curve(release,true)} stroke="#ffbc56" strokeWidth="2" vectorEffect="non-scaling-stroke"/>}
  </svg>
}
export function FadeCurves({value,onChange,paired,field}:{
  value:Shapes;onChange(next:Shapes):void;paired:boolean;field:string
}) {
  function control(key:'attack'|'release'|'incoming',title:string) {
    return <label className="min-w-0 text-xs">{title}
      <select aria-label={title} value={value[key]} className={field+' min-w-0 !px-1'}
        onChange={e=>onChange({...value,[key]:Number(e.currentTarget.value)})}>
        {curveNames.map((shape,id)=><option value={id} key={id}>{shape}</option>)}
      </select>
    </label>
  }
  return <div className="grid min-w-0 gap-2">
    <div className="grid grid-cols-2 items-end gap-2">
      {control('attack','Fade-in shape')}
      {control('release',paired && value.linked?'Crossfade shape':'Fade-out shape')}
      <Plot attack={value.attack}/>
      <Plot release={value.release} attack={paired?(value.linked?value.release:value.incoming):undefined}/>
    </div>
    {paired && <>
      <label className="flex min-h-11 items-center gap-2">
        <input type="checkbox" checked={value.linked} onChange={e=>onChange({...value,linked:e.target.checked,incoming:value.release})}/>
        Match incoming shape
      </label>
      {!value.linked && control('incoming','Next clip fade-in shape')}
      <p className="text-xs text-zinc-400">Amber fades out. Blue fades in. Equal power can raise the peak when the takes sound alike.</p>
    </>}
  </div>
}
