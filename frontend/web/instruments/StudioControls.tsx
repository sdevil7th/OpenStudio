import { auditionVelocities as velocities } from '../../src/data/studioVoices'
import { StudioGlide } from '../../src/components/builtin/StudioGlide'
import {usesMembers} from './mpe'
import { useEffect, useRef, useState } from 'react'
import { Play, RotateCcw, Square, X } from 'lucide-react'
import { pitchName, studioFields, atmosphereFields, validatePattern, type Pattern, type StudioSettings } from './pattern'
import { factoryStudio, starters } from './starters'
import { Performance } from './Surfaces'
import { Setting } from './Setting'
import type { Player } from './player'

const ids = Object.keys(studioFields) as (keyof typeof studioFields)[]
const same = (a:StudioSettings,b:StudioSettings)=>a.attack===b.attack&&ids.every(id=>a[id]===b[id])

// The draft stays local until Apply. Comparing, trying keys and restoring
// factory values must never add individual steps to the pattern history.
export function StudioControls({ starter, pattern, pitch, player, apply, close }:{
  starter:string; pattern:Pattern; pitch:number; player:Player
  apply(settings?:StudioSettings):void; close():void
}) {
  const dialog=useRef<HTMLDialogElement>(null)
  const request=useRef(0)
  const factory=factoryStudio(starter)
  const original=pattern.studio??factory
  const [draft,setDraft]=useState(original)
  const [playing,play]=useState<'original'|'draft'>()
  const [padBank,chooseBank]=useState(0)
  const [velocity,setVelocity]=useState<number>(velocities.Medium)
  const [error,warn]=useState('')
  const drums=pattern.voice==='drums'
  const sound=starters[starter].studio!
  const base=Math.floor(pitch/12)*12
  const independent=pattern.notes.some(usesMembers)

  function stop() {
    request.current++
    player.stop()
    play(undefined)
  }
  useEffect(()=>{
    const panel=dialog.current!
    panel.showModal()
    const hide=()=>{ if (document.hidden) stop() }
    document.addEventListener('visibilitychange',hide)
    return ()=>{
      document.removeEventListener('visibilitychange',hide)
      request.current++
      player.stop()
      panel.close()
    }
  },[player])

  function update(next:StudioSettings) {
    stop()
    warn('')
    setDraft(next)
  }
  const edited=()=>validatePattern({...pattern,studio:draft})
  async function listen(which:'original'|'draft',key?:number) {
    if (key===undefined || playing) stop()
    if (key===undefined && playing===which) return
    const token=request.current
    warn('')
    try {
      const target=which==='original'?pattern:edited()
      if (key!==undefined || !target.notes.length) {
        await player.trySound(target,key??pitch,velocity)
      } else {
        play(which)
        await player.loop(target,step=>{if(step<0 && token===request.current) play(undefined)})
      }
    } catch (reason) {
      if (token!==request.current) return
      if (playing || key===undefined) stop()
      warn(reason instanceof Error?reason.message:'Unable to preview this sound.')
    }
  }
  return <dialog ref={dialog} className="os-synth os-studio-tone" aria-label={starter+' tone'}
    onKeyDown={e=>e.stopPropagation()} onCancel={e=>{e.preventDefault();e.stopPropagation();close()}}>
    <form onSubmit={e=>{
      e.preventDefault()
      if (same(draft,original)) { close();return }
      try {
        const next=edited()
        apply(same(draft,factory)?undefined:next.studio)
      } catch (reason) { warn(reason instanceof Error?reason.message:'Check the tone settings.') }
    }}>
      <fieldset>
        <div className="os-title">
          <h2>{starter}</h2>
          <button type="button" className="os-reset-tone" disabled={same(draft,factory)}
            aria-label="Reset tone" onClick={()=>update(factory)}><RotateCcw size={15}/>Reset</button>
          <button type="button" aria-label="Close tone controls" onClick={close}><X size={18}/></button>
        </div>
        <div className="os-synth-body">
          <p className="os-studio-tip"><strong>{sound.category}</strong> {sound.tip}
            {sound.family==='Clean Guitar' && ' Lower Colour to pluck near the neck. Raise it to pluck near the bridge.'}</p>
          <div className="os-synth-settings">
            {draft.attack!==undefined&&<Setting range={atmosphereFields.attack} value={draft.attack} change={attack=>update({...draft,attack})}/>}
            {ids.filter(id=>drums?id==='colour'||id==='gain':id!=='glide'||!independent).map(id=>
              <Setting key={id} range={draft.attack!==undefined?atmosphereFields[id]:studioFields[id]} value={draft[id]} change={v=>update({...draft,[id]:v})}/>)}
          </div>
          {sound.family==='Clean Guitar'&&!independent&&
            <StudioGlide value={draft.glide} change={glide=>update({...draft,glide})}/>}
          {!drums&&<p role="status">{independent ?
            'Per-note expression · Each key follows its own bend. Glide is off for this entire pattern.' :
            sound.family==='Clean Guitar' && draft.glide>0 && draft.glide<=25 ?
            'Loop overlapping notes to hear hammer-ons going up and pull-offs going down. Or apply and play the Keys.' :
            sound.family==='Clean Guitar' ?
            draft.glide>0 ? 'Loop overlapping notes to slide. Or apply and play the Keys. Frets has its own technique.' :
            'Overlapping keys play chords. For connected notes, choose Hammer / pull or Slide.' :
            draft.glide>0 ?
            'Mono pattern · Overlap notes to slide. Leave a gap for a fresh attack.' :
            'Polyphonic pattern · Raise Glide to slide between overlapping notes in mono.'}</p>}
          <div role="group" aria-label="Audition velocity" className="os-synth-pages">
            {Object.entries(velocities).map(([label,v])=>
              <button type="button" key={label} title={'Velocity '+v} aria-pressed={velocity===v}
                onClick={()=>setVelocity(v)}>{label}</button>)}
          </div>
          <Performance drums={drums} fullKit {...{padBank,chooseBank}} base={base} active={[]} play={key=>void listen('draft',key)}/>
        </div>
        <div className="os-synth-footer">
          {error&&<p role="alert">{error}</p>}
          <div>
            <button type="button" aria-label={playing==='original'?'Stop original':'Original'} aria-pressed={playing==='original'} onClick={()=>void listen('original')}>
              {playing==='original'&&<Square size={13}/>}Original
            </button>
            <button type="button" aria-label={playing==='draft'?(pattern.notes.length?'Stop loop':'Stop preview'):undefined}
              aria-pressed={playing==='draft'} onClick={()=>void listen('draft')}>
              {playing==='draft'?<Square size={13}/>:<Play size={14}/>}{pattern.notes.length?'Loop':pitchName(pitch,drums)}
            </button>
            <button className="primary">Apply tone</button>
          </div>
        </div>
      </fieldset>
    </form>
  </dialog>
}
