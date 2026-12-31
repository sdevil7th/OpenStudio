import { useLayoutEffect, useRef, useState, type RefObject } from 'react'
import { Circle, Square } from 'lucide-react'
import {Backing} from './backing'
import type {ArrangementContext} from './arrange'
import {end} from '../session'
import { MidiTake,overdub } from './take'
import { PerformanceStrings } from './PerformanceStrings'
import { Performance } from './Surfaces'
import { pitchName, type Pattern } from './pattern'
import { useStudioInput } from './studioLive'
import { starters } from './starters'
import type { Player } from './player'

export type Receiver=(data:Uint8Array|null,time:number)=>void
export function TakeRecorder({context,snap,pattern,close,apply,preview,receiver,connected,octave,members,player,startFrets=false,startVelocity}:{
  startVelocity?:number
  startFrets?:boolean
  context?:ArrangementContext
  player:Player
  snap:boolean
  members(on:boolean):void
  pattern:Pattern; close():void; apply(take:Pattern):void; preview(pitch:number,velocity:number):void
  receiver:RefObject<Receiver|null>; connected:boolean; octave:number
}) {
  const backing=useRef<Backing|null>(null)
  const [preparing,wait]=useState(false)
  const [lead,countdown]=useState(0)
  const begin=useRef(0)
  function silence(){
    player.stop()
    backing.current?.close()
    backing.current=null
  }
  useLayoutEffect(()=>silence,[player])
  const fretted=pattern.starter && starters[pattern.starter]?.studio?.family==='Clean Guitar'
  const [frets,showFrets]=useState(!!fretted&&startFrets)
  const [take]=useState(()=>Object.assign(new MidiTake(pattern),{quantize:snap,...(frets&&{zone:'lower' as const})}))
  const [quantize,setQuantize]=useState(snap)
  const [lower,move]=useState(Math.min(72,octave))
  const [mergeError,conflict]=useState('')
  useLayoutEffect(()=>()=>members(false),[members])
  const [zone,selectZone]=useState(frets?'lower':'')
  const [step,update]=useState(0)
  const [active,held]=useState<number[]>([])
  const [result,finish]=useState<Pattern>()
  const [error,report]=useState('')
  const stopped=useRef(false)
  const [armedAt]=useState(()=>performance.now())
  const [startedConnected]=useState(connected)
  const {input,loading}=useStudioInput(player,pattern,!result&&!error,zone==='lower'?0:zone==='upper'?15:-1,false,true)
  const glide=pattern.studio?.glide??(pattern.starter ? starters[pattern.starter]?.studio?.glide : 0)??0
  const drums=pattern.voice==='drums'
  const steps=pattern.bars*16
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
    try { finish(take.finish(performance.now())) }
    catch (reason) { fail(reason) }
  }

  useLayoutEffect(()=>{
    if (startedConnected && !connected && !stopped.current) {
      if (take.started) stop()
      else fail(Error('MIDI input disconnected.'))
    }
  },[startedConnected,connected,take])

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
    const receive=(data:Uint8Array|null,time:number)=>{
      if (stopped.current || document.hidden || time<armedAt || (backing.current&&!take.started)) return
      try {
        const hit=take.receive(data,time)
        const monitored=time>=begin.current && take.position(time)<steps && input?.send(data,time,!!hit)
        if (hit && !monitored) preview(hit.pitch,hit.velocity)
        if (data && ([8,9].includes(data[0]>>>4) || data[0]>>>4===11 && [64,66,120,121,123].includes(data[1])))
          held(take.held)
      } catch (reason) { fail(reason) }
    }
    // The fretboard reserves lower-zone member channels for its strings.
    receiver.current=frets?null:receive
    local.current=receive
    document.addEventListener('visibilitychange',hidden)
    frame=requestAnimationFrame(tick)
    return ()=>{
      document.removeEventListener('visibilitychange',hidden)
      cancelAnimationFrame(frame)
      receiver.current=local.current=null
    }
  },[armedAt,take,receiver,preview,steps,input,frets])

  const local=useRef<Receiver|null>(null)
  const send=(...data:number[])=>local.current?.(new Uint8Array(data),performance.now())
  return <fieldset className="os-take-keys">
    <div className="os-title"><h2>Record MIDI</h2><button onClick={close}>Cancel</button></div>
    {!result && !error && <>
      {fretted&&<div className="os-play-segment" role="group" aria-label="Record with">
        {[false,true].map(on=><button key={String(on)} disabled={take.started||preparing} aria-pressed={frets===on}
          onClick={()=>{
            if(take.started||on===frets)return
            showFrets(on)
            selectZone(on?'lower':'')
            take.zone=on?'lower':undefined
            members(false)
          }}>{on?'Fretboard':'Keyboard'}</button>)}
      </div>}
      {frets?<p>Play one finger per string. Slide sideways or bend vertically. Each string records its own pitch curve.</p>:<p>{connected ? 'Play your controller or the keys below.' : 'Play the keys below, or connect Web MIDI first.'}
        {' '}Play to start at {pattern.tempo} BPM or use the backing when available.</p>}
      <div className="os-rec-choice">
        <button disabled={take.started} aria-pressed={quantize} aria-label="Quantize MIDI recordings"
          onClick={()=>{if(!take.started){take.quantize=!quantize;setQuantize(!quantize)}}}>
          {quantize?'Snap 1/16':'Free timing'}</button>
        {!drums&&!zone&&<>
          <button disabled={lower<=24||take.started} onClick={()=>move(lower-12)} aria-label="Lower keyboard">−</button>
          {pitchName(lower,false)}–{pitchName(lower+23,false)}
          <button disabled={lower>=72||take.started} onClick={()=>move(lower+12)} aria-label="Raise keyboard">+</button>
        </>}
      </div>
      {!drums && connected && !frets && <label>Expression input
        <select aria-label="Expression input" disabled={take.started} value={zone} onChange={e=>{selectZone(e.target.value);members(!!e.target.value);take.zone=e.target.value as typeof take.zone||undefined}}>
          <option value="">Standard MIDI</option>
          <option value="lower">MPE · Lower zone</option>
          <option value="upper">MPE · Upper zone</option>
        </select>
        <span>MPE listens to all channels. Use one pitch per member and ±48 semitones.</span>
      </label>}
      {!!zone && glide>0 && <p role="status">For MPE chords, hold distinct pitches on separate members.
        Playback uses independent bends and turns off Glide for the whole pattern, including earlier takes.</p>}
      {!take.started&&(pattern.notes.length>0||context&&context.frame<end(context.state.doc))&&
        <button className="choice" disabled={preparing} onClick={()=>void accompany()}>
          {preparing?'Preparing backing…':'Record with backing'}
        </button>}
      <div className="os-rec-status">
        <Circle size={12} fill="currentColor"/>{lead?'Count-in · '+lead+' s':step ? 'Step '+step+' of '+steps : 'Waiting for first note'}
      </div>
      <progress aria-label="Recording progress" max={steps} value={step}/>
      {frets&&<PerformanceStrings recording bass={pattern.voice==='bass'} velocity={startVelocity||96} send={send}/>}
      {!zone&&<Performance drums={drums} kit={pattern.kit} fullKit={pattern.starter==='Acoustic kit'} base={lower+12} active={active}
        dynamic={startVelocity===0}
        play={(pitch,v)=>send(144,pitch,startVelocity||v||(drums?60:96))} release={pitch=>send(128,pitch,0)} second/>}
      {!zone&&<Performance drums={drums} kit={pattern.kit} fullKit={pattern.starter==='Acoustic kit'} base={lower} active={active}
        dynamic={startVelocity===0}
        play={(pitch,v)=>send(144,pitch,startVelocity||v||96)} release={pitch=>send(128,pitch,0)}/>}
      {!drums && !zone && <>
        <label>Expression · CC11<input type="range" aria-label="Record expression" min={0} max={127}
          defaultValue={127} onChange={e=>send(176,11,e.target.valueAsNumber)}/></label>
        <label>Pitch bend<input type="range" aria-label="Record pitch bend" min={-8192} max={8191}
          defaultValue={0} onChange={e=>{
            const value=e.target.valueAsNumber+8192
            send(224,value&127,value>>>7)
          }}/></label>
        {pattern.starter==='Concert grand' && <label className="os-seq-confirm"><input type="checkbox"
          onChange={e=>send(176,66,e.target.checked?127:0)}/>Sostenuto · hold current keys</label>}
        <label className="os-seq-confirm"><input type="checkbox" onChange={e=>send(176,64,e.target.checked?127:0)}/>Sustain pedal</label>
      </>}
      {startVelocity!==undefined?<p>{startVelocity?'Velocity '+startVelocity:'Touch near the bottom for a stronger attack.'}</p>:
        drums&&<p>Top pads play softly. Lower pads accent the same kit.</p>}
      <p>{input && !loading ? drums ? 'Live drum monitoring. Play a closed hat to cut off an open hat.'
        : frets ? 'Live monitoring. Slide along a string. Drag up or down to bend the note.'
        : 'Live monitoring. Hold notes to hear bends, expression and sustain.'
        : loading ? 'Preparing live monitoring. Hold a key to play when ready.'
        : 'Keys preview short hits. Hold to record duration. Hear bends and expression with Loop after keeping the take.'}</p>
      <button className="primary os-stop-take" disabled={!take.started} onClick={stop}><Square size={15}/>Stop take</button>
    </>}
    {error && <p role="alert">{error} The previous pattern is unchanged.</p>}
    {result && <>
      {startedConnected && !connected && <p>MIDI input disconnected. Review the partial take before keeping it.</p>}
      <p role="status">{result.notes.length} {result.notes.length===1?'note':'notes'} · {result.controls?.length ?? 0} controller {result.controls?.length===1?'point':'points'}</p>
      {zone&&<p>{result.notes.reduce((n,item)=>n+(item.mpe?.length??0),0)} per-note expression points · {zone} zone</p>}
      <ol className="os-take-review">{result.notes.map(n=><li key={n.step+'/'+n.pitch}>
        {pitchName(n.pitch,drums)} · Step {n.step+1} · Length {n.length} · Velocity {n.velocity}</li>)}</ol>
      {!!pattern.notes.length && <>
        <button className="choice" onClick={()=>{
          try{apply(overdub(pattern,result))}
          catch(e){conflict(e instanceof Error?e.message:'Cannot combine these takes.')}
        }}>Overdub onto pattern</button>
        <p>Overdub keeps previous notes. New controller values win on the same step. Replace starts over. Undo restores the original.</p>
        {mergeError&&<p role="alert">{mergeError}</p>}
      </>}
      <button className="primary" onClick={()=>apply(result)}>{pattern.notes.length?'Replace with take':'Keep take'}</button>
    </>}
  </fieldset>
}
