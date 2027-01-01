import { useState } from 'react'
import { ChevronLeft, ChevronRight } from 'lucide-react'
import {shapeController,shapes,type Shape,type ShapeSettings} from './controllerShape'
import { level, compact, initial } from './expression'
import { type Pattern, type Lane, type Control } from './pattern'

import {pointLimit} from './controllerLanes'
import {starters} from './starters'

const labels={hat:'Hi-hat pedal · CC4',damper:'Damper · CC64',modulation:'Mod wheel · CC1',pressure:'Channel pressure',
  soft:'Soft pedal · CC67',timbre:'Colour · CC74',expression:'Expression · CC11',bend:'Pitch bend'}
const help={
  hat:'CC4 sets the hi-hat pedal. 0 is open, 127 is closed. Move to 112 or higher to choke ringing open hats.',
  bend:'Bend up or down two semitones. Zero returns to pitch.',
  expression:'127 gives full volume. Zero silences the instrument.',
  damper:'On Concert grand, 1–63 slows the decay. 64–127 holds notes. Return to 0 to damp.',
  pressure:'Add pressure to held notes. The effect depends on the instrument.',
  modulation:'Add vibrato to a held note or motion to a pad.',
  soft:'Values of 64 and up soften new strikes. Return to 0 for normal attacks.',
  timbre:'Darken below 64 or brighten above it.',
}
export function ControlEditor({pattern,close,apply}:{
  pattern:Pattern; close():void; apply(points:Control[]):void
}) {
  const studio=pattern.starter && starters[pattern.starter]?.studio
  const drums=pattern.voice==='drums'
  const [lane,select]=useState<Lane>(drums?'hat':'expression')
  const [points,change]=useState(pattern.controls ?? [])
  const [step,seek]=useState(pattern.controls?.[0]?.step ?? 0)
  const [draft,input]=useState<string>()
  const maxStep=pattern.bars*16-1
  const first=step-step%8
  const bend=lane==='bend'
  const value=level(points,lane,step)
  const lo=bend?-8192:0, hi=bend?8191:127
  const invalid=draft!==undefined && (draft.trim()==='' || !Number.isInteger(Number(draft)) ||
    Number(draft)<lo || Number(draft)>hi)
  const marked=(i:number)=>points.some(p=>p.lane===lane && p.step===i)
  function set(v:number) {
    change(compact([...points,{step,lane,value:v}]))
    input(undefined)
  }
  function go(i:number) { input(undefined); seek(i) }
  return <fieldset>
    <div className="os-title"><h2>MIDI controllers</h2><button onClick={close}>Cancel</button></div>
    <label>Controller lane
      <select value={lane} onChange={e=>{select(e.target.value as Lane); input(undefined)}}>
        {drums?<option value="hat">{labels.hat}</option>:<>
        <option value="expression">Expression · CC11</option>
        <option value="bend">Pitch bend</option>
        {(['modulation','pressure','timbre','damper','soft'] as const).map(name=>
          (studio || points.some(p=>p.lane===name)) && <option key={name} value={name}>{labels[name]}</option>)}
        </>}
      </select>
    </label>
    <p>{help[lane]} Each change holds until the next point.</p>
    {drums && !studio && <p>Choose Acoustic kit to hear the pedal. Other kits keep the lane for MIDI export.</p>}
    {!drums && !studio && lane!=='bend' && lane!=='expression' && <p>Choose a Studio voice to hear this controller. It stays in MIDI export.</p>}
    <div className="os-seq-actions">
      <button disabled={!first} aria-label="Previous controller steps" onClick={()=>go(step-8)}><ChevronLeft size={16}/></button>
      <label>Step <select aria-label="Controller step" value={step} onChange={e=>go(Number(e.target.value))}>
        {Array.from({length:maxStep+1},(_,i)=><option key={i} value={i}>{i+1}</option>)}
      </select></label>
      <button disabled={first+8>maxStep} aria-label="Next controller steps" onClick={()=>go(step+8)}><ChevronRight size={16}/></button>
    </div>
    <div className="os-lane" role="group" aria-label="Controller values">
      {Array.from({length:8},(_,i)=>{
        const index=first+i, v=level(points,lane,index), ratio=(v-lo)/(hi-lo)
        return <button key={index} data-marked={marked(index)} aria-pressed={step===index}
          aria-label={'Step '+(index+1)+' · '+v+(marked(index)?' · point':' · held')}
          onClick={()=>go(index)}><span style={{height:(2+ratio*46)+'px'}}/>{index+1}</button>
      })}
    </div>
    <label>Value at step {step+1}
      <input aria-label="Controller value" type="number" value={draft ?? value} min={lo} max={hi}
        onChange={e=>{
          const {value,valueAsNumber:v}=e.currentTarget
          if (Number.isInteger(v) && v>=lo && v<=hi)
            change(previous=>compact([...previous,{step,lane,value:v}]))
          input(value)
        }} onBlur={()=>{ if (!invalid) input(undefined) }}
        onKeyDown={e=>{if (e.key==='Enter') e.currentTarget.blur()}}/>
    </label>
    <input type="range" aria-label="Adjust controller value" min={lo} max={hi} value={value}
      onChange={e=>set(e.target.valueAsNumber)}/>
    {invalid && <p role="alert">Choose an integer between {lo} and {hi}.</p>}
    <div className="os-seq-actions">
      <button onClick={()=>set(initial[lane])}>{bend||lane==='timbre'?'Center':lane==='expression'?'Full':lane==='hat'?'Open':'Off'}</button>
      <button disabled={!marked(step)} onClick={()=>{input(undefined);change(points.filter(p=>p.lane!==lane||p.step!==step))}}>Remove point</button>
    </div>
    {!invalid&&<ControllerRange key={lane+'-'+step} points={points} lane={lane} steps={maxStep+1} start={step} stage={next=>{
      input(undefined)
      change(next)
    }}/>}
    <button disabled={!points.some(p=>p.lane===lane)} onClick={()=>{input(undefined);change(points.filter(p=>p.lane!==lane))}}>Clear lane</button>
    {points.length>pointLimit && <p role="alert">Remove {points.length-pointLimit} points to stay within the 256-point pattern limit.</p>}
    <button className="primary" disabled={invalid||points.length>pointLimit} onClick={()=>apply(points)}>Apply controllers</button>
  </fieldset>
}

function ControllerRange({points,lane,start,steps,stage}:{
  points:Control[];lane:Lane;start:number;steps:number;stage:(points:Control[])=>void
}){
  const bend=lane==='bend',lo=bend?-8192:0,hi=bend?8191:127
  const [end,through]=useState(steps-1)
  const [settings,set]=useState<ShapeSettings>({mode:'linear',first:lo,last:hi,curve:50,cycles:1,scale:100,offset:0,tilt:0,tolerance:0})
  const [saved,remember]=useState<Control[]>()
  const mode=settings.mode
  const wave=['sine','triangle','square','sawUp','sawDown'].includes(mode)
  const number=(key:Exclude<keyof ShapeSettings,'mode'>,label:string,min:number,max:number)=>
    <label>{label}<input type="number" min={min} max={max} value={Number.isFinite(settings[key])?settings[key]:''}
      onChange={e=>{set({...settings,[key]:e.target.valueAsNumber});remember(undefined)}}/></label>
  const draft=(()=>{
    try{return shapeController(points,lane,steps,start,end,settings)}
    catch(error){return error instanceof Error?error.message:'Check this controller range.'}
  })()
  return <details className="min-w-0 rounded border border-neutral-700 px-2">
    <summary className="min-h-11 cursor-pointer py-3">Shape {bend?'pitch bend':lane==='expression'?'CC11':labels[lane]} from step {start+1}</summary>
    <div className="grid min-w-0 gap-2 pb-2">
      <label>Through step
        <select value={end} onChange={e=>{through(+e.target.value);remember(undefined)}}>
          {Array.from({length:steps-start},(_,i)=><option key={i} value={start+i}>{start+i+1}</option>)}
        </select>
      </label>
      <label>Controller shape
        <select value={mode} onChange={e=>{set({...settings,mode:e.target.value as Shape});remember(undefined)}}>
          {Object.entries(shapes).map(([id,title])=><option key={id} value={id}>{title}</option>)}
        </select>
      </label>
      {mode==='transform'?<>
        <p>Scale around {bend?'centre pitch':'64'}. Tilt adds a rise or fall across the range. Values stop at {lo} and {hi}.</p>
        <div className="grid grid-cols-2 gap-2">
          {number('scale','Scale %',-400,400)}
          {number('offset','Offset',lo-hi,hi-lo)}
          {number('tilt','Tilt',lo-hi,hi-lo)}
        </div>
      </>:mode==='thin'?<>
        <p>Drop repeated values. Increase tolerance to hold nearby values instead.</p>
        {number('tolerance','Tolerance',0,hi-lo)}
      </>:mode==='reverse'?null:<>
        <div className="grid grid-cols-2 gap-2">
          {number('first',wave?'Low value':'Start value',lo,hi)}
          {number('last',wave?'High value':'End value',lo,hi)}
        </div>
        {mode==='curve'&&number('curve','Curve %',-99,99)}
        {wave&&number('cycles','Cycles',1,Math.max(1,Math.floor((end-start)/2)))}
      </>}
      {typeof draft==='string'?<p role="alert">{draft}</p>:<>
        <div className="flex h-12 items-end rounded bg-neutral-950" aria-hidden="true">
          {draft.values.map((v,i)=><span key={i} className="grow bg-sky-500" style={{height:(2+44*(v-lo)/(hi-lo))+'px'}}/>)}
        </div>
        <p>{saved===points&&draft.changed?'Next pass · ':''}Steps {start+1}–{end+1} · {draft.values[0]} → {draft.values[draft.values.length-1]} · Min {Math.min(...draft.values)} · Max {Math.max(...draft.values)}</p>
        <button disabled={!draft.changed} onClick={()=>{stage(draft.points);remember(draft.points)}}>Use shape in draft</button>
        <p role="status">{saved===points?'Draft updated. ':!draft.changed?'No change. ':''}Apply controllers saves the draft as one pattern edit. Steps outside the range stay unchanged.</p>
      </>}
    </div>
  </details>
}
