import { useEffect, useRef, useState } from 'react'
import { tempoRange, tempoHelp, validTempo } from './metronome/tempo'
import { Sidechain } from './SidechainPanel'
import { clipLanes } from './clipLanes'
import { setLayers } from './layers'
import { Layers3, Timer, Settings, X } from 'lucide-react'
import { MidiLearn, type LearnTransport } from './midiLearn/MidiLearn'
import { ChannelTools, MasterAnalysis, GroupRouting } from './ChannelTools'
import { TouchAutomation } from './TouchAutomation'
import { AutomationLane } from './AutomationLane'
import { MixControls } from './MixControls'
import { type LiveStrips, MixerStrips, Fader, editChannel, editGroup } from './MixerStrips'
import { groups, routeTrack } from './groups'
import { end, type Session, type Media, type Bus, type Track } from './session'
import type { Span } from './stream/range'

export function Inspector({ activeChannel, selectTrack, openFX,requestFX,mastering, balance, transport, blocked, doc, media, live, frame, selected, range, busy, close, update, seek, monitor, metronome, offset, setOffset, measuredSamples, following }: {
  activeChannel?:string; selectTrack(id:string):void; openFX?:string; requestFX(value:string|undefined):void
  mastering():void; balance():void
  transport: LearnTransport; blocked:boolean
  live?:LiveStrips; range?: Span
  offset: number; setOffset(ms: number): void; measuredSamples?: number; following?: boolean
  doc: Session; media: Media; frame: number; selected: string; busy: boolean; close(): void; monitor(): void; metronome(): void
  update(next: Session, reason: string): void; seek(n: number): void
}) {
  const selectedTrack = activeChannel??doc.tracks.find(t => t.clips.some(c => c.id === selected))?.id
  const [trackId, choose] = useState(selectedTrack)
  function chooseChannel(id:string){
    choose(id)
    selectTrack(id)
  }
  useEffect(() => { if (selectedTrack) choose(selectedTrack) }, [selectedTrack, selected])
  const track = doc.tracks.find(t => t.id === trackId) ?? doc.tracks[0]
  const channel = useRef<HTMLHeadingElement>(null)
  const recording = useRef<HTMLHeadingElement>(null)
  function goToSection(heading:HTMLHeadingElement|null) {
    heading?.focus({preventScroll:true})
    heading?.scrollIntoView({block:'start'})
  }
  const panel = useRef<HTMLElement>(null)
  const effects = useRef<HTMLDetailsElement>(null)
  useEffect(() => {
    if (!openFX) return
    if (openFX!==track?.id && doc.tracks.some(t=>t.id===openFX)) {
      choose(openFX)
      return
    }
    const el=effects.current
    if (el && openFX===track?.id) {
      el.open=true
      el.querySelector('summary')?.focus({preventScroll:true})
      el.scrollIntoView({block:'center'})
    }
    requestFX(undefined)
  },[doc.tracks,track?.id,openFX,requestFX])
  const buses = groups(doc)
  const layered=track?.layers && clipLanes(track.clips).count>1
  const group = track?.bus === undefined ? undefined : buses[track.bus]
  const editBus = (patch: Partial<Bus>) => {
    if (track?.bus !== undefined) update(editGroup(doc, track.bus, patch), 'mixer group')
  }
  const patch = (change: Partial<Track>, reason: string) => update(editChannel(doc, track, change), reason)
  return <aside ref={panel} aria-label="Mixer and recording" className="inspector">
    <div className="inspector-head flex items-center justify-between">
      <button className="text-choice" onClick={() => panel.current?.scrollTo(0, 0)}>Mixer</button>
      {track && <button className="text-choice"
        onClick={() => goToSection(channel.current)}>Channel</button>}
      <button className="text-choice"
        onClick={() => goToSection(recording.current)}>Recording</button>
      <button className="tool" aria-label="Close mixer settings" onClick={close}><X size={17}/></button>
    </div>
    <fieldset disabled={live?live.saving:busy}>
      <MixerStrips doc={doc} channel={track?.id} choose={chooseChannel} effects={requestFX} update={update} live={live}/>
    </fieldset>
    {live && track && <TouchAutomation key={track.id} {...{doc,track,frame,live}}/>}
    <MidiLearn {...{doc,live,update,transport,blocked}}/>
    <fieldset disabled={live?live.saving:busy}>
      <div className="mb-2 flex flex-wrap gap-1">
        <button className="action secondary grow" disabled={busy||!end(doc)} onClick={balance}>Balance tracks</button>
        <button className="action secondary grow" disabled={busy||!end(doc)} onClick={mastering}>Mastering{doc.tone?' · '+(doc.tone.finish?.style??doc.tone.style):''}</button>
        {doc.tone && <button className="action secondary grow aria-pressed:bg-sky-800" aria-label="Mastering enabled" aria-pressed={!doc.tone.bypass}
          onClick={()=>(live?.commit??update)({...doc,tone:{...doc.tone!,bypass:!doc.tone!.bypass}},'toggle mastering')}>
          {doc.tone.bypass?'Bypassed':'On'}</button>}
      </div>
      {track && <ChannelTools panel={effects} key={track.id} {...{doc,track,update,live}}/>}
      {track && <GroupRouting {...{doc,update,live,frame}}/>}
      <MasterAnalysis peaks={live?.peaks}/>
    </fieldset>
    <fieldset disabled={busy}>
      <MixControls doc={doc} update={update}/>
      {track && <>
        <h3 ref={channel} tabIndex={-1}>Channel</h3>
        <select aria-label="Mixer channel" value={track.id} onChange={e => chooseChannel(e.target.value)}>
          {doc.tracks.map((t,i) => <option key={t.id} value={t.id}>{i+1} · {t.name}</option>)}
        </select>
        {track.id!==doc.desktop?.trackId && <div>
          <label>
            <input type="checkbox" checked={!!track.soloSafe}
              onChange={e=>patch({soloSafe:e.target.checked?true:undefined},'toggle solo safe')}/>
            Solo Safe · keep this track audible when soloing others
          </label>
          <button className="action secondary w-full" aria-pressed={!!track.layers} disabled={!!layered}
            onClick={()=>update(setLayers(doc,track,!track.layers),track.layers?'disable layers':'enable layers')}>
            <Layers3 size={15} aria-hidden/>Allow clip overlaps
          </button>
          {layered && <p>Separate or trim this channel’s layers to disable overlaps.</p>}
        </div>}
        <label className="group-destination">Output
          <select aria-label="Channel output" value={track.bus ?? 'master'} onChange={e =>
            update(routeTrack(doc, track, e.target.value === 'master' ? undefined : Number(e.target.value)), 'route track')}>
            <option value="master">Master</option>
            {buses.map((b,i) => <option key={i} value={i} disabled={track.sends?.some(s=>s.bus===i)}>{i+1} · {b.name}</option>)}
          </select>
        </label>
        {group && <div className="group-strip" key={track.bus}>
          <div className="flex items-center gap-2">
            <input className="h-11 min-w-0 flex-1 rounded bg-zinc-900 px-2 text-sm" key={group.name} defaultValue={group.name}
              aria-label="Group name" maxLength={80} onKeyDown={e => { if (e.key === 'Enter') e.currentTarget.blur() }}
              onBlur={e => {
                const name = e.target.value.trim()
                if (name && name !== group.name) editBus({name})
                else e.target.value = group.name
              }}/>
            <button className="action secondary" aria-label="Mute group" aria-pressed={group.muted}
              onClick={() => editBus({ muted:!group.muted })}>Mute</button>
          </div>
          <Fader name="Group level" value={group.gain} commit={gain => editBus({gain})}/>
          <Fader name="Group balance" min={-100} value={group.pan} commit={pan => editBus({pan})}/>
          <p>{doc.tracks.filter(t=>t.bus === track.bus).length} direct · output to {group.output===undefined?'Master':buses[group.output].name}</p>
        </div>}
        <Fader key={track.id} name="Balance" min={-100} value={track.pan ?? 0}
          commit={pan => patch({ pan }, 'channel balance')}/>
        <div className="flex flex-wrap gap-2">
          <button className="action secondary flex-1" aria-pressed={!!track.phase}
            onClick={() => patch({ phase: !track.phase }, 'invert polarity')}>Invert polarity</button>
          <button className="action secondary flex-1" aria-pressed={!!track.bypassAutomation}
            onClick={() => patch({ bypassAutomation: !track.bypassAutomation }, 'bypass automation')}>Bypass automation</button>
        </div>
        {(doc.tracks.length>1||track.duck) && track.id!==doc.desktop?.trackId && <Sidechain key={track.id}
          {...{doc,media,track,range,patch}} busy={busy||blocked}/>}
        <AutomationLane key={'lane-' + track.id} track={track} frame={frame} duration={end(doc)}
          range={range} patch={patch} seek={seek}/>
      </>}
      <h3 ref={recording} tabIndex={-1}>Recording</h3>
      <div className="flex items-center justify-between gap-2">
        <button className="action secondary" aria-pressed={!!doc.click} onClick={() => update({ ...doc, click: !doc.click }, 'click')}>
          <Timer size={16}/> Click {doc.click ? 'on' : 'off'}
        </button>
        <label><input type="number" aria-label="Metronome BPM" {...tempoRange} style={{width:90}} title={tempoHelp} inputMode="decimal" key={doc.tempo ?? 120} defaultValue={doc.tempo ?? 120} onInput={e=>{e.currentTarget.dataset.edited='yes'}}
          onKeyDown={e => { if (e.key === 'Enter') e.currentTarget.blur() }}
          onBlur={e => {
            const n = e.target.valueAsNumber
            if (!validTempo(n)) e.target.value = String(doc.tempo ?? 120)
            else if (e.target.dataset.edited || n !== (doc.tempo ?? 120)) update({ ...doc, tempo: n,tempoIntent:'manual' }, 'tempo')
            delete e.target.dataset.edited
          }}/> BPM</label>
      </div>
      <button className="action secondary w-full" onClick={metronome}>
        <Settings size={16}/> Metronome settings · {doc.metronome?.numerator ?? 4}/{doc.metronome?.denominator ?? 4}
      </button>
      <p>Existing clips keep their own timing.</p>
      <button className="action secondary w-full" onClick={monitor}>Input monitoring & latency</button>
      {measuredSamples!==undefined?<p>Measured delay · {measuredSamples} samples at 48 kHz. Use Input monitoring & latency to replace this measurement.</p>:
      <label>{following?'MIDI clock cursor alignment':'Shift new takes earlier'}
        <input type="number" aria-label="Recording compensation" min="0" max="500" key={offset} defaultValue={offset}
          onKeyDown={e => { if (e.key === 'Enter') e.currentTarget.blur() }}
          onBlur={e => {
            const n = e.target.valueAsNumber
            if (!Number.isInteger(n) || n < 0 || n > 500) { e.target.value = String(offset); return }
            if (offset !== n) setOffset(n)
          }}/> ms</label>}
      {following&&<p>MIDI clock uses this delay for cursor alignment. The recorded clip keeps its position.</p>}
      <p>Recheck after changing headphones. Manual shifts reset with the route. Measured shifts follow explicitly selected devices until reconnect or reload.</p>
    </fieldset>
  </aside>
}
