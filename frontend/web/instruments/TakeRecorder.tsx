import {restPad,StudioMotionPad,type PadPosition} from '../../src/components/builtin/StudioMotionPad'
import {PadRange} from './PadRange'
import {atRest,initialControls,followControl,pedalMatches,pressureLabel,type PlayingControls,type TakeControls} from './playHandoff'
import {usesMembers} from './mpe'
import { useLayoutEffect, useRef, useState, type RefObject } from 'react'
import { Circle, Square } from 'lucide-react'
import {Backing} from './backing'
import type {ArrangementContext} from './arrange'
import {end} from '../session'
import { MidiTake,TakeFull,overdub } from './take'
import { FretTechniques,PerformanceStrings } from './PerformanceStrings'
import { FretTiming,fretHints,fretPattern,savedTechnique,type FretTechnique } from './stringInput'
import { Performance } from './Surfaces'
import { HatPedal } from './HatPedal'
import { pitchName, type Pattern } from './pattern'
import { useStudioInput } from './studioLive'
import { starters } from './starters'
import type { Player } from './player'

export type Receiver=(data:Uint8Array|null,time:number)=>void

// A surface change before the first note abandons the previous input's
// pre-note controls and its controller clock together. It never edits a take.
function arm(pattern:Pattern,connected:boolean,quantize:boolean,zone?:MidiTake['zone'],hat=0,pad=restPad,controls:PlayingControls=atRest){
  const take=new MidiTake(pattern)
  take.quantize=quantize
  take.zone=zone
  if(hat && pattern.starter==='Acoustic kit') take.receive(Uint8Array.of(176,4,hat),performance.now())
  if(!zone) {
    const now=performance.now()
    initialControls(controls,data=>take.receive(data,now))
    if(pad.x!==restPad.x)take.receive(Uint8Array.of(176,74,pad.x),now)
    if(pad.y!==restPad.y)take.receive(Uint8Array.of(176,1,pad.y),now)
  }
  return {take,timing:new FretTiming(take),armedAt:performance.now(),startedConnected:connected}
}

function PerformanceControls({model,controls,send}:{model:number;controls:TakeControls;send:(...data:number[])=>unknown}){
  const pressure=pressureLabel(model)
  return <details className="os-take-expression">
    <summary>Playing controls</summary>
    <p>Hold a key and move a slider. Recording keeps the last value at each step.</p>
    <label>{pressure}<input type="range" aria-label={'Record '+pressure.toLowerCase()} min={0} max={127}
      value={controls.pressure} onChange={e=>send(208,e.target.valueAsNumber)}/></label>
    {model!==12 && model<16 && <label>Mod wheel<input type="range" aria-label="Record modulation"
      min={0} max={127} value={controls.modulation} onChange={e=>send(176,1,e.target.valueAsNumber)}/></label>}
    {model<16&&<label>Colour<input type="range" aria-label="Record colour" min={0} max={127}
      value={controls.colour} onChange={e=>send(176,74,e.target.valueAsNumber)}/></label>}
    <label className="os-seq-confirm"><input type="checkbox" checked={controls.soft} onChange={e=>send(176,67,e.target.checked?127:0)}/>
      Soft pedal · lighter attacks</label>
  </details>
}

export function TakeRecorder({context,snap,pattern,close,apply,preview,receiver,connected,octave,members,player,startFrets=false,startTechnique,startVelocity,startHat=0,startPad=restPad,startControls=atRest,padBank,chooseBank}:{
  padBank?:number;chooseBank?:(n:number)=>void
  startHat?:number
  startPad?:PadPosition
  startControls?:PlayingControls
  startVelocity?:number
  startFrets?:boolean
  startTechnique?:FretTechnique
  context?:ArrangementContext
  player:Player
  snap:boolean
  members(on:boolean):void
  pattern:Pattern; close():void; apply(take:Pattern):void; preview(pitch:number,velocity:number):void
  receiver:RefObject<Receiver|null>; connected:boolean; octave:number
}) {
  const backing=useRef<Backing|null>(null)
  const [preparing,wait]=useState(false)
  const [limit,describeLimit]=useState('')
  const [lead,countdown]=useState(0)
  const begin=useRef(0)
  function silence(){
    player.stop()
    backing.current?.close()
    backing.current=null
  }
  useLayoutEffect(()=>silence,[player])
  const studio=pattern.starter ? starters[pattern.starter]?.studio : undefined
  const fretted=studio?.family==='Clean Guitar'
  const [frets,showFrets]=useState(!!fretted&&startFrets)
  const [technique,setTechnique]=useState(()=>startTechnique??savedTechnique(pattern))
  const solo=frets&&technique!=='bend'
  const playing=solo?fretPattern(pattern,technique):pattern
  const [{take,timing,armedAt,startedConnected},rearm]=useState(()=>
    arm(pattern,connected,!solo&&snap,frets&&!solo?'lower':undefined,startHat,startPad,startControls))
  const [blocked,warn]=useState(false)
  const [quantize,setQuantize]=useState(snap)
  const [lower,move]=useState(Math.min(72,octave))
  const [mergeError,conflict]=useState('')
  const [controls,showControls]=useState<TakeControls>(()=>({...atRest,...startControls}))
  const latest=useRef(controls)
  const {pedal}=controls
  const [pad,showPad]=useState(startPad)
  const lastPad=useRef(startPad)
  const [hat,setHat]=useState(startHat)
  const lastHat=useRef(startHat)
  function recordPedal(value:number) {
    const next=pedalMatches(pedal,value>=64)?0:value
    send(176,64,next)
  }
  useLayoutEffect(()=>()=>members(false),[members])
  const zone=take.zone??''
  const [step,update]=useState(0)
  const [active,held]=useState<number[]>([])
  const [result,finish]=useState<Pattern>()
  const [error,report]=useState('')
  const stopped=useRef(false)
  const {input,loading}=useStudioInput(player,playing,!result&&!error,zone==='lower'?0:zone==='upper'?15:-1,false,take)
  const glide=pattern.studio?.glide??(pattern.starter ? starters[pattern.starter]?.studio?.glide : 0)??0
  const pressure=studio && studio.model!==12 && studio.model!==14
    ? (pitch:number,value:number)=>send(160,pitch,value) : undefined
  const mixedTechniques=solo&&(playing.studio?.glide!==glide||pattern.notes.some(usesMembers))
  const drums=pattern.voice==='drums'
  const acousticKit=studio?.model===14
  const ambient=studio?.category==='Ambient'
  useLayoutEffect(()=>{
    // A new worklet starts fully open. Preserve the pedal position selected
    // in Play, even when arming before the processor reports readiness.
    if(input && !zone && !frets && !drums) {
      const now=performance.now()
      initialControls(latest.current,data=>input.send(data,now,false))
    }
    if(acousticKit && lastHat.current) input?.send(Uint8Array.of(176,4,lastHat.current),performance.now(),false)
    if(ambient && !zone) {
      const {x,y}=lastPad.current
      const now=performance.now()
      if(x!==restPad.x)input?.send(Uint8Array.of(176,74,x),now,false)
      if(y!==restPad.y)input?.send(Uint8Array.of(176,1,y),now,false)
    }
  },[input,acousticKit,ambient,zone,frets,drums])
  const steps=pattern.bars*16
  function surface(on:boolean,next:FretTechnique,nextZone:MidiTake['zone']=on&&next==='bend'?'lower':undefined){
    if(take.started||preparing||backing.current||(on===frets&&technique===next&&take.zone===nextZone))return
    showFrets(on)
    setTechnique(next)
    lastPad.current=restPad
    showPad(restPad)
    rearm(arm(pattern,connected,on&&next!=='bend'?false:quantize,nextZone))
    latest.current=atRest
    showControls(atRest)
    warn(false)
    members(!on&&!!nextZone)
  }
  async function accompany(){
    if(stopped.current||take.started||backing.current)return
    const audio=backing.current=new Backing()
    wait(true)
    try{
      const at=await audio.start(pattern,context)
      if(backing.current!==audio||stopped.current||document.hidden)return
      take.align(at)
      begin.current=at
    }catch(e){if(backing.current===audio)fail(e)}
    finally{if(backing.current===audio)wait(false)}
  }
  function fail(reason:unknown) {
    silence()
    stopped.current=true
    report(reason instanceof Error ? reason.message : 'Cannot use this take.')
  }
  function stop() {
    if (stopped.current) return
    stopped.current=true
    silence()
    try {
      const recorded=take.finish(performance.now())
      finish(solo?fretPattern(recorded,technique):recorded)
    }
    catch (reason) { fail(reason) }
  }

  useLayoutEffect(()=>{
    if (!frets && startedConnected && !connected && !stopped.current) {
      if (take.started) stop()
      else fail(Error('MIDI input disconnected.'))
    }
  },[startedConnected,connected,take,frets])

  useLayoutEffect(()=>{
    let frame=0
    const tick=()=>{
      if (stopped.current) return
      const now=performance.now()
      countdown(Math.max(0,Math.ceil((begin.current-now)/1000)))
      const position=take.position(now)
      if (position>=steps) {stop();return}
      update(take.started ? Math.floor(position)+1 : 0)
      frame=requestAnimationFrame(tick)
    }
    const hidden=()=>{
      if (document.hidden && !stopped.current) {
        if (take.started) stop()
        else fail(Error('Recording cancelled while Studio was hidden.'))
      }
    }
    const receive=(data:Uint8Array|null,time:number):void|false=>{
      if (stopped.current || document.hidden || time<armedAt || (backing.current&&!take.started)) return
      try {
        let captureTime=time
        if(solo){
          if(!data||time<begin.current||take.position(time)>=steps)return
          const at=timing.time(data,time)
          if(data[0]===144)warn(at===undefined)
          if(at===undefined)return false
          captureTime=at
        }
        const hit=take.receive(data,captureTime)
        if(data && !frets && !take.zone && !drums && time>=begin.current && take.position(time)<steps) {
          const next=followControl(latest.current,data,studio?.model===12)
          if(next!==latest.current) {
            latest.current=next
            showControls(next)
          }
        }
        if(acousticKit && data?.length===3 && data[0]>>>4===11 && (data[1]===4 || data[1]===121) &&
            data[2]<=127 && time>=begin.current && take.position(time)<steps) {
          lastHat.current=data[1]===4?data[2]:0
          setHat(lastHat.current)
        }
        if(ambient && !take.zone && data?.length===3 && data[0]>>>4===11 &&
            time>=begin.current && take.position(time)<steps && data[2]<=127) {
          const [,cc,value]=data
          if(cc===74||cc===1||cc===121) {
            const p=lastPad.current
            lastPad.current=cc===121?restPad:cc===74?{x:value,y:p.y}:{x:p.x,y:value}
            showPad(lastPad.current)
          }
        }
        const monitored=time>=begin.current && take.position(time)<steps && input?.send(data,time,!!hit)
        if (hit && !monitored) preview(hit.pitch,hit.velocity)
        if (data && ([8,9].includes(data[0]>>>4) || data[0]>>>4===11 && [64,66,120,121,123].includes(data[1])))
          held(take.held)
      } catch (reason) {
        if (reason instanceof TakeFull && take.count) {
          describeLimit(reason.message)
          stop()
        } else fail(reason)
      }
    }
    // The virtual fretboard owns the entire input while it is selected.
    receiver.current=frets?null:receive
    local.current=receive
    document.addEventListener('visibilitychange',hidden)
    frame=requestAnimationFrame(tick)
    return ()=>{
      document.removeEventListener('visibilitychange',hidden)
      cancelAnimationFrame(frame)
      receiver.current=local.current=null
    }
  },[armedAt,take,receiver,preview,steps,input,frets,solo,technique,timing,acousticKit,ambient,drums,studio?.model])

  const local=useRef<((data:Uint8Array,time:number)=>void|false)|null>(null)
  const send=(...data:number[])=>local.current?.(new Uint8Array(data),performance.now())
  return <fieldset className="os-take-keys">
    <div className="os-title">
      <div className="os-take-head">
        <h2>Record MIDI</h2>
        {!result&&!error&&<div className="os-rec-status">
          <Circle size={9} fill="currentColor"/>
          {lead?'Count-in · '+lead+' s':step ? 'Step '+step+' of '+steps : 'Ready'}
        </div>}
      </div>
      {!result&&!error&&<progress aria-label="Recording progress" max={steps} value={step}/>}
      {!result&&!error&&<button className="primary os-stop-take" disabled={!take.started} onClick={stop}><Square size={15}/>Stop take</button>}
      <button onClick={close}>Cancel</button>
    </div>
    {!result && !error && <>
      {fretted&&<div className="os-play-segment" role="group" aria-label="Record with">
        {[false,true].map(on=><button key={String(on)} disabled={take.started||preparing} aria-pressed={frets===on}
          onClick={()=>{if(on!==frets)surface(on,technique)}}>{on?'Fretboard':'Keyboard'}</button>)}
      </div>}
      {frets&&<FretTechniques value={technique} disabled={take.started||preparing} change={next=>surface(true,next)}/>}
      {frets?<p>{solo?fretHints[technique]:'Play one finger per string. Drag across frets for pitch or vertically to bend. Each string records its own curve.'}</p>:<p>{connected ? 'Play your controller' : drums ? 'Tap a pad' : 'Play a key'} to start at {pattern.tempo} BPM.
        {!connected && ' You can also connect a MIDI controller.'}</p>}
      {solo?<p>Mono · Free timing · Keeps {playing.studio?.glide} ms Glide. {mixedTechniques&&!!pattern.notes.length&&'Record a separate take to replace this pattern.'}</p>:
      <div className="os-rec-choice">
        <button disabled={take.started} aria-pressed={quantize} aria-label="Quantize MIDI recordings"
          onClick={()=>{if(!take.started){take.quantize=!quantize;setQuantize(!quantize)}}}>
          {quantize?'Snap 1/16':'Free timing'}</button>
        {!drums&&!zone&&<>
          <button disabled={lower<=24||take.started} onClick={()=>move(lower-12)} aria-label="Lower keyboard">−</button>
          {pitchName(lower,false)}–{pitchName(lower+23,false)}
          <button disabled={lower>=72||take.started} onClick={()=>move(lower+12)} aria-label="Raise keyboard">+</button>
        </>}
      </div>}
      {!drums && connected && !frets && <label>Expression input
        <select aria-label="Expression input" disabled={take.started||preparing} value={zone}
          onChange={e=>surface(false,technique,e.target.value==='lower'?'lower':e.target.value==='upper'?'upper':undefined)}>
          <option value="">Standard MIDI</option>
          <option value="lower">MPE · Lower zone</option>
          <option value="upper">MPE · Upper zone</option>
        </select>
        <span>MPE listens to all channels. Use one pitch per member and ±48 semitones.
          {studio && ' Only CC1 from the MPE manager channel is recorded.'}</span>
      </label>}
      {!!zone && glide>0 && <p role="status">For MPE chords, hold distinct pitches on separate members.
        Playback uses independent bends and turns off Glide for the whole pattern, including earlier takes.</p>}
      {(pattern.notes.length>0||context&&context.frame<end(context.state.doc))&&
        <button className="choice" disabled={preparing||take.started} onClick={()=>void accompany()}>
          {take.started?(backing.current?'Backing on':'Backing off'):preparing?'Preparing backing…':'Record with backing'}
        </button>}
      {solo&&blocked&&<span role="status">{timing.full?'Pattern full':'Repeat on a new step'}</span>}
      {ambient&&!zone&&<StudioMotionPad RangeInput={PadRange} {...pad} disabled={preparing||lead>0} change={(x,y)=>{
        const at=performance.now()
        if(x!==lastPad.current.x)local.current?.(Uint8Array.of(176,74,x),at)
        if(y!==lastPad.current.y)local.current?.(Uint8Array.of(176,1,y),at)
      }}/>}
      {acousticKit&&<HatPedal value={hat} disabled={preparing||lead>0} change={value=>send(176,4,value)}/>}
      {frets&&<PerformanceStrings key={technique} technique={technique} recording bass={pattern.voice==='bass'} velocity={startVelocity||96} send={send}/>}
      {!frets&&!zone&&<div className="os-take-surfaces">
      {(!drums||startVelocity===undefined)&&<Performance drums={drums} padBank={padBank} chooseBank={chooseBank} kit={pattern.kit} fullKit={acousticKit} base={lower+12} active={active}
        dynamic={startVelocity===0} pressure={pressure}
        play={(pitch,v)=>send(144,pitch,startVelocity||v||(drums?60:96))} release={pitch=>send(128,pitch,0)} second/>}
      <Performance drums={drums} padBank={padBank} chooseBank={!drums||startVelocity===undefined?undefined:chooseBank} kit={pattern.kit} fullKit={acousticKit} base={lower} active={active}
        dynamic={startVelocity===0} pressure={pressure}
        play={(pitch,v)=>send(144,pitch,startVelocity||v||96)} release={pitch=>send(128,pitch,0)}/>
      </div>}
      {!drums && !frets && !zone && <>
        <label>Expression · CC11<input type="range" aria-label="Record expression" min={0} max={127}
          value={controls.expression} onChange={e=>send(176,11,e.target.valueAsNumber)}/></label>
        <label>Pitch bend<input type="range" aria-label="Record pitch bend" min={-8192} max={8191}
          value={controls.bend} onChange={e=>{
            const value=e.target.valueAsNumber+8192
            send(224,value&127,value>>>7)
          }}/></label>
        {pattern.starter==='Concert grand' && <label className="os-seq-confirm"><input type="checkbox"
          checked={controls.sostenuto} onChange={e=>send(176,66,e.target.checked?127:0)}/>Sostenuto · hold current keys</label>}
        {pattern.starter==='Concert grand' && <label className="os-seq-confirm"><input type="checkbox"
          checked={pedalMatches(pedal,false)} onChange={()=>recordPedal(40)}/>Half pedal · longer decay</label>}
        <label className="os-seq-confirm"><input type="checkbox" checked={pedalMatches(pedal,true)} onChange={()=>recordPedal(127)}/>Sustain pedal</label>
        {studio && <PerformanceControls model={studio.model} controls={controls} send={send}/>}
      </>}
      {frets?<p>Velocity {startVelocity||96}</p>:startVelocity!==undefined?<p>{startVelocity?'Velocity '+startVelocity:'Touch near the bottom for a stronger attack.'}</p>:
        drums&&startVelocity===undefined&&<p>Top pads play softly. Lower pads accent the same kit.</p>}
      <p>{input && !loading ? acousticKit ? 'Live drum monitoring. Close the hi-hat pedal to choke an open hat. Recording keeps the last pedal value at each step.'
        : drums ? 'Live drum monitoring. Play a closed hat to cut off an open hat.'
        : solo ? 'Live monitoring. Play one string at a time.'
        : frets ? 'Live monitoring. Lift a finger to release its string.'
        : pressure&&!zone ? 'Live monitoring. Drag up or down on a held key to record its pressure.'
        : 'Live monitoring. Hold notes to hear bends, expression and sustain.'
        : loading ? 'Preparing live monitoring. Hold a key to play when ready.'
        : 'Keys preview short hits. Hold to record duration. Hear bends and expression with Loop after keeping the take.'}</p>
    </>}
    {error && <p role="alert">{error} The previous pattern is unchanged.</p>}
    {result && <>
      {limit && <p role="alert">{limit} You can keep the take up to that point.</p>}
      {take.retainedAfterLimit!==undefined && <p role="alert">Render limit reached.
        Only the first {take.retainedAfterLimit} of {take.count} {drums?'hits':'notes'} will be kept.
        {result.controls?.length ? ' All recorded controller changes remain.' : ''} Cancel to keep the previous pattern.</p>}
      {!frets && startedConnected && !connected && <p>MIDI input disconnected. Review the partial take before keeping it.</p>}
      <p role="status">{result.notes.length} {result.notes.length===1?'note':'notes'} · {result.controls?.length ?? 0} controller {result.controls?.length===1?'point':'points'}</p>
      {!!take.joined&&<p role="alert">{take.joined} rapid {take.joined===1?'repeat was':'repeats were'} combined with the stronger strike at the same {drums?'tick':'step'}.</p>}
      {!zone&&result.notes.some(n=>n.mpe?.some(p=>p.keyPressure))&&<p>Recorded pressure on individual keys.</p>}
      {zone&&<p>{result.notes.reduce((n,item)=>n+(item.mpe?.length??0),0)} per-note expression points · {zone} zone</p>}
      {solo&&<p>Mono · {technique==='hammer'?'Hammer / pull':'Slide'} · {result.studio?.glide} ms Glide</p>}
      {solo&&timing.skipped>0&&<p role="alert">Skipped {timing.skipped} rapid {timing.skipped===1?'repeat':'repeats'}. Repeat a pitch on a new step or use Bend for one continuous curve.</p>}
      {solo&&timing.full&&<p role="alert">The pattern is full. Kept the first {result.notes.length} notes for review.</p>}
      <ol className="os-take-review">{result.notes.map(n=><li key={n.step+'/'+n.pitch}>
        {pitchName(n.pitch,drums)} · Step {n.step+1} · {n.roll?1+n.roll.length+' hits':'Length '+n.length} · Velocity {n.velocity}</li>)}</ol>
      {!!pattern.notes.length && (mixedTechniques?
        <p>Overdub needs the same Glide and no per-note bends. Cancel to keep the original or replace it with this take. Undo restores the original.</p>:<>
        {!zone && glide>0 && pattern.notes.some(usesMembers) &&
          <p role="status">Overdub keeps independent bends and turns Glide off. Replace with take uses your saved Glide.</p>}
        <button className="choice" onClick={()=>{
          try{apply(overdub(pattern,result))}
          catch(e){conflict(e instanceof Error?e.message:'Cannot combine these takes.')}
        }}>Overdub onto pattern</button>
        <p>Overdub keeps previous notes. New controller values win on the same step. Replace starts over. Undo restores the original.</p>
        {mergeError&&<p role="alert">{mergeError}</p>}
      </>)}
      <button className="primary" onClick={()=>apply(result)}>{pattern.notes.length?'Replace with take':'Keep take'}</button>
    </>}
  </fieldset>
}
