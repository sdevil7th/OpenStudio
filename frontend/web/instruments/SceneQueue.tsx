import { useMemo, useState } from 'react'
import { sceneSteps, sequenceSummary, followSteps, type Follow, type Launch } from './sceneSequence'
import { clock } from '../session'
import type { Snapshot } from '../library'
import { LiveScenes } from './LiveScenes'
import type { PadBank } from './padBank'

export function SceneQueue({state,bank,start,insert,stop}:{
  state:Snapshot; bank:PadBank; start:number; insert(steps:Launch[],fade:boolean,live?:boolean):void; stop():void
}) {
  const [fade,crossfade]=useState(false)
  const {doc}=state
  const [list,change]=useState<Launch[]>([])
  const [bars,count]=useState(1)
  const [action,follow]=useState<Follow>('next')
  const [steps,set]=useState(1)
  const summary=useMemo(()=>sequenceSummary(state,bank,start,list,fade),[state,bank,start,list,fade])
  let draft:ReturnType<typeof sceneSteps>=[]
  let error=''
  try { if(list.length) draft=sceneSteps(doc,start,list) }
  catch(e) { error=e instanceof Error?e.message:'Check the queued bars.' }
  const available=(scene:number)=>scene===0 || bank.slice((scene-1)*4,scene*4).some(Boolean)
  const issue=error || (list.some(s=>!available(s.scene))?'An empty scene is queued. Assign a pad or remove that step.':
    list.at(-1)?.scene===0?'Add a scene after the rest.':summary.error)
  return <details>
    <summary className="cursor-pointer py-3">Arrange scenes · {list.length} / 16</summary>
    <p>Queue scenes from the first bar line at or after the playhead. Each launch restarts its pads. Loops repeat at their sample speed. Insert creates editable clips.</p>
    <label className="flex min-h-11 items-center gap-2"><input type="checkbox" checked={fade}
      onChange={e=>crossfade(e.target.checked)}/> Crossfade looping pads into the next scene · 20 ms</label>
    <LiveScenes state={state} bank={bank} start={start} stop={stop} crossfade={fade} captured={(steps,live)=>{
      change(steps)
      if(live) insert(steps,fade,true)
    }} replacing={!!list.length}/>
    <label>Bars per launch<select value={bars} className="my-2 h-11 w-full rounded bg-neutral-950"
      onChange={e=>count(+e.target.value)}>
      {Array.from({length:16},(_,i)=><option key={i}>{i+1}</option>)}
    </select></label>
    <label>Launches to queue<select value={steps} className="my-2 h-11 w-full rounded bg-neutral-950" onChange={e=>set(+e.target.value)}>
      {Array.from({length:16},(_,i)=><option key={i}>{i+1}</option>)}
    </select></label>
    {steps>1&&<label>Follow action<select value={action} className="my-2 h-11 w-full rounded bg-neutral-950"
      onChange={e=>follow(e.target.value as Follow)}>
      <option value="next">Next populated scene · wrap</option>
      <option value="previous">Previous populated scene · wrap</option>
      <option value="repeat">Repeat this scene</option>
    </select></label>}
    {steps>16-list.length&&<p role="status">Room for {16-list.length} more launches. Reduce the count or remove queued steps.</p>}
    <div className="flex flex-wrap gap-2">
      {[1,2,3,4,0].map(scene=><button key={scene} className="action secondary"
        disabled={list.length+(scene?steps:1)>16||!available(scene)} onClick={()=>change([...list,...(scene?followSteps(bank,scene,bars,steps,action):[{scene,bars}])])}>
        {scene?'Queue scene '+scene:'Add rest'}
      </button>)}
    </div>
    <ol className="my-2 max-h-48 overflow-auto">
      {list.map(({scene,bars},i)=><li key={i} className="flex items-center justify-between gap-1 border-t border-neutral-700">
        <span>{scene?'Scene '+scene:'Rest'} · {bars} {bars===1?'bar':'bars'}
          {draft[i] && <small className="block">Bar {draft[i].bar} · {clock(draft[i].from)}</small>}</span>
        <button className="action secondary" disabled={!i} aria-label={'Move launch '+(i+1)+' earlier'}
          onClick={()=>change(list.map((s,j)=>j===i?list[i-1]:j===i-1?list[i]:s))}>↑</button>
        <button className="action secondary" aria-label={'Remove launch '+(i+1)}
          onClick={()=>change(list.filter((_,j)=>i!==j))}>Remove</button>
      </li>)}
    </ol>
    {summary.text && <p>{summary.text} · Pad levels are preserved.</p>}
    {issue && <p role="status" className="text-amber-300">{issue}</p>}
    <button className="choice" disabled={!list.length||!!issue} onClick={()=>insert(list,fade)}>Insert scene sequence</button>
    <p>The queue is a draft until insertion. Save pad bank only saves pad assignments.</p>
  </details>
}
