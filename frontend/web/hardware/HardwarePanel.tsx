import {MidiDiscoveryTimeout} from './webMidi'
import {receiverRanges} from './monoExpression'
import {usesMembers} from '../instruments/mpe'
import {useEffect,useLayoutEffect,useMemo,useRef,useState} from 'react'
import type {Session} from '../session'
import {describeRoute,draftIssue,routeIssue,type OutputDraft} from './routeDraft'
import {width,type Assignment,type Sync} from './score'
import {discover,midiAvailable,type Candidate,type Output} from './ports'
import {validPins,type Pins,bundle,inspect,pairLabel,routeLimit,routes,sink,type Hardware} from './routing'
import {ThruPanel,type ThruControl} from './ThruPanel'
import {FollowPanel} from './FollowPanel'
import {selectedOutput} from '../live/output'

const field='mt-1 w-full min-w-0 rounded border border-neutral-600 bg-neutral-950 px-2 text-sm min-h-11'
const buttons='action secondary min-h-11'
const sequence=(n:number)=>Array.from({length:n},(_,i)=>i)
type Props={seek?:(frame:number)=>void;thru:ThruControl;doc:Session;current?:Hardware;drafts?:readonly OutputDraft[];apply:(value?:Hardware,consumed?:OutputDraft)=>void;lost:(output:Output)=>void;panic:()=>void}
export function HardwarePanel(props:Props){
  const ports=routes(props.current)
  const [selected,pick]=useState(0)
  const index=Math.min(selected,ports.length,routeLimit-1)
  const current=props.current&&{...props.current,midi:ports[index],others:undefined}
  const [busy,lock]=useState(false)
  const siblings=ports.filter((_,i)=>i!==index)
  function apply(value?:Hardware,consumed?:OutputDraft){
    const next=ports.slice()
    if(value?.midi) next[index]=value.midi
    else next.splice(index,1)
    props.apply(bundle(value??{},next),consumed)
  }
  return <div className="hardware-panel">
    {ports.length>0&&<div className="mb-3 border-b border-neutral-700 pb-3">
      <label className="block text-sm">Output slot
        <select aria-label="Output slot" disabled={busy} className={field} value={index} onChange={e=>pick(+e.target.value)}>
          {ports.map((p,i)=><option value={i} key={i}>{i+1} · {p.port.name}</option>)}
          {ports.length<routeLimit&&<option value={ports.length}>+ Add MIDI output</option>}
        </select>
      </label>
      <p className="mt-1 text-xs text-zinc-400">Apply each output before switching. Audio pairs and Follow are shared.</p>
    </div>}
    {!!props.drafts?.length && current?.midi && <p className="mb-2 text-xs text-sky-300">{ports.length<routeLimit
      ?'Choose + Add MIDI output to review disconnected routes.':'Disconnect an output to review lost routes.'}</p>}
    <PortPanel key={props.doc.id+'-'+index+'-'+ports.length+'-'+(props.drafts?.length??0)} {...props} current={current} apply={apply} lock={lock}
      reset={()=>{props.thru.stop();props.apply()}} sending={siblings.some(p=>p.clock!=='off')}/>
  </div>
}

function PortPanel({doc,drafts=[],seek,thru,current,apply,lost,panic,reset,sending,lock}:Props&{reset():void;sending:boolean;lock(b:boolean):void}){
  const [tab,page]=useState<'MIDI'|'Audio'|'Follow'|'Thru'>('MIDI')
  const [follow,source]=useState(current?.follow)
  const [ports,list]=useState<Candidate[]>([])
  const [port,pick]=useState(-1)
  const [restoring,restore]=useState<OutputDraft>()
  const [confirmed,approve]=useState(false)
  const [busy,wait]=useState('')
  useEffect(()=>{lock(!!busy);return ()=>lock(false)},[busy,lock])
  const [message,report]=useState('')
  const [clock,sync]=useState<Sync>(current?.midi?.clock??'off')
  const [offset,shift]=useState(current?.midi?.offset??0)
  const candidates=doc.tracks.filter(t=>t.clips.some(c=>c.pattern))
  const [assignments,set]=useState(()=>new Map(Array.from(current?.midi?.tracks??[]).filter(([key])=>candidates.some(t=>t.id===key))))
  const [id,select]=useState(candidates[0]?.id??'')
  const track=candidates.find(t=>t.id===id)
  const a=assignments.get(id)
  const audio=current?.audio?.sink===sink()?current.audio:undefined
  const [tracks,patch]=useState(()=>new Map(Array.from(audio?.tracks??[]).filter(([key])=>doc.tracks.some(t=>t.id===key))))
  const [groups,bus]=useState([...(audio?.groups??[0,0,0,0])])
  const [click,metronome]=useState(audio?.click??0)
  const [pins,setPins]=useState(()=>new Map([...audio?.pins??[]].filter(([key])=>
    doc.tracks.some(t=>key==='track:'+t.id)||doc.buses?.some((_,i)=>key==='group:'+i))))
  const [pairs,found]=useState(()=>audio?Math.max(...[click,...groups,...tracks.values()].map(n=>Math.abs(n)+1),
    ...[...pins.values()].map(p=>Math.ceil(Math.max(p.left,p.right)/2))):0)
  const owner=useRef<AbortController|undefined>(undefined)
  const probe=useRef<AbortController|undefined>(undefined)
  useLayoutEffect(()=>{
    list([]);pick(-1);approve(false);wait('')
    const cancel=()=>{owner.current?.abort();probe.current?.abort()}
    function leave(){
      cancel()
      list([]);pick(-1);approve(false);wait('')
      patch(new Map());bus([0,0,0,0]);metronome(0);setPins(new Map());found(0)
    }
    function changed(){
      // The parent retires active audio routes. Also retire this sheet's
      // uncommitted pins and pending connections before a stale Apply.
      leave()
      report('Devices changed. Check audio outputs and find any replacement MIDI output again.')
    }
    function hidden(){if(document.hidden)leave()}
    navigator.mediaDevices?.addEventListener('devicechange',changed)
    document.addEventListener('visibilitychange',hidden)
    window.addEventListener('pagehide',leave)
    return ()=>{
      cancel()
      navigator.mediaDevices?.removeEventListener('devicechange',changed)
      document.removeEventListener('visibilitychange',hidden)
      window.removeEventListener('pagehide',leave)
    }
  },[doc])
  const settings={tracks:assignments,offset,clock}
  const useMidi=assignments.size>0 || clock!=='off'
  let error=useMemo(()=>routeIssue(doc,{tracks:assignments,clock,offset}),[doc,assignments,clock,offset])
  if(restoring && !drafts.includes(restoring))error='This output draft expired. Reopen Hardware routing.'
  const useAudio=pins.size>0||!!click||groups.some(Boolean)||Array.from(tracks.values()).some(Boolean)
  if(useAudio && [click,...groups,...tracks.values()].some(p=>Math.abs(p)>=pairs)) error='An output pair is missing. Reset the audio routes.'
  if([...pins.values()].some(p=>!validPins(p,pairs))) error='Choose at least one available interface channel for each custom output.'
  if(follow && (clock!=='off'||sending)) error='Turn Send sync off before following a clock.'
  if(follow && thru.description) error='Stop MIDI thru before applying Follow.'
  const ready=!useMidi || !!current?.midi || (port>=0 && (!restoring||confirmed))

  function load(draft:OutputDraft) {
    if(useMidi||current?.midi||!drafts.includes(draft)||draftIssue(doc,draft))return
    owner.current?.abort()
    list([]);pick(-1);approve(false);restore(draft)
    sync(draft.clock);shift(draft.offset)
    set(new Map(draft.tracks))
    select(draft.tracks.keys().next().value??candidates[0]?.id??'')
    report('')
  }

  function change(fields:Partial<Assignment>){
    if(!track) return
    const next=new Map(assignments)
    if(fields.channel===0) next.delete(id)
    else next.set(id,{channel:1,program:0,transpose:0,externalOnly:false,...a,...fields})
    approve(false);set(next)
  }
  async function find(audio:boolean){
    const token=new AbortController()
    report('')
    wait(audio?'Checking audio outputs…':'Finding MIDI outputs…')
    try{
      if(audio){
        probe.current?.abort()
        probe.current=token
        const count=await inspect(token.signal)
        if(!token.signal.aborted)found(count)
      }else{
        owner.current?.abort()
        owner.current=token
        list([])
        pick(-1);approve(false)
        const results=await discover(token.signal)
        if(token.signal.aborted) return
        list(results)
        if(!results.length) report('No MIDI outputs found. Connect an unused device and retry.')
      }
    }catch(e){if(!token.signal.aborted) report(e instanceof MidiDiscoveryTimeout || (e instanceof Error && e.message==='Disconnect the current MIDI output first.')
      ?e.message:'Output unavailable. Check permissions and retry.')}
    finally{if(!token.signal.aborted) wait('')}
  }
  async function save(){
    if(busy||error||!ready||document.hidden) return
    const value:Hardware={follow}
    if(useAudio) value.audio={sink:sink(),tracks,groups,click,pins}
    if(useMidi){
      let output=current?.midi?.port
      if(!output){
        const token=owner.current
        if(!token || !ports[port]) return
        wait('Opening MIDI output…')
        try{
          const raw=await ports[port].connect(token.signal,()=>{if(output)lost(output)})
          if(token.signal.aborted){raw.close();return}
          // Transfer ownership out of the sheet. Only the transport uses
          // this port until disconnect, navigation or a project boundary.
          output={...raw,close:()=>{raw.close();token.abort()}}
          owner.current=undefined
        }catch{
          if(!token.signal.aborted){
            wait('');report('Could not open the output. Find MIDI outputs again.')
            token.abort()
            list([]);pick(-1)
          }
          return
        }
      }
      value.midi={...settings,port:output}
    }
    try{apply(useAudio||useMidi||follow?value:undefined,useMidi?restoring:undefined)}
    catch(e){
      if(!current?.midi && value.midi){value.midi.port.close();list([]);pick(-1);approve(false)}
      wait('');report(e instanceof Error?e.message:'Check Hardware routing.')
    }
  }
  function destination(label:string,value:number,assign:(n:number)=>void,base:string,key?:string){
    const row=key?pins.get(key):undefined
    function setRow(next?:Pins) {
      if(!key) return
      const copy=new Map(pins)
      if(next) copy.set(key,next)
      else copy.delete(key)
      setPins(copy)
    }
    return <>
      <label className="block min-w-0 break-words">{label}
      <select className={field} value={row?'custom':value} onChange={e=>{
        const custom=e.target.value==='custom'
        assign(custom?0:+e.target.value)
        setRow(custom?{left:3,right:4,db:-12,main:false}:undefined)
      }}>
        <option value={0}>{base}</option>
        {sequence(Math.max(0,pairs-1)).flatMap(i=>[
          <option key={i+1} value={i+1}>Only {pairLabel(i+1)}</option>,
          <option key={-i-1} value={-i-1}>Main + {pairLabel(i+1)}</option>,
        ])}
        {key&&<option value="custom">Individual outputs…</option>}
      </select>
      </label>
      {row&&<div className="mt-2 rounded border border-neutral-700 p-2">
        <div className="grid grid-cols-2 gap-2">
          {(['left','right'] as const).map(side=><label key={side}>{side==='left'?'Left':'Right'} to
            <select className={field} aria-label={label+' '+side+' output'} value={row[side]}
              onChange={e=>setRow({...row,[side]:+e.target.value})}>
              <option value={0}>Off</option>
              {sequence(2*pairs-2).map(i=><option key={i} value={i+3}>Out {i+3}</option>)}
            </select>
          </label>)}
        </div>
        {row.left!==0 && row.left===row.right && <p>Mono sum · half level per side</p>}
        <label className="mt-1 block">Interface trim · {row.db} dB
          <input aria-label={label+' interface trim'} className="block min-h-10 w-full" type="range" min={-60} max={0}
            value={row.db} onChange={e=>setRow({...row,db:+e.target.value})}/>
        </label>
        <label className="flex min-h-11 items-center gap-2">
          <input type="checkbox" checked={row.main} onChange={e=>setRow({...row,main:e.target.checked})}/>Also send to Main 1–2
        </label>
      </div>}
    </>
  }
  return <div className="space-y-3 text-sm">
    <div className="flex flex-wrap gap-2">{(['MIDI','Audio','Follow','Thru'] as const).map(name=>
      <button className={buttons+' flex-1 aria-pressed:text-sky-300'} key={name} aria-pressed={tab===name}
        disabled={!!busy} onClick={()=>{if(tab!==name) report('');page(name)}}>{name==='MIDI'?'MIDI & sync':name==='Audio'?'Audio pairs':name}</button>)}</div>
    {tab==='Thru'?<ThruPanel control={thru} follow={!!current?.follow||!!follow}/>:<>
    <fieldset disabled={!!busy} className="min-w-0 space-y-3">
      {tab==='Follow'?<FollowPanel doc={doc} seek={seek} value={follow} change={source}/>:tab==='MIDI'?<>
        {current?.midi?<div className="flex flex-wrap items-center justify-between gap-2">
          <strong className="break-all text-sky-300">{current.midi.port.name}</strong>
          <button className={buttons} onClick={()=>apply(current.audio||current.follow?{audio:current.audio,follow:current.follow}:undefined)}>Disconnect MIDI</button>
        </div>:midiAvailable()?<>
          {drafts.length>0 && !restoring && !useMidi && <div className="space-y-2 rounded border border-neutral-600 p-2">
            <strong>Disconnected outputs</strong>
            <p>Load a route, then find and choose the replacement. No automatic reconnect.</p>
            {drafts.map((d,i)=>{
              const issue=draftIssue(doc,d)
              return <details key={i} className="break-all">
                <summary className="min-h-11 cursor-pointer py-2">{i+1} · {d.name}</summary>
                {describeRoute(doc,d).map((line,index)=><p key={index}>{line}</p>)}
                {issue?<p className="text-amber-300">{issue}</p>:<button className={buttons+' mt-2 w-full'}
                  onClick={()=>load(d)}>Load route {i+1}</button>}
              </details>
            })}
          </div>}
          {restoring && <p className="break-all text-sky-300">Loaded from {restoring.name}. Choose an unused replacement below.</p>}
          <button className={buttons+' w-full'} onClick={()=>void find(false)}>Find MIDI outputs</button>
          {!!ports.length&&<label className="block">MIDI output
            <select className={field} value={port} onChange={e=>{approve(false);pick(+e.target.value)}}>
              <option value={-1}>Choose a device</option>
              {ports.map((p,i)=><option key={i} value={i}>{p.name}</option>)}
            </select>
          </label>}
        </>:<p>This device has no MIDI output API. Use Session notes · MIDI in Export to transfer notes.</p>}
        <label className="block">Send sync
          <select className={field} value={clock} onChange={e=>{approve(false);sync(e.target.value as Sync)}}>
            <option value="off">Off</option><option value="clock">Clock only</option>
            <option value="transport">Clock, position &amp; transport</option>
          </select>
        </label>
        {clock!=='off'&&<p className="text-xs leading-5 text-zinc-400">Studio leads at 24 pulses per quarter. Set the instrument to external clock. {clock==='transport'&&'Play and loop jumps can start the device. Position uses sixteenth notes.'}</p>}
        <label className="block">MIDI timing · {offset} ms
          <input type="range" aria-label="MIDI timing in milliseconds" className="block min-h-9 w-full" min={-40} max={40} value={offset}
            onChange={e=>{approve(false);shift(+e.target.value)}}/>
          <span className="flex justify-between text-xs text-zinc-400"><span>Earlier</span><span>Later</span></span>
        </label>
        {!track?<p>Add an instrument pattern to send notes. Clock can follow an audio project.</p>:<>
          <label className="block">Instrument track
            <select className={field} value={id} onChange={e=>select(e.target.value)}>
              {candidates.map(t=>{
                const route=assignments.get(t.id)
                const label=route?.zone?' · MPE '+route.zone:route?' · Ch '+route.channel:''
                return <option key={t.id} value={t.id}>{t.name}{label}</option>
              })}
            </select>
          </label>
          <label className="block">Voice mode
            <select aria-label="Voice mode" className={field} value={a?.zone??(a?.monoRange?'mono':'standard')}
              onChange={e=>{
                const mode=e.target.value
                if(mode==='standard'||mode==='mono')change({zone:undefined,members:undefined,monoRange:mode==='mono'?2:undefined})
                else if(mode==='lower'||mode==='upper')change({zone:mode,monoRange:undefined})
              }}>
              <option value="standard">Standard MIDI</option>
              <option value="mono">Single voice · Expression</option>
              <option value="lower">MPE · Lower zone</option>
              <option value="upper">MPE · Upper zone</option>
            </select>
          </label>
          {a?.zone?<div>
            <label className="block">MPE member channels
              <select className={field} aria-label="MPE member channels" value={a.members??15}
                onChange={e=>change({members:+e.target.value})}>
                {sequence(15).map(i=><option key={i} value={i+1}>{i+1} · Ch {a.zone==='lower'?2:15-i}–{a.zone==='lower'?i+2:15}</option>)}
              </select>
            </label>
            <p>Set the same member count on your receiver with ±48 st bend. Manager channel {a.zone==='lower'?1:16} uses ±2 st. Two pitched tracks can share this output in separate lower and upper zones with up to 14 members combined.</p>
            <button className={buttons} onClick={()=>change({channel:0})}>Remove MPE route</button>
          </div>:<label className="block">First MIDI channel
            <select className={field} value={a?.channel??0} onChange={e=>change({channel:+e.target.value})}>
              <option value={0}>Off</option>
              {sequence(16).map(i=><option key={i} value={i+1}>{i+1}{i===9?' · GM drums':''}</option>)}
            </select>
          </label>}
          {a?.monoRange?<div className="min-w-0">
            <label className="block">Receiver bend range
              <select aria-label="Receiver bend range" className={field} value={a.monoRange} onChange={e=>change({monoRange:+e.target.value})}>
                {receiverRanges.map(st=><option key={st} value={st}>±{st} semitones</option>)}
              </select>
            </label>
            <p className="mt-2 text-xs leading-5 text-sky-200">One note at a time per channel. Set the receiver to ±{a.monoRange} st manually. Studio combines clip and note bends, pressure and colour (CC74). Use MPE for chords.</p>
          </div>:!a?.zone&&track.clips.some(c=>c.pattern?.notes.some(usesMembers))&&<p>Standard output keeps key pressure. For individual bends and colour choose Single voice for a melody or MPE for chords.</p>}
          {a&&<>
            {!a.zone&&width(track)>1&&<p>Layers use channels {a.channel}–{a.channel+width(track)-1}.</p>}
            <div className="grid grid-cols-2 gap-2">
              <label>Transpose
                <select className={field} value={a.transpose} onChange={e=>change({transpose:+e.target.value})}>
                  {sequence(49).map(i=><option key={i} value={i-24}>{i-24} st</option>)}
                </select>
              </label>
              <label>Program
                <select className={field} value={a.program} onChange={e=>change({program:+e.target.value})}>
                  <option value={0}>Keep</option>
                  {sequence(128).map(i=><option key={i} value={i+1}>{i+1}</option>)}
                </select>
              </label>
            </div>
            <label className="flex min-h-11 items-center gap-2"><input type="checkbox" checked={a.externalOnly}
              onChange={e=>change({externalOnly:e.target.checked})}/>MIDI only · silence local track</label>
          </>}
        </>}
        <p className="text-xs leading-5 text-zinc-400">Use dedicated channels. Notes and controller lanes follow the transport. Stop resets active modulation, pressure, colour and pedals. Record the external sound on a return to include it in exports.</p>
      </>:<>
        <p className="break-words">{selectedOutput()?.label??'System default'} · Main 1–2</p>
        <button className={buttons+' w-full'} onClick={()=>void find(true)}>Check audio outputs</button>
        {pairs===1?<p>Only stereo is available. Choose a multichannel interface in Input monitoring &amp; latency or system settings.</p>:pairs>1&&<>
          {destination('Metronome output',click,metronome,'Main 1–2')}
          {doc.buses?.map((b,i)=><div key={i}>{destination('Group · '+b.name,groups[i],v=>bus(groups.map((old,j)=>i===j?v:old)),'Follow group output','group:'+i)}</div>)}
          {doc.tracks.map((t,i)=><div key={t.id}>{destination((i+1)+' · '+t.name,tracks.get(t.id)??0,
            v=>patch(new Map(tracks).set(t.id,v)),'Follow mixer','track:'+t.id)}</div>)}
        </>}
        <p className="text-xs leading-5 text-zinc-400">Track choices include sends and override groups. Extra pairs follow mixer gains. Keep interface levels low while checking outputs. The recording monitor stays on 1–2.</p>
        {useAudio&&<button className={buttons} onClick={()=>{bus([0,0,0,0]);patch(new Map());setPins(new Map());metronome(0)}}>Reset audio routes</button>}
      </>}
    </fieldset>
    {restoring && useMidi && ports[port] && <div className="break-words rounded border border-amber-700 p-2">
      <strong>Review · {ports[port].name}</strong>
      {describeRoute(doc,settings).map((line,i)=><p key={i}>{line}</p>)}
      <p>Playback can change programs, start the device or silence local tracks. Check timing and levels.</p>
      <label className="flex min-h-11 items-center gap-2"><input type="checkbox" checked={confirmed}
        disabled={!!busy} onChange={e=>approve(e.target.checked)}/>Use this replacement</label>
    </div>}
    {(error||message||busy)&&<p role="alert" className="text-amber-300">{busy||error||message}</p>}
    <p className="text-xs text-zinc-400">This session only. Routes clear when you switch projects or leave Studio.</p>
    <div className="flex flex-wrap gap-2">
      {current?.midi&&<button className={buttons} onClick={panic}>Panic</button>}
      {(current||drafts.length>0)&&<button className={buttons} disabled={!!busy} onClick={reset}>Reset all</button>}
      <button className="action primary ml-auto" disabled={!!busy||!!error||!ready} onClick={()=>void save()}>Apply routing</button>
    </div>
    </>}
  </div>
}
