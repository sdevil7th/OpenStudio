import { useState, useLayoutEffect, useRef } from 'react'
import { candidates, chooseTake, unlinkTakes } from './takes'
import { CompPlaylist, type PlaylistTools } from './CompPlaylist'
import type { Media, Session, Track } from '../session'
import { loadMixer } from '../host'
import { installTrackPrint, planTrackPrint, type PrintMode } from '../render/freeze'

interface Props extends PlaylistTools {
  doc: Session
  track: Track
  selection: ReadonlySet<string>
  busy: boolean
  budget:number
  install: (next: Session, target: Track, printed?:Media, reason?:string) => Promise<void>
}

export function AlternateTakes(props:Props) {
  const { doc, track, selection, busy, install, budget, media }=props
  const options = candidates(doc, track)
  const [ids, setIds] = useState(() => new Set(options.filter(t => t === track ||
    (track.takeGroup ? t.takeGroup === track.takeGroup : t.clips.some(c => selection.has(c.id)))).map(t => t.id)))
  const [error, setError] = useState('')
  const [editing, setEditing] = useState(false)
  const job=useRef<Worker|undefined>(undefined)
  const [progress,report]=useState<number>()
  const [writing,commit]=useState(false)
  function cancel(){
    job.current?.terminate()
    job.current=undefined
    report(undefined)
  }
  // Retire the owner synchronously on project, take, media or busy changes.
  // Even a queued worker message must not install into the new snapshot.
  useLayoutEffect(()=>{
    report(undefined)
    const hide=()=>{if(document.hidden) cancel()}
    document.addEventListener('visibilitychange',hide)
    return ()=>{
      document.removeEventListener('visibilitychange',hide)
      job.current?.terminate()
      job.current=undefined
    }
  },[doc,track,media,busy])
  async function print(mode:PrintMode,playlist?:{doc:Session;track:Track}){
    if(busy||job.current||writing) return
    setError('')
    let launch:Worker|undefined
    try {
      // A playlist remains a draft until its PCM and complete take set can
      // enter the project together. Cancel and low space leave it editable.
      const source=playlist?.track??track
      const state={doc:playlist?.doc??doc,media}
      const plan=planTrackPrint(state,source,mode,budget)
      const worker=launch=job.current=new Worker(new URL('../render/freeze.worker.ts',import.meta.url),{type:'module'})
      report(0)
      const fail=(error:unknown)=>{
        cancel()
        setError(error instanceof Error?error.message:'Cannot print this track. Check available storage.')
      }
      worker.onerror=worker.onmessageerror=()=>{if(job.current===worker) fail(undefined)}
      worker.onmessage=async({data})=>{
        if(job.current!==worker) return
        if(data.progress!==undefined){report(data.progress);return}
        cancel()
        try {
          if(data.error) throw Error(data.error)
          const next=installTrackPrint(state,source,mode,budget,data.pcm)
          commit(true)
          await install(next.doc,next.track,next.media,playlist?'comp playlist and bounce':mode+' track')
        } catch(e){fail(e)} finally {commit(false)}
      }
      const wasm=await loadMixer()
      if(job.current===worker) worker.postMessage({plan,wasm})
    } catch(e){
      if(job.current!==launch) return
      cancel()
      setError(e instanceof Error?e.message:'Cannot start the print.')
    }
  }
  if (editing) return <div data-saving={writing}>
    <CompPlaylist {...props} ids={ids} busy={busy||writing||progress!==undefined}
      bounce={next=>print('consolidate',next)} back={()=>{setError('');setEditing(false)}}/>
    {progress!==undefined && <button className="choice" onClick={cancel}>Cancel bounce · {progress}%</button>}
    {error && <p role="alert" className="text-sm text-red-300">{error}</p>}
  </div>
  async function save(target?: Track) {
    if (busy) return
    try {
      await install(target ? chooseTake(doc, track, ids, target) : unlinkTakes(doc, track), target ?? track)
    } catch (e) { setError(e instanceof Error ? e.message : 'Could not save the take.') }
  }
  return <div data-saving={writing}>
    {progress!==undefined && <button className="choice" onClick={cancel}>Cancel print · {progress}%</button>}
    <fieldset className="min-w-0" disabled={progress!==undefined||writing||busy}>
    <p className="mb-3 text-sm text-neutral-300">Check the tracks to compare, then choose one. This mutes the other checked tracks and moves their solo to the chosen track. Every clip on each track is included. Bus mutes and outside solos still apply.</p>
    {options.map(t => <div key={t.id} className="flex items-center gap-3 border-t border-neutral-800 py-1">
      <label className="flex min-h-(--touch) min-w-0 grow items-center gap-2 text-sm">
        <input type="checkbox" aria-label={'Include ' + t.name} checked={ids.has(t.id)} disabled={busy || t === track}
          onChange={e => {
            const next = new Set(ids)
            if (e.currentTarget.checked) next.add(t.id)
            else next.delete(t.id)
            setIds(next)
          }}/>
        <span className="min-w-0 break-words">{doc.tracks.indexOf(t) + 1}. {t.name}
          <span className="block text-xs text-neutral-400">{t.muted ? 'Muted' : 'Unmuted'}{t.soloed && ' · Solo'}</span>
        </span>
      </label>
      <button className="action secondary shrink-0" aria-label={'Use take ' + t.name} disabled={busy || ids.size < 2 || !ids.has(t.id)}
        onClick={() => void save(t)}>Use take</button>
    </div>)}
    {options.length>=2 && <>
      <button className="choice" disabled={busy || ids.size<2} onClick={()=>{setError('');setEditing(true)}}>New comp playlist</button>
      <p className="my-2 text-xs text-neutral-400">Check two or more takes to combine phrases on a new track. Select a saved playlist as the base to make another version.</p>
    </>}
    {options.length < 2 && <p className="py-3 text-sm text-neutral-300">Record another take or unlink tracks from their existing set first.</p>}
    {track.takeGroup && <>
      <p className="my-2 text-xs text-neutral-400">Detached tracks keep their current mute and solo settings.</p>
      <button className="action secondary" disabled={busy} onClick={() => void save()}>Unlink takes</button>
    </>}
    <details className="my-2">
      <summary className="min-h-11 cursor-pointer">Freeze or consolidate this track</summary>
      <p className="text-sm">Print {track.name} from the first clip to the last. Freeze includes channel inserts. Consolidate keeps them live. Both keep the mixer and automation live. Use the original take to return to editable clips.</p>
      <button className="choice" onClick={()=>void print('freeze')}>Freeze track</button>
      <button className="choice" onClick={()=>void print('consolidate')}>Consolidate track</button>
    </details>
    </fieldset>
    {error && <p role="alert" className="text-sm text-red-300">{error}</p>}
  </div>
}
