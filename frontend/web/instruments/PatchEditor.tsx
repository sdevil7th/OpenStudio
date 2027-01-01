import { useEffect, useRef, useState } from 'react'
import { Download, Drum, FolderOpen, Piano, Play, RotateCcw, Square, X } from 'lucide-react'
import { pitchName, validatePattern, type Pattern } from './pattern'
import { factorySynth, loadPreset, parameters, presetFile, synthPresets, type ControlId, type Patch } from './synth'
import { articulation, assignTrigger, independentKit, lanes, factoryKit, kitFile, kitParameters, kitPresets, loadKit, pads, pieceParameters, type KitPatch } from './kit'
import { Performance } from './Surfaces'
import { Setting } from './Setting'
import { SoundLibrary } from './SoundLibrary'
import type { InstrumentPatch } from './patchLibrary'
import { Routing } from './Routing'
import type { Range } from './parameters'
import { acousticFile, acousticPresets, factoryAcoustic, guitarFields, loadAcoustic, pianoFields, type AcousticPatch } from './acoustic'
import { starters } from './starters'
import type { Player } from './player'
import './synth.css'

const pages={
  Voice:['oscillatorAShape','oscillatorBShape','oscillatorBlend','detuneCents','subLevel','noiseLevel','brightness','outputGain'],
  Amp:['attackMs','decayMs','sustain','releaseMs'],
  Filter:['filterMode','filterCutoff','filterQ','filterKeyTrack','filterEnvelope','filterEnvelopeSource'],
  'Filter ADSR':['filterAttackMs','filterDecayMs','filterSustain','filterReleaseMs','filterVelocity'],
  LFO:['lfoDestination','lfoShape','lfoRate','lfoDepth'],
  Matrix:[], Macros:[],
} satisfies Record<string,ControlId[]>
type Page=keyof typeof pages

function SynthControls({patch:{starter,synth},update}:{patch:Patch;update(next:Patch):void}) {
  const [page,view]=useState<Page>('Voice')
  const uses=(source:number)=>synth.matrix?.routes.some(r=>r.enabled && r.source===source)
  const active=(id:ControlId)=> {
    if (page==='Filter') return id==='filterMode' || synth.filterMode!==0
    if (page==='Filter ADSR') return uses(6) || (synth.filterMode!==0 && synth.filterEnvelopeSource===1)
    if (page==='LFO') return id==='lfoDestination' || synth.lfoDestination!==0 || (id!=='lfoDepth' && uses(7))
    return true
  }
  return <>
    <div role="group" aria-label="Synth controls" className="os-synth-pages os-synth-tabs">
      {(Object.keys(pages) as Page[]).map(item=>
        <button key={item} type="button" aria-pressed={page===item} onClick={()=>view(item)}>{item}</button>)}
    </div>
    {(page==='Matrix' || page==='Macros') && <Routing synth={synth} macros={page==='Macros'} change={matrix=>{
      const next={...synth}
      if (matrix) next.matrix=matrix
      else delete next.matrix
      update({starter,synth:next})
    }}/>}
    <div className="os-synth-settings">
      {pages[page].filter(active).map(id=>
        <Setting key={id} range={parameters[id]} value={synth[id]} change={v=>update({starter,synth:{...synth,[id]:v}})}/>)}
    </div>
    {page==='Voice' && <p>Apply to replace the current pitched sound. Notes and controllers stay in place.</p>}
    {page==='Amp' && <p>Release continues until the next strike of the same key or the end of the pattern.</p>}
    {page==='Filter' && synth.filterMode===0 && <p>Legacy uses Brightness on the Voice page. Choose another filter to adjust cutoff and resonance.</p>}
    {page==='Filter ADSR' && !uses(6) && (synth.filterMode===0 || !synth.filterEnvelopeSource || !synth.filterEnvelope) &&
      <p>On the Filter page, select a pass filter, set Envelope above or below zero and choose Independent.</p>}
    {page==='LFO' && (synth.lfoDestination===1 && synth.filterMode===0 ?
      <p>To modulate cutoff, choose a pass filter on the Filter page.</p> :
      <p>The LFO starts with each key. Choose a destination and increase depth, or use it as a source in Matrix.</p>)}
  </>
}

function KitControls({patch:{starter,kit},update,preview,pad,select}:{
  patch:KitPatch; update(next:KitPatch):void; preview(pitch:number):void; pad:number; select(pad:number):void
}) {
  const [main,show]=useState(true)
  const slots=kit.pieces.length===lanes.length?lanes:pads
  const piece=kit.pieces[pad]
  const fields=pieceParameters[pad]
  return <>
    <div className="os-synth-pages" role="group" aria-label="Drum controls">
      <button type="button" aria-pressed={main} onClick={()=>show(true)}>Kit</button>
      <button type="button" aria-pressed={!main} onClick={()=>show(false)}>Pieces</button>
    </div>
    <div className="os-kit-pads" role="group" aria-label="Preview drum pads">
      {slots.map((pitch,i)=>
        <button key={pitch} type="button" aria-pressed={i===pad} aria-label={'Preview '+pitchName(pitch,true)}
          onClick={()=>{ select(i); preview(pitch) }}>{pitchName(pitch,true)}</button>)}
    </div>
    <div className="os-synth-settings">
      {main ? (Object.keys(kitParameters) as (keyof typeof kitParameters)[]).map(id=>
        <Setting key={id} range={kitParameters[id]} value={kit[id]} change={v=>update({starter,kit:{...kit,[id]:v}})}/>) :
        (Object.keys(fields) as (keyof typeof fields)[]).map(id=>
          fields[id].choices?.length===1 ? null :
            <Setting key={id} range={fields[id]} value={piece[id]} change={v=>update({starter,kit:{...kit,
              pieces:kit.pieces.map((p,i)=>i===pad?{...p,[id]:v}:p)}})}/>)}
    </div>
    {!main && <>
      <label>Controller input · {pitchName(slots[pad],true)}
        <select aria-label="Drum MIDI trigger" className="ml-2 min-h-11 rounded bg-neutral-900 px-2"
          value={kit.triggers?.[pad]??slots[pad]} onChange={e=>update({starter,kit:assignTrigger(kit,pad,+e.target.value)})}>
          {Array.from({length:128},(_,n)=><option key={n} value={n}>{n} · {pitchName(n,false)}</option>)}
        </select>
      </label>
      <p>Tap a pad to preview it. Using an assigned input note swaps the two triggers. MIDI files keep the standard kit pitches.</p>
    </>}
  </>
}

function AcousticControls({patch:{starter,acoustic},update}:{patch:AcousticPatch;update(next:AcousticPatch):void}) {
  const [page,view]=useState('Voice')
  const guitar='stringDecay' in acoustic
  const settings:Record<string,Range>=guitar ? guitarFields : pianoFields
  const panels=guitar?['Voice','Strings','Chorus']:['Voice','Performance']
  const section=panels.includes(page)?page:'Voice'
  const group=(id:string)=>{
    if (id.startsWith('chorus')) return 'Chorus'
    if (['stringDecay','stringDamping','pickPosition','pickHardness','pickupPosition','palmMute'].includes(id)) return 'Strings'
    if (['velocityCurve','strikeColour'].includes(id)) return 'Performance'
    return 'Voice'
  }
  return <>
    <div role="group" aria-label="Tone controls" className="os-synth-pages">
      {panels.map(item=><button key={item} type="button" aria-pressed={section===item} onClick={()=>view(item)}>{item}</button>)}
    </div>
    <div className="os-synth-settings">
      {Object.entries(settings).filter(([id])=>group(id)===section).map(([id,range])=>
        <Setting key={id} range={range} value={(acoustic as Record<string,number>)[id]}
          change={v=>update({starter,acoustic:{...acoustic,[id]:v}})}/>)}
    </div>
    {section==='Voice' && <p>Select a model to change the tone. The factory menu above restores all preset settings.</p>}
    {section==='Performance' && <p>Velocity curve changes how key strength affects volume. Strike colour adjusts the attack and upper harmonics.</p>}
    {section==='Strings' && <p>Adjust pick and pickup positions along the string. Increased damping and palm mute shorten the ring.</p>}
    {section==='Chorus' && <p>Increase Chorus mix to hear rate and depth. Each note has its own mono delay.</p>}
  </>
}

function Audition({drums,kit,prior,pitch,play,stop}:{drums:boolean;kit?:Pattern['kit'];prior?:Pattern['kit'];pitch:number;stop():void;play(key:number,velocity:number,original:boolean):void}) {
  const [base,shift]=useState(Math.floor(pitch/12)*12)
  const [velocity,set]=useState(96)
  const [original,compare]=useState(false)
  return <div className="os-synth-audition" role="group" aria-label="Audition sound">
    <div className="os-entry">
      <button type="button" aria-label="Preview original sound" aria-pressed={original} onClick={()=>{stop();compare(!original)}}>
        {original?'A · Prior':'B · Draft'}
      </button>
      <label className="os-velocity">Vel
        <input aria-label="Audition velocity" type="range" min="1" max="127" step="1" value={velocity}
          onChange={e=>set(e.target.valueAsNumber)}/>
        <output>{velocity}</output>
      </label>
      {!drums && <select aria-label="Audition octave" value={base} onChange={e=>shift(+e.target.value)}>
        {[24,36,48,60,72,84].map(n=><option key={n} value={n}>{pitchName(n,false)}</option>)}
      </select>}
    </div>
    <Performance drums={drums} kit={original?prior:kit} base={base} active={[]} play={key=>play(key,velocity,original)}/>
  </div>
}

export function PatchEditor({pattern,pitch,player,apply,close,save}:{
  pattern:Pattern; pitch:number; player:Player; apply(pattern:Pattern):void; close():void
  save(blob:Blob,name:string):void|Promise<void>
}) {
  const dialog=useRef<HTMLDialogElement>(null)
  const file=useRef<HTMLInputElement>(null)
  const [patch,set]=useState<InstrumentPatch>(()=>{
    if (pattern.voice==='drums') {
      const starter=pattern.starter ?? 'Studio kit'
      return {starter,kit:pattern.kit ?? factoryKit(starter)}
    }
    if (pattern.starter && acousticPresets.includes(pattern.starter))
      return {starter:pattern.starter,acoustic:pattern.acoustic ?? factoryAcoustic(pattern.starter)}
    const starter=pattern.starter && synthPresets.includes(pattern.starter) ? pattern.starter :
      synthPresets.find(name=>starters[name].voice===pattern.voice) ?? 'Clear lead'
    return {starter,synth:pattern.synth ?? factorySynth(starter)}
  })
  const [playing,play]=useState<'current'|'draft'>()
  const [keyboard,toggle]=useState(false)
  const [error,warn]=useState('')
  const [busy,wait]=useState(false)
  const {starter}=patch
  const drums='kit' in patch
  const acoustic='acoustic' in patch
  const title=drums?'Drum kit':acoustic?starters[starter].family:'Basic Synth'
  const presets=drums?kitPresets:acoustic?acousticPresets:synthPresets
  const factory=(name:string)=>drums?{starter:name,kit:factoryKit(name)}:
    acoustic?{starter:name,acoustic:factoryAcoustic(name)}:{starter:name,synth:factorySynth(name)}
  const changed=JSON.stringify(patch)!==JSON.stringify(factory(starter))
  const alias=drums?articulation(pitch):undefined
  const independent=drums&&patch.kit.pieces.length===lanes.length
  const [chosen,select]=useState(drums?lanes.indexOf(independent?pitch:alias?.parent??pitch):0)
  const pad=!independent&&chosen>=pads.length?pads.indexOf(articulation(lanes[chosen])!.parent):chosen
  const key=drums?lanes[pad]:pitch
  const selected=starters[starter].voice
  function draft() { return validatePattern({...pattern,voice:selected,...patch}) }
  function stop() { player.stop(); play(undefined) }
  function update(patch:InstrumentPatch) {
    stop()
    warn('')
    set(patch)
  }
  function fail(reason:unknown) {
    if (reason instanceof DOMException && reason.name==='AbortError') return
    stop()
    warn(reason instanceof Error ? reason.message : 'Unable to use this preset.')
  }
  async function listen(which:'current'|'draft') {
    stop()
    if (playing===which) return
    warn('')
    try {
      const target=which==='current' ? pattern : draft()
      if (target.notes.length) {
        play(which)
        await player.loop(target,step=>{if(step<0) play(undefined)})
      } else await player.trySound(target,key,96)
    } catch (reason) { fail(reason) }
  }
  function preview(pitch:number,velocity=96,original=false) {
    if (playing) stop()
    warn('')
    try {
      const target=original?pattern:draft()
      void player.trySound(target,pitch,velocity).catch(fail)
    } catch (reason) { fail(reason) }
  }
  async function transfer(blob?:Blob) {
    stop()
    warn('')
    wait(true)
    try {
      if (blob) update(drums ? await loadKit(blob) : acoustic ? await loadAcoustic(blob) : await loadPreset(blob))
      else if ('acoustic' in patch) await save(acousticFile(patch),'OpenStudio-'+title+'-'+starter+'.json')
      else if ('kit' in patch) await save(kitFile(patch),'OpenStudio-Drums-'+starter+'.json')
      else await save(presetFile(patch),'OpenStudio-Basic-Synth-'+starter+'.json')
    } catch (reason) { fail(reason) }
    finally { wait(false) }
  }
  useEffect(()=>{
    const panel=dialog.current!
    panel.showModal()
    const hidden=()=>{ if (document.hidden) { player.stop(); play(undefined) } }
    document.addEventListener('visibilitychange',hidden)
    return ()=>{
      document.removeEventListener('visibilitychange',hidden)
      player.stop()
      panel.close()
    }
  },[player])
  return <dialog ref={dialog} aria-label={title} className="os-synth"
    onKeyDown={e=>e.stopPropagation()}
    onCancel={e=>{ e.preventDefault(); e.stopPropagation(); if (!busy) close() }}>
    <form onSubmit={e=>{
      e.preventDefault()
      try { apply(draft()) } catch (reason) { fail(reason) }
    }}>
      <fieldset disabled={busy}>
        <div className="os-title">
          <h2>{title}</h2>
          <button type="button" aria-label={drums?'Audition pads':'Audition keyboard'} aria-pressed={keyboard}
            title="Try this sound" onClick={()=>{stop();toggle(!keyboard)}}>{drums?<Drum size={17}/>:<Piano size={17}/>}</button>
          <button type="button" aria-label={drums?'Load kit preset':acoustic?'Load tone preset':'Load synth preset'} title="Load preset file" onClick={()=>file.current?.click()}><FolderOpen size={18}/></button>
          <input ref={file} type="file" hidden aria-label={drums?'Kit preset file':acoustic?'Tone preset file':'Synth preset file'} accept=".json,application/json"
            onChange={e=>{
              const source=e.target.files?.[0]
              e.target.value=''
              if (source) void transfer(source)
            }}/>
          <button type="button" aria-label={drums?'Save kit preset':acoustic?'Save tone preset':'Save synth preset'} title="Save preset file" onClick={()=>void transfer()}><Download size={18}/></button>
          <button type="button" aria-label={'Close '+title} onClick={close}><X size={18}/></button>
        </div>
        <div className="os-synth-body">
          <div className="os-synth-picker">
            <select aria-label={drums?'Kit factory preset':acoustic?'Tone factory preset':'Synth factory preset'} value={starter}
              onChange={e=>update(factory(e.target.value))}>
              {presets.map(name=><option key={name} value={name}>{name}{name===starter && changed?' · edited':''}</option>)}
            </select>
            <button type="button" disabled={!changed} onClick={()=>update(factory(starter))}><RotateCcw size={15}/>Reset</button>
          </div>
          <SoundLibrary key={title} patch={patch} family={starters[starter].family} update={update}/>
          {'synth' in patch ? <SynthControls patch={patch} update={update}/> :
            'acoustic' in patch ? <AcousticControls patch={patch} update={update}/> :
            <>{!independent && alias && <p>{alias.name} shares {pitchName(alias.parent,true)} level, tuning and decay. Its articulation is fixed.</p>}
              {!independent && <details>
                <summary className="min-h-11 cursor-pointer">Independent drum pieces</summary>
                <p>Give Stick, Pedal, High tom and Bell their own sound controls and MIDI triggers. Existing trigger assignments keep priority. Older builds need the eight-piece kit.</p>
                <button type="button" onClick={()=>{
                  update({...patch,kit:independentKit(patch.kit)})
                  if(alias)select(lanes.indexOf(pitch))
                }}>Enable 12 pieces</button>
              </details>}
              <KitControls patch={patch} update={update} preview={preview} pad={pad} select={select}/></>}
        </div>
        {keyboard && <Audition drums={drums} kit={drums?patch.kit:undefined} prior={pattern.kit} pitch={pitch} play={preview} stop={stop}/>}
        <div className="os-synth-footer">
          {error && <p role="alert">{error}</p>}
          <div>
            <button type="button" onClick={()=>void listen('current')} aria-pressed={playing==='current'}>
              {playing==='current' ? 'Stop' : 'Original'}
            </button>
            <button type="button" onClick={()=>void listen('draft')} aria-pressed={playing==='draft'}>
              {playing==='draft' ? <><Square size={13}/>Stop</> :
                <><Play size={14}/>{pattern.notes.length?'Loop':pitchName(key,drums)}</>}
            </button>
            <button className="primary">{drums?'Apply kit':acoustic?'Apply tone':'Apply synth'}</button>
          </div>
        </div>
      </fieldset>
    </form>
  </dialog>
}
