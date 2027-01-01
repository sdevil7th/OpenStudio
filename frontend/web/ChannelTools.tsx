import { useMemo, useState, type Ref } from 'react'
import { GroupBatchPanel } from './GroupBatchPanel'
import { Trash2 } from 'lucide-react'
import { clean, feeds, type Inserts, type Send } from './channels'
import { traceRoute } from './routeTrace'
import { routeBatch } from './groupBatch'
import { audibleTrack, groupPath, groups, routeGroup } from './groups'
import { Fader, editGroup, editChannel, type LiveStrips } from './MixerStrips'
import type { Bus, Session, Track } from './session'
import { extraReadings } from './stream/masterMeter'

function db(gain:number) {
  return gain>0 ? (20*Math.log10(gain)).toFixed(1) : '−∞'
}
export function MasterAnalysis({peaks}:{peaks?:Float32Array}) {
  const read=(slot:number)=>peaks?.[peaks.length-extraReadings+slot]??0
  const over=read(6)
  return <details className="mt-2 rounded border border-neutral-700 px-2">
    <summary className="cursor-pointer py-3 font-medium">
      Master analysis <span className={over?'text-red-300':'text-neutral-400'}>{peaks?'· '+db(read(5))+' dBFS':''}</span>
    </summary>
    <table className="w-full text-right font-mono text-xs" aria-label="Master signal">
      <thead><tr><th className="text-left">dBFS</th><th>Left</th><th>Right</th></tr></thead>
      <tbody>{['Peak','RMS'].map((row,i)=><tr key={row}>
        <th className="py-1 text-left font-normal">{row}</th>
        <td>{db(read(2*i))}</td><td>{db(read(2*i+1))}</td>
      </tr>)}</tbody>
    </table>
    <div className="mt-2 flex justify-between">Stereo correlation
      <span className="font-mono">{read(2)>1e-6 && read(3)>1e-6 ? read(4).toFixed(2) : '—'}</span>
    </div>
    <div className={'flex justify-between '+(over?'text-red-300':'')}>Frames over 0 dBFS
      <span className="font-mono">{over}</span>
    </div>
    <p>Play to measure the mix before output clipping. RMS and correlation cover up to 300 ms. Peak hold and the over count reset on each pass.</p>
  </details>
}

export function ChannelTools({doc,track,update,live,panel}:{
  panel?:Ref<HTMLDetailsElement>
  doc:Session;track:Track;update(next:Session,reason:string):void;live?:LiveStrips
}) {
  const sends=track.sends??[], buses=groups(doc)
  const fx=track.inserts??clean
  const save=live?.commit??update
  const insert=(change:Partial<Inserts>)=>editChannel(doc,track,{inserts:{...fx,...change}})
  const sendBank=(items:Send[])=>editChannel({...doc,buses},track,{sends:items.length?items:undefined})
  return <details ref={panel} className="my-2 rounded border border-neutral-700 px-2">
    <summary className="cursor-pointer py-3 font-medium">
      Channel FX & sends · {track.name}
    </summary>
    <div className="flex items-center gap-2">
      <button className="action secondary flex-1" aria-pressed={fx.bypass}
        onClick={()=>save(insert({bypass:!fx.bypass}),'bypass channel FX')}>Bypass FX</button>
      <button className="text-choice" disabled={!track.inserts}
        onClick={()=>save(editChannel(doc,track,{inserts:undefined}),'reset channel FX')}>Reset FX</button>
    </div>
    {(['width','drive','mix'] as const).map(key=>
      <Fader key={key} name={{width:'Stereo width',drive:'Saturation',mix:'FX mix'}[key]} max={key==='width'?200:100}
        percentOnly value={fx[key]} listen={live && (v=>live.preview(insert({[key]:v})))}
        commit={v=>save(insert({[key]:v}),'adjust channel '+key)}/>)}
    <p>Width at 0% folds to mono. At 100% the stereo image stays unchanged. Saturation follows width. FX mix blends with the original channel.</p>
    <label className="border-t border-neutral-700">
      <input type="checkbox" checked={!track.mainOff}
        onChange={()=>save(editChannel(doc,track,{mainOff:!track.mainOff}),'toggle main output')}/>
      Main output · {track.bus===undefined?'Master':buses[track.bus].name}
    </label>
    {track.mainOff && <p>{sends.length?'Only sends feed the mix.':'No output. Turn on Main output or add a send.'}</p>}
    <div>
      <select aria-label="Add group send" value="" disabled={!!live || buses.every((_,i)=>feeds(track,i))}
        onChange={e=>{
          if(!e.currentTarget.value) return
          const bus=Number(e.currentTarget.value)
          if(!feeds(track,bus)) save(sendBank([...sends,{bus,pre:false,gain:.25,muted:false}]),'add send')
        }}>
        <option value="">Add group send…</option>
        {buses.map((b,i)=>!feeds(track,i) && <option key={i} value={i}>{i+1} · {b.name}</option>)}
      </select>
    </div>
    {sends.map(send=><SendItem key={send.bus} {...{doc,track,send,live,update}}/>)}
    <p>Pre-FX sends the clips before effects and ducking. Pre-fader includes effects. Both skip the channel fader, balance and automation. All taps follow mute and solo. Watch the master level when mixing parallel paths. Stop to change routing.</p>
  </details>
}

interface RoutingProps {
  doc:Session
  update(next:Session,reason:string):void
  live?:LiveStrips
}

function SendItem({track,send,receive,matrix,doc,live,update}:RoutingProps & {track:Track;send:Send;receive?:number;matrix?:boolean}) {
  const {bus,muted,pre,gain,pan,phase}=send
  const destination=groups(doc)[bus]
  const title=matrix?'Matrix send':receive===undefined?'Send '+(bus+1):'Receive '+(receive+1)
  const save=live?.commit??update
  const edit=(change?:Partial<Send>)=>{
    const sends=track.sends!.flatMap(s=>s!==send?[s]:change?[{...s,...change}]:[])
    return editChannel(doc,track,{sends:sends.length?sends:undefined})
  }
  return <div className="mt-2 rounded bg-[#141a21] px-2 py-1" role="group" aria-label={title}>
    <div className="flex items-center gap-1">
      <span className="min-w-0 flex-1 break-words text-sky-200">{receive===undefined?
        (bus+1)+' · '+destination.name : (receive+1)+' · '+track.name}</span>
      <button className="tool" aria-label={'Remove '+title.toLowerCase()} disabled={!!live}
        onClick={()=>save(edit(),'remove send')}><Trash2 size={16}/></button>
    </div>
    <div className="flex items-center gap-1">
      <select className="min-w-0" value={send.preFx?'raw':pre?'pre':'post'} aria-label={title+' tap'} disabled={!!live}
        onChange={e=>save(edit({pre:e.currentTarget.value!=='post',preFx:e.currentTarget.value==='raw'?true:undefined}),'change send tap')}>
        <option value="raw">Pre-FX</option><option value="pre">Pre-fader</option><option value="post">Post-fader</option>
      </select>
      <button className="action secondary" aria-label={'Mute '+title.toLowerCase()} aria-pressed={muted} title="Mute"
        onClick={()=>save(edit({muted:!muted}),'mute send')}>M</button>
      <button className="action secondary" aria-label={'Invert '+title.toLowerCase()} aria-pressed={!!phase} title="Invert polarity"
        onClick={()=>save(edit({phase:!phase}),'invert send polarity')}>Ø</button>
    </div>
    <Fader name={title+' level'} value={gain} listen={live && (v=>live.preview(edit({gain:v})))}
      commit={v=>save(edit({gain:v}),'send gain')}/>
    <Fader name={title+' balance'} min={-100} value={pan??0} listen={live && (v=>live.preview(edit({pan:v})))}
      commit={v=>save(edit({pan:v}),'send balance')}/>
    {groupPath(doc,bus).muted && <p>Group path muted</p>}
  </div>
}

// A receive edits the same send on its source track. No reverse edges are
// stored in the project, so removal, reorder and undo cannot leave stale IDs.
export function GroupRouting({doc,update,live,frame}:RoutingProps & {frame:number}) {
  const [expanded,expand]=useState(false)
  const [index,select]=useState(0)
  const buses=groups(doc), group=buses[index]
  const save=live?.commit??update
  const patch=(change:Partial<Bus>)=>editGroup(doc,index,change)
  const available=doc.tracks.filter(t=>!feeds(t,index))
  const incoming=[
    ...doc.tracks.filter(t=>t.bus===index).map(t=>t.name+(t.mainOff?' (main off)':'')),
    ...buses.filter(b=>b.output===index).map(b=>b.name),
  ]
  return <details className="my-2 rounded border border-neutral-700 px-2" onToggle={e=>expand(e.currentTarget.open)}>
    <summary className="cursor-pointer py-3 font-medium">Group routing & receives</summary>
    {expanded && <RoutingMatrix key={doc.id} {...{doc,update,live,frame}}/>}
    <select aria-label="Edit group" value={index} onChange={e=>select(+e.currentTarget.value)}>
      {buses.map((b,i)=><option key={i} value={i}>{i+1} · {b.name}</option>)}
    </select>
    <GroupBatchPanel key={doc.id+':'+index} doc={doc} bus={index} live={!!live} update={update}/>
    <div className="group-strip" key={index}>
      <div className="flex items-center gap-1">
        <input disabled={!!live} key={group.name} className="h-11 min-w-0 flex-1 rounded bg-zinc-900 px-2"
          aria-label="Routing group name" maxLength={80} defaultValue={group.name}
          onKeyDown={e=>{if(e.key==='Enter')e.currentTarget.blur()}}
          onBlur={e=>{
            const name=e.currentTarget.value.trim()
            if(name && name!==group.name) update(patch({name}),'rename group')
            else e.currentTarget.value=group.name
          }}/>
        <button className="action secondary" aria-label="Mute selected group" aria-pressed={group.muted}
          onClick={()=>save(patch({muted:!group.muted}),'mute group')}>M</button>
        <button className="action secondary" aria-label="Solo selected group" aria-pressed={!!group.soloed}
          onClick={()=>save(patch({soloed:!group.soloed}),'solo group')}>S</button>
      </div>
      <label className="group-destination">Output
        <select aria-label="Group output" disabled={!!live} value={group.output??'master'}
          onChange={e=>update(routeGroup(doc,index,e.target.value==='master'?undefined:+e.target.value),'route group')}>
          <option value="master">Master</option>
          {buses.map((b,i)=><option key={i} value={i} disabled={!!(groupPath({buses},i).mask & (1<<index))}>
            {i+1} · {b.name}
          </option>)}
        </select>
      </label>
      <Fader name="Bus level" value={group.gain} listen={live && (v=>live.preview(patch({gain:v})))}
        commit={v=>save(patch({gain:v}),'group gain')}/>
      <Fader name="Bus balance" value={group.pan} min={-100} listen={live && (v=>live.preview(patch({pan:v})))}
        commit={v=>save(patch({pan:v}),'group balance')}/>
      <p className="break-words">Direct inputs · {incoming.join(', ')||'None'}</p>
    </div>
    {buses.some(b=>b.soloed) && <button className="text-choice"
      onClick={()=>save({...doc,buses:buses.map(b=>({...b,soloed:false}))},'clear group solos')}>Clear group solos</button>}
    <select aria-label="Add group receive" value="" disabled={!!live || !available.length}
      onChange={e=>{
        const track=available.find(t=>t.id===e.currentTarget.value)
        if(track) update(editChannel({...doc,buses},track,{sends:[...track.sends??[],
          {bus:index,pre:false,gain:.25,muted:false}]}),'add receive')
      }}>
      <option value="">Add receive from track…</option>
      {available.map(t=><option key={t.id} value={t.id}>{doc.tracks.indexOf(t)+1} · {t.name}</option>)}
    </select>
    {doc.tracks.map((track,i)=>{
      const send=track.sends?.find(s=>s.bus===index)
      return send && <SendItem key={track.id+':'+index} receive={i} {...{doc,track,send,live,update}}/>
    })}
    <p>Receives edit the source send. Group solo passes only routes through a soloed group. Track solo still applies. Grayed outputs would create feedback.</p>
  </details>
}

interface Cell { id:string; bus?:number }

function RoutingMatrix({doc,frame,update,live}:RoutingProps & {frame:number}) {
  const [open,show]=useState(false)
  const [filter,search]=useState('')
  const [cell,select]=useState<Cell>()
  // Keep the bank out of the cursor update path. Only the open contribution
  // below needs to evaluate volume and balance lanes during playback.
  const rows=useMemo(()=>{
    if(!open) return []
    const query=filter.trim().toLowerCase()
    const buses=groups(doc)
    const solo=doc.tracks.some(t=>t.soloed)
    return doc.tracks.flatMap((track,i)=>{
      const name=(i+1)+' · '+track.name
      if(!name.toLowerCase().includes(query)) return []
      const active=cell?.id===track.id ? cell : undefined
      return [{track,active,buttons:<>
        <div className="break-words py-1 font-medium">{name}
          {!audibleTrack(doc,track,solo) && <span className="text-amber-300"> · No open path</span>}
        </div>
        <div className="grid grid-cols-5 gap-1">
          {[undefined,0,1,2,3].map(bus=>{
            const main=track.bus===bus
            const send=track.sends?.find(s=>s.bus===bus)
            const state=main?(track.mainOff?'Off':'Main'):send?(send.muted?'Mute':send.preFx?'Dry':send.pre?'Pre':'Post'):'+'
            const dest=bus===undefined?'Master':'G'+(bus+1)
            const label=bus===undefined?dest:dest+' · '+buses[bus].name
            const chosen=!!active && active.bus===bus
            return <button key={dest} aria-expanded={chosen} title={label}
              aria-label={'Track '+(i+1)+' · '+track.name+' → '+label+' · '+(state==='+'?'Empty':state)}
              className={'min-h-11 min-w-0 rounded border text-xs leading-4 '+
                (chosen?'border-sky-300 bg-sky-950 ': 'border-neutral-700 bg-neutral-900 ')+
                (main?'text-sky-200':send?'text-violet-200':'text-neutral-400')}
              onClick={()=>select(chosen?undefined:{id:track.id,bus})}>
              {bus===undefined?'Mstr':dest}<br/>{state}
            </button>
          })}
        </div>
      </>}]
    })
  },[doc,open,filter,cell])
  return <details onToggle={e=>show(e.currentTarget.open)} className="mb-1 border-y border-neutral-700">
    <summary className="min-h-11 cursor-pointer py-3 font-medium">Routing matrix</summary>
    {open && <>
      <input className="h-11 w-full min-w-0 rounded bg-zinc-900 px-2" type="search"
        aria-label="Find routing track" placeholder="Track name or number" value={filter}
        onChange={e=>{search(e.currentTarget.value); select(undefined)}}/>
      <p>Choose a destination to trace or change a route. Mstr is Master. G1–G4 are groups. + means unused.</p>
      {!rows.length && <p role="status">No matching tracks.</p>}
      {rows.map(({track,active,buttons})=><div key={track.id} className="mb-2">
        {buttons}
        {active && <RouteDetails key={active.bus??'master'} bus={active.bus} {...{doc,track,frame,update,live}}/>}
      </div>)}
    </>}
  </details>
}

function RouteDetails({doc,track,bus,frame,update,live}:RoutingProps & {track:Track;bus?:number;frame:number}) {
  const buses=groups(doc)
  const group=(i:number)=>'G'+(i+1)+' · '+buses[i].name
  const main=track.bus===bus
  const send=track.sends?.find(s=>s.bus===bus)
  const trace=main || send ? traceRoute(doc,track,frame,send) : undefined
  const saved=bus!==undefined && track.sendLines?.some(bank=>bank.bus===bus)
  const protectedTrack=doc.desktop?.trackId===track.id
  const add=(action:'main'|'master'|'pre'|'post'|'raw')=>{
    if(live || protectedTrack) return
    update(routeBatch(doc,new Set([track.id]),bus??0,action),
      action==='raw'||action==='pre'||action==='post'?'add send':'route main output')
  }
  return <div role="group" aria-label="Route details" className="mt-1 break-words rounded bg-[#1a2632] p-2">
    {trace ? <>
      <div className="font-medium text-sky-200">
        {send?(send.preFx?'Pre-FX':send.pre?'Pre-fader':'Post-fader'):'Main'} → {[...trace.via.map(group),'Master'].join(' → ')}
      </div>
      {trace.blocks.length
        ? <p><span className="text-amber-300">{trace.blocks.join(' · ')}</span></p>
        : <p>Path gain · L {db(Math.abs(trace.left))} dB · R {db(Math.abs(trace.right))} dB
          {(trace.left<0 || trace.right<0) && ' · Inverted'}</p>}
      <p>{trace.automated?'Includes saved automation at the cursor. ':''}
        {send?.preFx?'Clip signal before inserts and ducking':'Gain after inserts'}, before mono, mastering and hardware outputs.</p>
    </> : <p>No direct route to {bus===undefined?'Master':group(bus)}.</p>}
    {protectedTrack ? <p>Desktop reference · read only here</p> : send ?
      <SendItem matrix {...{track,send,doc,live,update}}/> :
      main ? <button className="action secondary w-full" onClick={()=>
        (live?.commit??update)(editChannel(doc,track,{mainOff:!track.mainOff}),'toggle main output')}>
        {track.mainOff?'Enable':'Disable'} main output</button> :
      <fieldset className="grid grid-cols-1 gap-1" disabled={!!live}>
        <button className="action secondary" onClick={()=>add(bus===undefined?'master':'main')}>
          {track.mainOff?'Enable and move main output':'Move main output here'}
        </button>
        {bus!==undefined && <>
          <p>New sends start at 25%. {saved && 'Adding this send restores its saved automation.'}</p>
          <button className="action secondary" onClick={()=>add('raw')}>Add pre-FX send</button>
          <button className="action secondary" onClick={()=>add('pre')}>Add pre-fader send</button>
          <button className="action secondary" onClick={()=>add('post')}>Add post-fader send</button>
        </>}
      </fieldset>}
    {live && <p>Stop playback to add, remove or reroute connections.</p>}
  </div>
}
