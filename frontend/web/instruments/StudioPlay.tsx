import {useEffect,useLayoutEffect,useRef,useState,type RefObject} from 'react'
import {patternPlayback} from './starters'
import {atRest,pressureLabel,type PlayStart,type PlayingControls} from './playHandoff'
import {ChevronLeft,ChevronRight,Circle,Grid3X3,Guitar,Piano,VolumeX} from 'lucide-react'
import {restPad,StudioMotionPad,type PadPosition} from '../../src/components/builtin/StudioMotionPad'
import {PadRange} from './PadRange'
import {auditionVelocities,studioVoices,type StudioVoice} from '../../src/data/studioVoices'
import {Performance} from './Surfaces'
import {HatPedal} from './HatPedal'
import {FretTechniques,PerformanceStrings} from './PerformanceStrings'
import {fretHints,fretPattern,savedTechnique,type FretTechnique} from './stringInput'
import {useStudioInput} from './studioLive'
import {pitchName,type Pattern} from './pattern'
import type {Player} from './player'
import './studioPlay.css'

const layouts=[
  {models:[1,2,3,6],names:['Solo','Section','Pizzicato','Spiccato']},
  {models:[7,10,8,11],names:['Acoustic','Clean','Drive','Muted']},
  {models:[4,5],names:['Flute','Tenor sax']},
  {models:[13,15],names:['Poly','Lead']},
  {models:[16,17,18],names:['Velvet','Glass','Tide']},
]
const kitHints=[
  'Close the open hat with a pedal or closed hit.',
  'Try the felt kick and tight snare. Change strength for quieter hits.',
  'Use the pedal to shorten Open edge. Press through 112 to close it.',
  'Compare the open and muted congas at the same strength.',
  'Compare short and long scrapes, then try both triangles.',
]
const dynamics=Object.entries({...auditionVelocities,Touch:0})
export function StudioPlay({sound,pattern,player,change,record,close,padBank,chooseBank}:{
  padBank?:number;chooseBank?:(n:number)=>void
  sound:StudioVoice;pattern:Pattern;player:Player;change:(name:string)=>void
  record:(start:PlayStart)=>void;close:()=>void
}) {
  const ref=useRef<HTMLDialogElement>(null)
  const [mode,setMode]=useState<'keys'|'frets'>(sound.family==='Clean Guitar'?'frets':'keys')
  const [technique,setTechnique]=useState<FretTechnique>(()=>savedTechnique(pattern))
  const [octave,move]=useState(sound.model===9?36:sound.family==='Clean Guitar'||sound.model===5?48:60)
  const [dynamic,setDynamic]=useState<number>(sound.family==='Clean Guitar'?auditionVelocities.Medium:0)
  const [session,restart]=useState(0)
  const controls=useRef<PlayingControls>(atRest)
  const [hat,setHat]=useState(0)
  const [xy,openXY]=useState(false)
  const [pad,movePad]=useState(restPad)
  const ambient=sound.category==='Ambient'
  const [monitor,describe]=useState('Preparing…')
  const group=layouts.find(g=>g.models.includes(sound.model))
  const kit=sound.model===14
  const fretted=sound.family==='Clean Guitar'
  const frets=fretted && mode==='frets'
  const playing=frets?fretPattern(pattern,technique):patternPlayback(pattern)
  const chosen=playing.studio??sound
  const status=kit?'49 sounds':frets&&technique==='bend'?'↔ Pitch · ↕ Bend':
    !chosen.glide?'Polyphonic':fretted&&chosen.glide<=25?'Mono · Hammer / pull':'Mono · '+chosen.glide+' ms glide'
  useEffect(()=>{
    const el=ref.current!
    el.showModal()
    return ()=>{el.close();player.stop()}
  },[player])
  return <dialog ref={ref} aria-label="Play instrument" className="os-play-deck"
    onCancel={e=>{e.preventDefault();e.stopPropagation();close()}} onKeyDown={e=>e.stopPropagation()}>
    <header>
      <button type="button" aria-label="Back to grid" onClick={close}><Grid3X3 size={16}/><span>Grid</span></button>
      <div><strong>{sound.name}</strong>
        <small aria-live="polite">{monitor||status}</small></div>
      <button aria-label="Stop all notes" title="Stop all notes" onClick={()=>{player.stop();setHat(0);movePad(restPad);restart(x=>x+1)}}><VolumeX size={17}/></button>
      <button className="os-arm" aria-label="Record this instrument" onClick={()=>record({
        frets,octave,velocity:frets?dynamic||auditionVelocities.Medium:dynamic,technique,hat,
        pad:ambient?pad:undefined,controls:controls.current,
      })}>
        <Circle fill="currentColor" size={12}/><span>Record</span></button>
    </header>
    <div className="os-play-options">
      {group&&<div className="os-play-segment" role="group" aria-label="Playing style">
        {group.models.map((model,i)=>{
          const voice=studioVoices.find(v=>v.model===model)!
          return <button key={model} aria-label={voice.name} aria-pressed={model===sound.model}
            onClick={()=>{if(model!==sound.model){player.stop();change(voice.name)}}}>{group.names[i]}</button>
        })}
      </div>}
      {ambient&&<button type="button" className="os-play-xy" aria-pressed={xy} aria-label="Show motion pad"
        title="Drag to change colour and motion together" onClick={()=>openXY(!xy)}>XY</button>}
      {fretted&&<div className="os-play-segment" role="group" aria-label="Playing surface">
        <button aria-pressed={frets} onClick={()=>setMode('frets')}><Guitar size={16}/>Frets</button>
        <button aria-pressed={!frets} onClick={()=>setMode('keys')}><Piano size={16}/>Keys</button>
      </div>}
    </div>
    <div className="os-play-actions">
      <div className="os-play-segment" role="group" aria-label="Playing velocity">
        {dynamics.map(([label,value])=>frets&&!value?null:
          <button key={label} title={value?'Velocity '+value:'Set velocity by touch position'} aria-pressed={(frets?dynamic||auditionVelocities.Medium:dynamic)===value} onClick={()=>setDynamic(value)}>{label}</button>)}
      </div>
      {frets&&<FretTechniques value={technique} change={setTechnique}/>}
      {!kit&&!frets&&<div className="os-register">
        <button aria-label="Down one octave" disabled={octave<=24} onClick={()=>move(octave-12)}><ChevronLeft size={19}/></button>
        <span>{pitchName(octave,false)} – {pitchName(octave+11,false)}</span>
        <button aria-label="Up one octave" disabled={octave>=84} onClick={()=>move(octave+12)}><ChevronRight size={19}/></button>
      </div>}
    </div>
    <LiveDeck key={[sound.model,mode,technique,session].join('-')} pattern={playing}
      {...{controls,player,kit,frets,technique,dynamic,octave,sound,describe,padBank,chooseBank,hat,setHat,xy,pad,movePad}}/>
  </dialog>
}

function LiveDeck({controls,pattern,player,kit,frets,technique,dynamic,octave,sound,describe,padBank,chooseBank,hat,setHat,xy,pad,movePad}:{
  controls:RefObject<PlayingControls>
  xy:boolean;pad:PadPosition;movePad:(value:PadPosition)=>void
  padBank?:number;chooseBank?:(n:number)=>void
  hat:number;setHat:(n:number)=>void
  describe(message:string):void
  technique:FretTechnique
  pattern:Pattern;player:Player;kit:boolean;frets:boolean;dynamic:number;octave:number;sound:StudioVoice
}){
  const {input,loading}=useStudioInput(player,pattern,true,frets&&technique==='bend'?0:-1)
  // Short landscape screens fold the large readout away. Keep monitor
  // readiness visible next to the instrument name in both orientations.
  useEffect(()=>describe(loading?'Preparing…':!input?'Short previews':''),[loading,input,describe])
  const [problem,report]=useState('')
  const [active,show]=useState<number[]>([])
  const [bend,setBend]=useState(0)
  const [pressure,setPressure]=useState(0)
  const [volume,setVolume]=useState(127)
  const [pedal,setPedal]=useState(0)
  useLayoutEffect(()=>{
    controls.current={expression:volume,pressure,pedal}
  },[controls,volume,pressure,pedal])
  function damper(value:number) {
    const next=pedal===value ? 0 : value
    setPedal(next)
    send(176,64,next)
  }
  const [latch,setLatch]=useState(false)
  function send(...data:number[]){
    const kind=data[0]>>4,key=data[1],strike=kind===9&&data[2]>0
    const live=input?.send(Uint8Array.from(data),performance.now(),strike)
    if(strike){
      if(!frets)show(prev=>[...prev.filter(n=>n!==key),key])
      if(!live)void player.trySound(pattern,key,data[2]).catch(()=>report('Check your audio output.'))
    }
    if(!frets&&kind===8)show(prev=>prev.filter(n=>n!==key))
  }
  function wheel(value:number){
    setBend(value)
    send(224,(value+8192)&127,(value+8192)>>7)
  }
  const voice=sound.model
  const spatial=voice>=16 && xy
  // A second finger can replace the captured slider before pointerup or blur.
  useLayoutEffect(()=>{
    if(!spatial||!bend)return
    setBend(0)
    input?.send(Uint8Array.of(224,0,64),performance.now(),false)
  },[spatial,bend,input])
  useLayoutEffect(()=>{
    if(!input||voice<16)return
    const now=performance.now()
    input.send(Uint8Array.of(176,74,pad.x),now,false)
    input.send(Uint8Array.of(176,1,pad.y),now,false)
  },[input,voice,pad])
  const touch=!kit && voice!==12 && input
  const rise=pattern.studio?.attack??('attack' in sound?sound.attack:0)
  const clickPreview={loading,duration:Math.max(240,Math.min(2000,rise+200))}
  const pressureName=pressureLabel(voice)
  const status=problem|| (loading?'Preparing sound… Hold a key to play when ready.':!input?'Short previews only. Reopen Play to retry live controls.':'')
  return <>
    <div className="os-play-readout" role="status" data-xy={spatial}>
      <strong>{active.length?active.map(key=>pitchName(key,kit)).join(' · '):'Ready'}</strong>
      <span>{status||(spatial?'Drag right for brightness and up for movement. Sustain keeps notes ringing.':frets?fretHints[technique]:
        touch ? (dynamic?'Drag up or down on a held key for pressure.':'Tap low for a firmer attack. Drag vertically for pressure.') :
        !dynamic?'Touch near the bottom for a firmer hit, near the top for a softer one.':kit?kitHints[padBank??0]:sound.tip)}</span>
    </div>
    {kit&&<HatPedal value={hat} disabled={!input} change={value=>{setHat(value);send(176,4,value)}}/>}
    {spatial&&<StudioMotionPad RangeInput={PadRange} {...pad} disabled={!input} change={(x,y)=>movePad({x,y})}/>}
    {!frets&&!kit&&<div className="os-play-wheels" data-xy={spatial}>
      {!spatial&&<label><span>Bend <output>{(bend/4096).toFixed(2)} st</output></span>
        <input aria-label="Pitch bend" type="range" min={-8192} max={8191} value={bend} disabled={!input}
          onChange={e=>wheel(e.target.valueAsNumber)} onPointerUp={()=>wheel(0)}
          onPointerCancel={()=>wheel(0)} onKeyUp={()=>wheel(0)} onBlur={()=>wheel(0)}/></label>}
      {!spatial&&voice!==12&&<label><span>{pressureName}<output>{Math.round(pressure*100/127)}%</output></span>
        <input aria-label={pressureName} type="range" min={0} max={127} disabled={!input}
          value={pressure} onChange={e=>{setPressure(e.target.valueAsNumber);send(208,e.target.valueAsNumber)}}/></label>}
      <label><span>Expression<output>{Math.round(volume*100/127)}%</output></span>
        <input aria-label="Expression" type="range" min={0} max={127} disabled={!input}
          value={volume} onChange={e=>{setVolume(e.target.valueAsNumber);send(176,11,e.target.valueAsNumber)}}/></label>
      {voice===12&&<button aria-pressed={latch} disabled={!input} title="Sustain only the keys held now"
        onClick={()=>{setLatch(!latch);send(176,66,latch?0:127)}}>Sostenuto</button>}
      {voice===12&&<button aria-pressed={pedal===40} disabled={!input} title="Let released notes ring a little longer"
        onClick={()=>damper(40)}>Half pedal</button>}
      <button aria-pressed={pedal===127} disabled={!input} onClick={()=>damper(127)}>Sustain</button>
    </div>}
    {frets?<PerformanceStrings clickPreview={clickPreview} technique={technique} showNotes={show} bass={sound.model===9} velocity={dynamic||auditionVelocities.Medium} send={send}/>:
      <Performance clickPreview={clickPreview} drums={kit} padBank={padBank} chooseBank={chooseBank} fullKit dynamic={!dynamic} base={octave} active={active}
        pressure={touch?(key,value)=>send(160,key,value):undefined}
        play={(key,vel)=>send(144,key,dynamic||vel||96)} release={key=>send(128,key,0)}/>}
  </>
}
