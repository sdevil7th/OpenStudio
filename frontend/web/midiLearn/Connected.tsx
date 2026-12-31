import { useLayoutEffect, useMemo, useRef, useState } from 'react'
import { connectController } from '../hardware/clockPort'
import type { PortList } from '../instruments/androidMidi'
import { inputFailure, type ControllerPort } from '../instruments/controllerInput'
import type { LearnProps } from './MidiLearn'
import { curves, type Curve, bindingName, createProfile, type Binding, type Message } from './mapping'
import { destinations } from './targets'
import { FeedbackPanel } from './FeedbackPanel'
import { feedbackValues, type Surface } from './feedback'
import { MixerInput } from './MixerInput'
import { stepLabel } from './encoder'
import { LearnControl } from './LearnControl'

export function Connected(props:LearnProps & {port:ControllerPort;access:PortList;session:AbortSignal;disconnect(message:string):void}) {
  const {port,access,doc,live,transport}=props
  const [channel,choose]=useState(0)
  const [group,setGroup]=useState('')
  const [target,setTarget]=useState('')
  const [open,ready]=useState(false)
  const [checking,showCheck]=useState(false)
  const [learning,arm]=useState(false)
  const [sample,probe]=useState<Message>()
  const [message,report]=useState('')
  const [pending,preview]=useState(false)
  const [profile]=useState(()=>createProfile(doc.id,port.id))
  const [bindings,assign]=useState<Binding[]>(profile.read)
  const [storage,warn]=useState('')
  const empty=!bindings.length
  const layouts=useMemo(()=>empty?profile.layouts():[],[empty,profile])
  const [layout,selectLayout]=useState(-1)
  const source=layouts[layout]
  const destinationsById=useMemo(()=>destinations(doc),[doc])
  const options=Array.from(destinationsById.values())
  const groups=Array.from(new Map(options.map(item=>[item.group,item.title])))
  const current=groups.find(([id])=>id===group)?.[0]??groups[0][0]
  const controls=options.filter(option=>option.group===current)
  const selected=controls.find(c=>c.id===target)??controls[0]
  const paused=live?live.saving:transport.busy
  const surface=useRef<Surface|undefined>(undefined)
  const engine=useRef<MixerInput|undefined>(undefined)
  const latest=useRef(props)
  const learnEnabled=open && !checking && !paused && !pending && !transport.running
  useLayoutEffect(()=>{
    latest.current=props
    engine.current?.sync(props,destinationsById,paused)
  })
  useLayoutEffect(()=>{
    const owner=new AbortController()
    const {signal}=owner
    // A queued note may arrive before React unmounts the panel on pagehide.
    if(props.session.aborted)return
    props.session.addEventListener('abort',()=>owner.abort(),{signal,once:true})
    const mixer=engine.current=new MixerInput(latest.current,bindings,{
      report,preview,arm,probe,
      save:next=>{
        assign(next)
        warn(profile.save(next)?'':'Device storage unavailable. These assignments last only until disconnect.')
      },
      disconnect:reason=>{
        owner.abort()
        latest.current.disconnect(reason)
      }
    })
    function check(){ if(port.state==='disconnected') latest.current.disconnect('MIDI input disconnected. Reconnect to continue.') }
    port.addEventListener('statechange',check,{signal})
    // Avoid two writers fighting over a fader or an automation gesture.
    const manual=new Set<number>()
    function pointer(e:PointerEvent) {
      if(e.type==='pointerdown') {
        if(!(e.target instanceof HTMLInputElement) || e.target.type!=='range') return
        manual.add(e.pointerId)
      } else manual.delete(e.pointerId)
      mixer.manual(!!manual.size)
    }
    window.addEventListener('pointerdown',pointer,{capture:true,signal})
    window.addEventListener('pointerup',pointer,{capture:true,signal})
    window.addEventListener('pointercancel',pointer,{capture:true,signal})
    void connectController(access,port,signal,(data,time)=>{
      if(!surface.current?.echo(data,performance.now())) mixer.receive(data,time)
    },()=>latest.current.disconnect('MIDI input disconnected. Reconnect to continue.')).then(()=>{
      if(!signal.aborted) ready(true)
    }).catch(reason=>{
      if(!signal.aborted) latest.current.disconnect(inputFailure(reason))
    })
    return ()=>{
      owner.abort()
      mixer.close()
      engine.current=undefined
    }
  },[port,access,props.session])
  function copyLayout(){
    if(!source || !learnEnabled || learning || surface.current || !engine.current?.copy(source)){
      warn('Could not copy. Reconnect to refresh the saved layouts and check device storage.')
      return
    }
    assign(source.controls)
    selectLayout(-1)
    warn('')
    report('Controls copied. Pause briefly and match each absolute control. Learn switches separately.')
  }
  if(!open) return <p role="status">Connecting…</p>
  return <>
    <button className="action secondary w-full" aria-pressed={checking} disabled={!checking && (!learnEnabled||learning)}
      onClick={()=>{if(engine.current?.check(!checking))showCheck(!checking)}}>
      {checking?'End MIDI check':'Check MIDI input'}
    </button>
    {checking && <><p role="status" className="break-words">{message}</p>
      <p>Mapped controls are paused. Use on-screen Stop during this check.</p></>}
    {layouts.length>0 && <details className="border-y border-neutral-700 py-1">
      <summary className="min-h-11 cursor-pointer py-2">Copy controls from another input</summary>
      <p>Choose a recent layout for this project. The original stays saved. At eight profiles, the oldest other profile expires.</p>
      <label className="group-destination">Layout
        <select aria-label="Saved input layout" value={layout} disabled={!learnEnabled || learning}
          onChange={e=>selectLayout(+e.target.value)}>
          <option value={-1}>Review controls…</option>
          {layouts.map((item,i)=><option key={i} value={i}>{i+1} · {bindingName(item.controls[0])} · {item.controls.length} mapped</option>)}
        </select>
      </label>
      {source && <>
        <div className="max-h-48 overflow-y-auto">
          {source.controls.map(b=>{
            const target=destinationsById.get(b.target)
            return <p key={b.target} className="break-words border-b border-neutral-700 py-1">
              {bindingName(b)} → {target?target.title+' · '+target.label:'Unavailable in current mix'}
              <br/>{b.encoder?stepLabel(b.encoder):curves[b.curve??'linear']}
            </p>
          })}
        </div>
        <p>{source.skipped>0?source.skipped+' skipped. ':''}Learn switches and transport separately. Feedback stays off.</p>
        {source.controls.some(b=>!destinationsById.has(b.target))
          ?<p className="text-amber-300">Restore missing mixer targets before copying this layout.</p>
          :<button className="action secondary min-h-11 w-full" disabled={!learnEnabled || learning}
            onClick={copyLayout}>Copy these controls</button>}
      </>}
    </details>}
    <label className="group-destination">Channel
      <select aria-label="Mixer MIDI channel" disabled={checking || learning || paused || pending} value={channel}
        onChange={e=>{const n=Number(e.target.value); choose(n);engine.current?.filter(n)}}>
        <option value={0}>All mapped channels</option>
        {Array.from({length:16},(_,i)=><option value={i+1} key={i}>{i+1}</option>)}
      </select>
    </label>
    <label className="group-destination">Strip
      <select aria-label="MIDI target strip" value={current} disabled={learning}
        onChange={e=>setGroup(e.target.value)}>
        {groups.map(([id,title])=><option key={id} value={id}>{title}</option>)}
      </select>
    </label>
    <label className="group-destination">Control
      <select aria-label="MIDI target control" value={selected.id} disabled={learning}
        onChange={e=>setTarget(e.target.value)}>
        {controls.map(c=><option key={c.id} value={c.id}>{c.label}</option>)}
      </select>
    </label>
    <LearnControl key={selected.id} engine={engine.current} selected={selected}
      saved={bindings.find(b=>b.target===selected.id)?.encoder} learning={learning}
      pending={pending} enabled={learnEnabled} sample={sample}/>
    {!checking && <p role="status" className="break-words">{paused?'Input paused':message || 'Connected · map your first control or use a saved assignment.'}</p>}
    {storage && <p role="alert">{storage}</p>}
    {transport.running && <p>Stop playback before learning.</p>}
    {!empty && <FeedbackPanel surface={surface} values={feedbackValues(doc,destinationsById,bindings,channel)}
      paused={checking||paused||learning||pending}/>}
    <details open={bindings.length>0}>
      <summary className="cursor-pointer py-2">Assignments · {bindings.length} / 64</summary>
      {bindings.map(binding=>{
        const d=destinationsById.get(binding.target)
        const name=bindingName(binding)
        return <div key={binding.target} className="flex items-center gap-2 border-t border-neutral-700 py-1">
          <div className="min-w-0 flex-1 break-words">
            {d?d.title+' · '+d.label:'Unavailable in current mix'}<br/>
            <span className="text-xs text-sky-300">{name}{binding.encoder && ' · '+stepLabel(binding.encoder)}</span>
            {d && 'read' in d && d.kind!=='switch' && binding.kind==='cc' && !binding.encoder &&
              <label className="group-destination">Response
                <select aria-label={'Response '+name} disabled={!learnEnabled || learning} value={binding.curve??'linear'}
                  onChange={e=>engine.current?.curve(binding.target,e.target.value as Curve)}>
                  {Object.entries(curves).map(([key,label])=><option key={key} value={key}>{label}</option>)}
                </select>
              </label>}
          </div>
          <button className="text-choice" aria-label={'Remove '+name} disabled={!learnEnabled || learning}
            onClick={()=>engine.current?.unmap(binding.target)}>Remove</button>
        </div>
      })}
    </details>
    <p>This device keeps your last eight project and input profiles. Reconnect after closing this panel or leaving Studio.</p>
  </>
}
