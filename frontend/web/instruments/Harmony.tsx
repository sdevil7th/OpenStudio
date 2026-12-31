import {useEffect,useRef,useState} from 'react'
import {CHORD_QUALITIES,COMPOSITION_SCALES,NOTE_NAMES,createChordTrack,diatonicProgression,
  type ChordTrack,type ChordRegion} from '../../src/utils/compositionHarmony'
import {uid,type Clip,type Session,type Sound} from '../session'
import {suggest,type Idea} from './suggestions'
import {chordMap,chordBeats,chordLimit,shapes,type Shape} from './chordMap'
import type {ArrangementContext} from './arrange'
import {renderSequence} from './renderSequence'
import {chordSequence,previewChords,previewSeconds} from './chordSequence'
import {Player} from './player'
import {pitchName,type Pattern} from './pattern'

const field='h-11 min-w-0 max-w-full rounded border border-neutral-600 bg-neutral-900 px-2'
const pageSize=8
// Use small numeric fields instead of two thousand menu options per row.
function Beat({label,index,value,change,issue}:{label:'Beat'|'Length';index:number;value:number;
  change(value:number):void; issue(key:string,invalid:boolean):void}) {
  const [draft,set]=useState<string>()
  const [invalid,flag]=useState(false)
  const name=label+' '+index
  function report(bad:boolean){flag(bad);issue(name,bad)}
  return <label>{label} <input className={field+' w-24 aria-invalid:border-amber-400'} value={draft??value}
    aria-label={name} aria-invalid={invalid}
    type="number" required min={label==='Beat'?1:.25} max={label==='Beat'?chordBeats+.75:chordBeats} step={.25} inputMode="decimal"
    onChange={e=>{
      const valid=e.currentTarget.validity.valid
      set(e.currentTarget.value)
      report(!valid)
      if(valid) change(e.currentTarget.valueAsNumber)
    }}
    onKeyDown={e=>{if(e.key==='Enter') e.currentTarget.blur()}}
    onBlur={()=>{if(!invalid) set(undefined)}}/></label>
}

export function Harmony({doc,clip,context,commit}:{doc:Session;context:ArrangementContext;clip?:Clip;commit(track:ChordTrack,part?:{name:string;sound:Sound;pattern:Pattern;replace?:string}):Promise<void>}){
  const [player]=useState(()=>new Player())
  const [track,set]=useState(doc.chords??createChordTrack)
  const [idea,choose]=useState<Idea>('new')
  const [shape,select]=useState<Shape>('Block chords')
  const [busy,save]=useState(false)
  const [playing,play]=useState(false)
  const [error,warn]=useState('')
  const [page,showPage]=useState(0)
  const [progress,report]=useState('')
  const [issues,flag]=useState<string[]>([])
  const invalid=issues.length>0
  function issue(key:string,bad:boolean){
    stop()
    flag(existing=>bad?[...new Set([...existing,key])]:existing.filter(k=>k!==key))
  }
  const active=useRef<AbortController | null>(null)
  function stop(){active.current?.abort();player.stop();play(false)}
  useEffect(()=>{
    const pause=()=>{if(document.hidden && !busy) stop()}
    document.addEventListener('visibilitychange',pause)
    return ()=>document.removeEventListener('visibilitychange',pause)
  },[player,busy])
  useEffect(()=>()=>{active.current?.abort();player.dispose()},[player])
  function update(next:ChordTrack){stop();warn('');set(next)}
  function patch(r:ChordRegion,change:Partial<ChordRegion>){
    update({...track,regions:track.regions.map(item=>item===r?{...r,...change}:item)})
  }
  const end=track.regions.reduce((n,r)=>Math.max(n,r.startBeat+r.lengthBeats),0)
  const tempo=doc.tempo??120
  const mapped=!!doc.tempoMarkers?.length || !!doc.meterMarkers?.length ||
    !!doc.metronome && (doc.metronome.numerator!==4 || doc.metronome.denominator!==4)
  const sequence=idea==='new' && (mapped || end>32 || track.regions.some(r=>
    !Number.isInteger(r.startBeat)||!Number.isInteger(r.lengthBeats)))
  const first=Math.min(page,Math.max(0,Math.ceil(track.regions.length/pageSize)-1))*pageSize
  function append(chords:ChordRegion[]) {
    const regions=[...track.regions,...chords]
    showPage(Math.floor((regions.length-1)/pageSize))
    update({...track,regions})
  }
  async function run(action:'save'|'insert'|'preview'){
    stop()
    warn('')
    report('')
    if(invalid) return
    const job=active.current=new AbortController()
    try{
      const chords=chordMap(track)
      if(action==='save'){save(true);await commit(chords);return}
      if (sequence) {
        const destination={...context,state:{...context.state,doc:{...doc,chords}}}
        const plan=chordSequence(destination,chords,shape)
        if(action==='preview'){
          play(true)
          await previewChords(player,plan,job.signal,()=>play(false))
          return
        }
        save(true)
        const next=await renderSequence(destination,plan,job.signal,(done,total)=>report('Rendering '+done+' of '+total))
        job.signal.throwIfAborted()
        await context.commit(next.snapshot,next.selected)
        return
      }
      const pattern=suggest(doc,clip,chords,shape,idea)
      if(action==='preview'){
        play(true)
        await player.loop(pattern,i=>{if(i<0)play(false)})
        return
      }
      save(true)
      const sound=await player.renderChannels(pattern)
      await commit(chords,{name:idea==='new'?shape:clip!.name,replace:idea==='new'?undefined:clip!.id,sound,pattern})
    }catch(e){
      if(e instanceof DOMException&&e.name==='AbortError') return
      play(false)
      warn(e instanceof Error?e.message:'Could not save this chord track.')
    }finally{if(active.current===job){save(false);report('')}}
  }
  return <fieldset className="grid min-w-0 gap-3 text-sm" data-saving={busy} disabled={busy}>
    <div className="flex flex-wrap gap-2">
      <select className={field} aria-label="Project key" value={track.keyRoot} onChange={e=>{
        const keyRoot=+e.target.value
        const regions=track.regions.map(r=>({...r,rootNote:r.rootNote+keyRoot-track.keyRoot}))
      if (regions.some(r=>r.rootNote<36||r.rootNote>71)) {
        stop()
        warn('That key would move a root outside C2–B4. Change its octave first.')
        return
      }
      update({...track,keyRoot,regions})
      }}>{NOTE_NAMES.map((n,i)=><option value={i} key={n}>{n}</option>)}</select>
      <select className={field} aria-label="Project scale" value={track.scale}
        onChange={e=>update({...track,scale:e.target.value as ChordTrack['scale']})}>
        {Object.keys(COMPOSITION_SCALES).map(s=><option key={s}>{s}</option>)}
      </select>
    </div>
    <p>Up to {chordBeats} quarter notes from beat 1. Use 0.25 for a sixteenth note. Changing key transposes the roots.</p>
    {track.regions.length>pageSize && <div className="flex flex-wrap items-center gap-2">
      <button className="action secondary" disabled={invalid || !first} onClick={()=>showPage(first/pageSize-1)}>Previous</button>
      <span>Chords {first+1}–{Math.min(first+pageSize,track.regions.length)} of {track.regions.length}</span>
      <button className="action secondary" disabled={invalid || first+pageSize>=track.regions.length} onClick={()=>showPage(first/pageSize+1)}>Next</button>
    </div>}
    {track.regions.slice(first,first+pageSize).map((r,i)=><div key={r.id} className="flex flex-wrap items-center gap-2 rounded border border-amber-800 bg-amber-950/40 p-2">
      <select className={field} aria-label={'Root '+(first+i+1)} value={r.rootNote} onChange={e=>patch(r,{rootNote:+e.target.value})}>
        {Array.from({length:36},(_,j)=><option key={j} value={36+j}>{pitchName(36+j,false)}</option>)}
      </select>
      <select className={field} aria-label={'Chord quality '+(first+i+1)} value={r.quality} onChange={e=>patch(r,{quality:e.target.value as ChordRegion['quality'],inversion:0})}>
        {Object.keys(CHORD_QUALITIES).map(q=><option key={q}>{q}</option>)}
      </select>
      <Beat index={first+i+1} issue={issue} label="Beat" value={r.startBeat+1} change={beat=>patch(r,{startBeat:beat-1})}/>
      <Beat index={first+i+1} issue={issue} label="Length" value={r.lengthBeats} change={lengthBeats=>patch(r,{lengthBeats})}/>
      <label>Inversion <select className={field} value={r.inversion} onChange={e=>patch(r,{inversion:+e.target.value})}>
        {Array.from({length:CHORD_QUALITIES[r.quality].length||3},(_,j)=><option key={j}>{j}</option>)}
      </select></label>
      <label className="min-w-0">Velocity · {r.velocity}<input className="block h-9 w-full" type="range" min={1} max={127} value={r.velocity}
        onChange={e=>patch(r,{velocity:+e.target.value})}/></label>
      <button className="action secondary" disabled={invalid} onClick={()=>update({...track,regions:track.regions.filter(item=>item!==r)})}>Remove</button>
    </div>)}
    <div className="flex flex-wrap gap-2">
      <button className="action secondary" disabled={invalid || end>=chordBeats || track.regions.length>=chordLimit} onClick={()=>append([
        {id:uid(),rootNote:48+track.keyRoot,lengthBeats:Math.min(4,chordBeats-end),startBeat:end,velocity:90,quality:'diatonic',inversion:0}])}>Add chord</button>
      <button className="action secondary" disabled={invalid || end>chordBeats-16 || track.regions.length+4>chordLimit} onClick={()=>append(diatonicProgression(track,end,4))}>Add progression</button>
    </div>
    {invalid && <p role="alert" className="text-amber-300">Check {issues.join(', ')}. Use steps of 0.25, starting at beat 1 and ending within 256 quarter notes.</p>}
    <button className="action secondary" disabled={invalid} onClick={()=>void run('save')}>Save chord track</button>
    {track.regions.length>0 && <>
      {clip?.pattern&&clip.pattern.voice!=='drums'&&<label className="block">Destination
        <select aria-label="Idea destination" className={field+' w-full'} value={idea} onChange={e=>{stop();warn('');choose(e.target.value as Idea)}}>
          <option value="new">New track at beat one</option>
          <option value="fill">Fill rests in selected pattern</option>
          <option value="extend">Extend selected pattern</option>
          <option value="revoice">Fit selected notes to chords</option>
        </select>
      </label>}
      {idea==='new'&&shape==='Block chords'&&<p>Block chords release at 95% of each chord, as on desktop.</p>}
      {sequence?<p>Follow the project clock on a new track. Preview up to {previewSeconds} seconds. Sustained notes restart at tempo or pattern boundaries. Undo removes all inserted clips together.</p>:
        idea==='new'?<p>Create an independent MIDI pattern at beat one · {tempo} BPM. Later changes to this lane leave existing notes intact.</p>:
        <p className="break-words">Preview the full variation of {clip?.name}. Applying updates this clip and saves the chords in one undo step.</p>}
      {!!doc.tempoMarkers?.length && idea!=='new' && <p>{idea==='revoice'?
        'Fits each note to the chord at its actual attack, keeping the original timing.':
        'New notes follow tempo changes and snap to the selected pattern’s sixteenth-note grid.'}</p>}
      {idea!=='revoice'&&<select className={field} aria-label="Arrangement idea" value={shape} onChange={e=>{stop();select(e.target.value as Shape)}}>
        {shapes.map(s=><option key={s}>{s}</option>)}
      </select>}
      <div className="flex flex-wrap gap-2">
        <button className="action secondary" disabled={invalid} onClick={()=>playing?stop():void run('preview')}>{playing?'Stop preview':'Preview idea'}</button>
        <button className="action primary" disabled={invalid} onClick={()=>void run('insert')}>{idea==='new'?'Insert editable pattern':'Apply to selected pattern'}</button>
      </div>
    </>}
    {progress && <p role="status">{progress}</p>}
    {error && <p role="alert" className="text-amber-300">{error}</p>}
  </fieldset>
}
