import { useMemo, useRef, useState } from 'react'
import { inspectTemplate } from './archive'
import { needsPrintReview, printEdits, mappingReview, mappedMute, matchTracks, canSendNotes, suggestBackups, type NativeMap } from './nativeTemplate'
import type { Session } from './session'

// A desktop descriptor can have 4,096 tracks. Mount only this page plus
// each selector's current assignment, never all tracks per route.
const PAGE=24
type Review=Awaited<ReturnType<typeof inspectTemplate>> & {original:File}
export function NativeTransfer({doc,save}:{doc:Session;save:(mapping:NativeMap)=>void}) {
  const [review,setReview]=useState<Review>()
  const [requireBackups,protect]=useState(false)
  const [muteAll,setMuteAll]=useState(false)
  const [routes,setRoutes]=useState<NativeMap['routes']>([])
  const [message,report]=useState('')
  const [query,search]=useState('')
  const [page,go]=useState(0)
  const generation=useRef(0)
  async function inspect(original:File) {
    const id=++generation.current
    setRoutes([])
    setReview(undefined)
    search('')
    go(0)
    report('Reading desktop tracks…')
    try {
      const info=await inspectTemplate(doc,original)
      if (generation.current!==id) return
      setReview({...info,original})
      report(info.targets.some(t=>t.kind) ? '' : 'No eligible empty tracks in this copy.')
    } catch (e) {
      if (generation.current===id) report(e instanceof Error?e.message:'Cannot inspect this project.')
    }
  }
  const tracks=useMemo(()=>doc.tracks.filter(t=>t.id!==doc.desktop?.trackId && t.clips.length),[doc])
  const hasTemplate=!!review
  const noteTracks=useMemo(()=>new Set(hasTemplate?tracks.filter(canSendNotes).map(t=>t.id):[]),[hasTemplate,tracks])
  const indexed=useMemo(()=>new Map(review?.targets.map(target=>[target.id,target])),[review])
  const matches=useMemo(()=>review?matchTracks(tracks,routes,review.targets):[],[tracks,routes,review])
  const backupPlan=useMemo(()=>suggestBackups(routes,review?.targets??[]),[review,routes])
  const summary=useMemo(()=>mappingReview(routes,review?.targets??[],requireBackups),[routes,review,requireBackups])
  const missingReview=routes.some(route=>{
    const track=tracks.find(t=>t.id===route.source)
    return track&&indexed.get(route.destination)?.kind==='midiClips'&&needsPrintReview(track,route)
  })
  const filtered=useMemo(()=>{
    const targets=review?.targets??[]
    const text=query.trim().toLowerCase()
    return text?targets.filter(t=>t.name.toLowerCase().includes(text)):targets
  },[review,query])
  const visible=filtered.slice(page*PAGE,(page+1)*PAGE)
  function choices(active?:Review['targets'][number]) {
    return active&&!visible.includes(active)?[active,...visible]:visible
  }
  function usedByOther(source:string,destination:string) {
    return routes.some(r=>r.source!==source && (r.destination===destination || r.backup===destination))
  }
  return <details className="my-3 min-w-0 text-sm leading-6">
    <summary className="cursor-pointer py-3">Use desktop plug-ins</summary>
    <p>On desktop, prepare empty audio or instrument tracks with the plug-ins you want. Turn off monitoring and arming. Use Collect audio copy. {doc.desktop && 'Select the original collected overdub project.'}</p>
    <label>Collected desktop project
      <input className="choice cursor-pointer" type="file" aria-label="Plug-in template" onChange={e=>{
        const file=e.target.files?.[0]
        e.target.value=''
        if (file) void inspect(file)
      }}/>
    </label>
    {message && <p role="status">{message}</p>}
    {review && <>
      {review.targets.length>PAGE && <div className="mt-2">
        <label>Find a desktop track
          <input type="search" className="choice" value={query} maxLength={100}
            onChange={e=>{search(e.currentTarget.value);go(0)}} placeholder="Track name or number"/>
        </label>
        <div className="mt-2 flex flex-wrap items-center justify-between gap-1">
          <button className="action secondary" style={{minHeight:44}} disabled={!page} onClick={()=>go(page-1)}>Previous</button>
          <span role="status">{filtered.length?`${page*PAGE+1}–${page*PAGE+visible.length} of ${filtered.length}`:'No matches'}</span>
          <button className="action secondary" style={{minHeight:44}} disabled={(page+1)*PAGE>=filtered.length} onClick={()=>go(page+1)}>Next</button>
        </div>
        <p className="text-xs text-zinc-400">Selectors show this page and existing choices. Automatic matching checks all tracks.</p>
      </div>}
      {review.warnings.map(warning=><p className="text-amber-200" key={warning}>{warning}</p>)}
      <div key={query+'-'+page} className="my-2 max-h-48 overflow-auto break-words text-zinc-300">
        <strong><bdi>{review.original.name}</bdi></strong>
        {review.dependencies.media>0 && <p className="text-amber-200">
          {review.dependencies.media} existing media {review.dependencies.media===1?'path':'paths'} in the template.
          Studio cannot check these files here. Keep the collected folder and relink missing files on desktop.
        </p>}
        {review.dependencies.unavailable && <p className="text-amber-200">Desktop saved unavailable master or monitor effects. Check these on desktop before comparing playback.</p>}
        {review.master && <p>Master · {review.master}</p>}
        {review.monitor && <p>Monitor · {review.monitor}</p>}
        {visible.map(t=><p key={t.id}>{t.name} · {t.kind==='clips'?'Audio':t.kind?'Notes':'Unavailable'} {t.chain}
          {t.warning && <span className="block text-amber-200">{t.warning}</span>}
          {t.reason && <span className="block text-amber-200">{t.reason}</span>}</p>)}
      </div>
      <p>Only desktop loads these plug-ins. Check availability there. For instrument notes you can include the clip sound on a separate muted audio track. Mute the instrument and unmute only the backup clips you want.</p>
      {matches.length>0&&<button className="choice" onClick={()=>setRoutes([...routes,...matches])}>Match unique track names · {matches.length}</button>}
      <p role="status">Mapped {routes.length} of {tracks.length}. Review the destinations before exporting.</p>
      {!!routes.length && <>
        <label className="flex min-h-11 items-center gap-2">
          <input type="checkbox" checked={muteAll} onChange={e=>setMuteAll(e.currentTarget.checked)}/>
          Start all mapped clips muted
        </label>
        <p className="text-xs text-zinc-400">Source track and clip mutes carry over. An active send can keep a part audible. Source solos and master settings stay here. Unmute clips individually on desktop.</p>
      </>}
      {tracks.map(t=>{
        const notes=noteTracks.has(t.id)
        const route=routes.find(r=>r.source===t.id)
        const silent=route && mappedMute(doc,t)
        const active=route?.destination??''
        const destination=indexed.get(active)
        const omitted=destination?.kind==='midiClips'&&printEdits(t)
        const backup=route?.backup ? indexed.get(route.backup) : undefined
        return <div key={t.id} className="my-3 break-words">
          <label className="block">{t.name}
          <select className="choice w-full min-w-0" aria-label={'Send '+t.name+' to'} value={active} onChange={e=>{
            const destination=e.currentTarget.value
            const others=routes.filter(r=>r.source!==t.id)
            setRoutes(destination?[...others,{source:t.id,destination}]:others)
          }}>
            <option value="">Skip this track</option>
            {choices(destination).filter(item=>item.kind==='clips' || item.kind && notes).map(item=>
              <option key={item.id} value={item.id} disabled={usedByOther(t.id,item.id)}>
                {item.kind==='clips'?'Audio':'Notes'} · {item.name}
              </option>)}
          </select>
          </label>
          {destination && (silent || muteAll) && <p className="text-amber-200">
            {silent && silent+' · '}Mapped clips start muted
          </p>}
          {destination && t.sends?.length && <p className="text-xs text-zinc-400">Desktop routing replaces this track’s sends. Check the level before playback.</p>}
          {destination&&<p className="text-xs text-sky-300">{destination.channel}
            {destination.chain&&' · '+destination.chain}</p>}
          {destination?.warning && <p className="text-amber-200">{destination.warning}</p>}
          {destination?.kind==='midiClips' && t.layers && t.clips.length>1 &&
            <p className="text-amber-200">Layers share one desktop instrument. Compare overlapping releases and bends with a muted backup.</p>}
          {destination?.kind==='midiClips' && route && <label className="mt-2 block">Muted audio backup
            <select className="choice w-full min-w-0" aria-label={'Backup for '+t.name} value={route.backup??''}
              onChange={e=>{
                const backup=e.currentTarget.value || undefined
                setRoutes(routes.map(r=>r===route?{...r,backup,notesOnly:undefined}:r))
              }}>
              <option value="">Notes only</option>
              {choices(backup).filter(item=>item.kind==='clips').map(item=>
                <option key={item.id} value={item.id} disabled={usedByOther(t.id,item.id)}>{item.name}</option>)}
            </select>
          </label>}
          {omitted&&route&&<div className="my-2 rounded border border-amber-900 p-2">
            <p className="text-amber-200">Notes omit {omitted}. {backup?'The muted audio copy retains those edits.':'Choose a muted backup to keep those edits or send this track as audio.'}</p>
            {!backup&&<label className="flex min-h-11 items-center gap-2">
              <input type="checkbox" className="shrink-0" checked={!needsPrintReview(t,route)}
                onChange={e=>setRoutes(routes.map(r=>r===route?{...r,
                  notesOnly:e.target.checked?{source:t,destination:r.destination}:undefined}:r))}/>
              Send {t.name} as notes without these audio edits
            </label>}
          </div>}
          {backup && <p className="text-xs text-sky-300">Muted clips · {backup.channel}
            {backup.chain&&' · '+backup.chain}</p>}
          {backup && backup.warning && <p className="text-amber-200">Backup · {backup.warning}</p>}
          {!notes && <p className="text-xs text-zinc-400">Use audio for this track. Notes require a played pattern in every clip and no MPE.</p>}
        </div>
      })}
      {backupPlan.missing>0 && <div className="my-2">
        <p role="status">Instrument tracks without audio backups · {backupPlan.missing}. Keep a muted copy of each part’s audio in case the plug-in is missing.</p>
        {backupPlan.added>0?<button className="choice" onClick={()=>setRoutes(backupPlan.next)}>
          Assign available backups · {backupPlan.added}
        </button>:<p>No unused audio tracks without effects are available. Pick a backup manually or add empty tracks on desktop.</p>}
      </div>}
      {!!summary.notes && <div className="my-2 rounded border border-neutral-700 p-2">
        <p role="status">Notes · {summary.notes} · Muted backups · {summary.backups}</p>
        <label className="flex min-h-11 items-center gap-2">
          <input type="checkbox" checked={requireBackups} onChange={e=>protect(e.currentTarget.checked)}/>
          Require plain audio backups for notes
        </label>
        <p>Use empty stereo tracks at unity gain, centred pan and no inserts, channel processing or routing warnings. Master settings still apply.</p>
        {summary.unsafe>0 && <p className="text-amber-200">Backups with effects or warnings · {summary.unsafe}</p>}
      </div>}
      {summary.issue && <p role="alert" className="text-amber-200">{summary.issue}</p>}
      <p>Only mapped tracks transfer. Audio includes full sources, even outside trims. Notes transfer timing, velocity, bend and expression from pattern tracks without MPE. Use Session notes for MPE. The desktop mixer, tempo, effects and routing stay in charge. Input effects apply to recording.</p>
      <p className="my-2 text-zinc-400">Use a trusted project. Extract the ZIP beside its original in a copy of the collected folder. Open the new project on desktop with the plug-ins installed. Keep this ZIP private. It contains the original project state.</p>
      <button className="choice" disabled={!routes.length||!!summary.issue||missingReview} onClick={()=>save({original:review.original,hash:review.hash,routes,requireBackups,muteAll})}>
        Export mapped tracks · ZIP
      </button>
    </>}
  </details>
}
