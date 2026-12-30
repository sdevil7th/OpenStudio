import {useEffect,useMemo,useRef,useState} from 'react'
import {clock,RATE,readFrames,type Media,type Session} from '../session'
import {rangeSeconds} from '../stream/range'
import {silencePreview} from '../process/compareAudio'
import {PreviewOutput} from '../live/previewOutput'
import type {Cue} from './cues'
import {createStereoTakes,micPreviewGain,micSource,partnerOf,planStereo,stereoSources,type StereoPlan} from './dialogueChannels'

const field='mt-1 h-11 w-full min-w-0 truncate rounded border border-neutral-600 bg-neutral-950 px-2'
export function StereoDialogue({doc,media,first,submit,slot}:{
  slot:{current:(()=>void)|undefined}
  doc:Session;media:Media;first:Cue;submit:(next:()=>ReturnType<typeof createStereoTakes>)=>void
}){
  const [open,show]=useState(false)
  const [second,partner]=useState('')
  const [clip,pick]=useState('')
  const [anchor,start]=useState('')
  const [channel,side]=useState<0|1>(0)
  const [checked,confirm]=useState<StereoPlan>()
  const [playing,play]=useState<number>()
  const [error,warn]=useState('')
  const retire=useRef<(()=>void)|undefined>(undefined)
  const voice=useRef<AudioBufferSourceNode|undefined>(undefined)
  const output=useRef<PreviewOutput|undefined>(undefined)
  const options=useMemo(()=>open?stereoSources(doc,media):[],[doc,media,open])
  const {plan,issue}=useMemo(()=>{
    if(!open || !clip || !second)return {}
    try{
      return {plan:planStereo(doc,media,{first:first.id,second,clip,channel,anchor:anchor.trim()?Math.round(Number(anchor)*RATE):NaN})}
    }catch(e){return {issue:e instanceof Error?e.message:'Review the selected clip and speakers.'}}
  },[doc,media,open,clip,second,first,channel,anchor])
  function release(){
    if(slot.current===retire.current)slot.current=undefined
    if(voice.current)silencePreview(voice.current)
    output.current?.close(!!voice.current)
    output.current=undefined
    voice.current=undefined
  }
  function stop(){
    release()
    play(undefined)
  }
  useEffect(()=>{
    stop()
    confirm(undefined)
    warn('')
    const leave=()=>{stop();confirm(undefined)}
    const hidden=()=>{if(document.hidden)leave()}
    window.addEventListener('pagehide',leave)
    document.addEventListener('visibilitychange',hidden)
    return ()=>{
      window.removeEventListener('pagehide',leave)
      document.removeEventListener('visibilitychange',hidden)
      release()
    }
  },[plan])
  async function audition(review:StereoPlan,index:number){
    stop()
    warn('')
    if(playing===index)return
    slot.current?.()
    slot.current=retire.current=stop
    let device:PreviewOutput|undefined
    try{
      device=output.current=new PreviewOutput(()=>{stop();warn('Output changed. Restart the preview.')})
      play(index)
      const sample=micSource(review,index)
      const [ctx,[audio]]=await Promise.all([device.resume(),readFrames(sample,0,sample.frames)])
      if(output.current!==device||!ctx||!device.active())return
      const gain=micPreviewGain(audio)
      const node=voice.current=ctx.createBufferSource(),level=ctx.createGain()
      node.buffer=ctx.createBuffer(1,audio.length,RATE)
      node.buffer.getChannelData(0).set(audio)
      level.gain.value=gain
      node.connect(level).connect(ctx.destination)
      node.onended=()=>{if(output.current===device)stop()}
      node.start()
    }catch{
      if(output.current===device){stop();warn('Cannot play this microphone here. Check the output and recording.')}
    }
  }
  return <details className="rounded border border-neutral-700 px-2" open={open} onToggle={e=>show(e.currentTarget.open)}>
    <summary className="min-h-11 cursor-pointer py-2">Two microphones · stereo dialogue</summary>
    {open&&<div className="mb-3 grid grid-cols-1 gap-2 [overflow-wrap:anywhere]">
      <p>Use a stereo recording with one speaker per channel. Both lines must overlap and fit inside the clip. Keep each line between 0.5 and 20 seconds.</p>
      <label>Other speaker and cue<select className={field} value={second} onChange={e=>partner(e.target.value)}>
        <option value="">Choose an overlapping line</option>
        {doc.cues?.map((c,i)=>partnerOf(first,c)&&<option key={c.id} value={c.id}>{i+1} · {c.line!.speaker} · {clock(c.from)} · {c.text.slice(0,48)}</option>)}
      </select></label>
      <label>Stereo recording<select className={field} value={clip} onChange={e=>{
        const choice=options.find(c=>c.id===e.target.value)
        pick(choice?.id??'')
        start(choice?rangeSeconds(choice.start):'')
      }}>
        <option value="">Choose a stereo clip</option>
        {options.map((c,i)=><option key={c.id} value={c.id}>{i+1} · {c.name} · {clock(c.start)}</option>)}
      </select></label>
      {!options.length&&<p>No unlocked stereo clip is available outside the desktop reference.</p>}
      <label>Stereo clip start (s)<input disabled={!clip} type="number" min="0" step="any" className={field}
        value={anchor} onChange={e=>start(e.target.value)}/></label>
      <label><bdi>{first.line!.speaker}</bdi> microphone channel<select className={field} value={channel} onChange={e=>side(e.target.value==='1'?1:0)}>
        <option value="0">Left</option><option value="1">Right</option>
      </select></label>
      {issue&&<p className="text-amber-300" role="status">{issue}</p>}
      {plan&&<>
        <p>Preview and copies use just the assigned channel of the trimmed source, before clip levels and fades. The original stays in place.</p>
        {plan.rows.map((row,i)=><div key={row.cue.id}>
          <p><bdi>{row.cue.line!.speaker}</bdi> · {row.side?'Right':'Left'} · {clock(row.cue.from)}–{clock(row.cue.to)}</p>
          <button className="choice" onClick={()=>void audition(plan,i)}>{playing===i?'Stop microphone preview':'Preview '+(row.side?'right':'left')+' microphone'}</button>
        </div>)}
        {error&&<p className="text-amber-300" role="alert">{error}</p>}
        <label className="flex min-h-11 items-center gap-2">
          <input type="checkbox" checked={checked===plan} onChange={e=>confirm(e.target.checked?plan:undefined)}/>
          Each channel contains only its assigned speaker
        </label>
        <p>Creates two grouped clips on new muted tracks. Review and approve each take separately.</p>
        <button className="choice" disabled={checked!==plan} onClick={()=>{
          stop()
          submit(()=>createStereoTakes(doc,media,plan,checked===plan))
        }}>Create two mono takes</button>
      </>}
    </div>}
  </details>
}
