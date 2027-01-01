import {useEffect,useLayoutEffect,useMemo,useRef,useState} from 'react'
import {CommandManager} from '../../src/store/commands/CommandManager'
import {deliverySource,deliveryPhrases,deliveryKey,readMarks,serializeMarks,replaceMarks,localDrafts,forgetDrafts,lineKey,type Marks,type WordMark,type DeliverySource} from './deliveryDraft'
import {clock,end,FRAME_LIMIT,RATE,type Clip,type Media,type Sound,type Session} from '../session'
import {checkSpan,rangeSeconds,type Span} from '../stream/range'
import {desktopDialogue} from '../archive'
import {awaitTask} from '../awaitTask'
import {inputName} from '../live/input'
import {guidedPlan,type GuidedCue} from './guidedCue'
import type {Rights} from './approvedDialogue'
import {ReturnDialogue} from './ReturnDialogue'
import type {createDialogueReturn} from './dialogueReturn'
import {StereoDialogue} from './StereoDialogue'
import type {createStereoTakes} from './dialogueChannels'
import {DialogueBatch} from './DialogueBatch'
import {loadMixer} from '../host'
import {backingSources,backingWindow,type BackingJob,type BackingPreview} from './dialogueBed'
import {ClipComparison} from '../process/compareAudio'
import {prepareDialogue,previewLimit,approvedCsv,approveSelections,desktopLines,overlapping,takeDescription} from './dialogueReview'
import {editCue,reviewTake,reviewedClip,checkCues,readCues,subtitles,type Cue} from './cues'

const field='mt-1 block h-11 w-full min-w-0 rounded border border-neutral-600 bg-neutral-950 px-2 select-text'
export function CuePanel({doc,media,frame,span,commit,jump,save,splitStereo,guide,importDialogue}:{
  importDialogue?:(bank:ReturnType<typeof createDialogueReturn>)=>Promise<void>
  guide?:GuidedCue
  splitStereo?:(takes:ReturnType<typeof createStereoTakes>)=>Promise<void>
  doc:Session;media?:Media;frame:number;span?:Span;commit:(cues:Cue[])=>Promise<void>
  jump:(frame:number,punch?:Span)=>void;save:(data:Blob,name:string)=>void|Promise<void>
}){
  const [rights,declare]=useState<Rights|''>('')
  const [alternates,include]=useState(false)
  const [evidence,note]=useState('')
  const slot=useRef<(()=>void)|undefined>(undefined)
  const pending=useRef<AbortController|undefined>(undefined)
  const [preparing,prepare]=useState<'zip'|'import'>()
  const importOrigin=useRef<HTMLInputElement|null>(null)
  const cancelRead=useRef<HTMLButtonElement>(null)
  const submitZip=useRef<HTMLButtonElement>(null)
  const returnToZip=useRef(false)
  useLayoutEffect(()=>{
    const leave=()=>pending.current?.abort()
    const hide=()=>{if(document.hidden)leave()}
    window.addEventListener('pagehide',leave)
    document.addEventListener('visibilitychange',hide)
    return ()=>{
      window.removeEventListener('pagehide',leave)
      document.removeEventListener('visibilitychange',hide)
      leave()
    }
  },[])
  useEffect(()=>{declare('');note('');include(false)},[doc.id,doc.cues])
  const list=doc.cues??[]
  const extra=list.reduce((sum,c)=>sum+(c.alternates?.length??0),0)
  const review=guide?.review
  const returned=review&&list.includes(review.cue)?review.cue:undefined
  const [active,select]=useState(returned?.id??'')
  const [text,write]=useState(returned?.text??'')
  const [speaker,name]=useState(returned?.line?.speaker??'')
  const [language,code]=useState(returned?.line?.language??'')
  const [releasing,allow]=useState(false)
  const speakers=useMemo(()=>{
    const pairs=new Map<string,NonNullable<Cue['line']>>()
    for(const cue of doc.cues??[])if(cue.line)pairs.set(JSON.stringify([cue.line.speaker,cue.line.language]),cue.line)
    return Array.from(pairs.values())
  },[doc.cues])
  const [from,start]=useState(rangeSeconds(returned?.from??span?.from??frame))
  const [to,finish]=useState(rangeSeconds(returned?.to??span?.to??Math.min(FRAME_LIMIT,frame+2*RATE)))
  const [error,warn]=useState('')
  const [revision,refresh]=useState(0)
  const [deliveryRev,retireDraft]=useState(0)
  useLayoutEffect(()=>{
    const changed=(e:StorageEvent)=>{if(e.key===null||e.key.startsWith(deliveryKey))retireDraft(n=>n+1)}
    window.addEventListener('storage',changed)
    return ()=>window.removeEventListener('storage',changed)
  },[])
  const [busy,setBusy]=useState(false)
  useLayoutEffect(()=>{
    if(preparing)cancelRead.current?.focus()
    else if(!busy && importOrigin.current){
      const input=importOrigin.current
      importOrigin.current=null
      if(!document.hidden && input.isConnected && (document.activeElement===document.body ||
          document.activeElement===input.closest('dialog'))) input.focus()
    }
    else if(!busy && returnToZip.current){
      returnToZip.current=false
      const submit=submitZip.current
      const active=document.activeElement
      if(submit && !document.hidden && (!active || active===document.body || active===submit.closest('dialog')))
        submit.focus()
    }
  },[preparing,busy])
  const current=list.find(c=>c.id===active)
  const [choice,chooseTake]=useState(returned?review!.clip:'')
  const candidates=current?overlapping(doc,current):[]
  const take=candidates.find(c=>c.clip.id===choice)?.clip
  const approved=current && reviewedClip(current,doc)
  const preview=take??approved
  const dirty=speaker!==(current?.line?.speaker??'')||language!==(current?.line?.language??'')||
    text!==(current?.text??'')||!!current&&(from!==rangeSeconds(current.from)||to!==rangeSeconds(current.to))
  const discard=()=>!dirty||confirm('Discard the unsaved cue edits?')
  function choose(c?:Cue){
    if(!discard()) return
    chooseTake('')
    select(c?.id??'')
    write(c?.text??'')
    name(c?.line?.speaker??'');code(c?.line?.language??'');allow(false)
    start(rangeSeconds(c?.from??span?.from??frame))
    finish(rangeSeconds(c?.to??span?.to??Math.min(FRAME_LIMIT,frame+2*RATE)))
    warn('')
  }
  async function run(fn:()=>void|Promise<void>){
    slot.current?.()
    setBusy(true);warn('')
    try{await fn()}
    catch(e){warn(e instanceof Error?e.message:'Could not update cues.')}
    finally{setBusy(false)}
  }
  async function append(file:File,input:HTMLInputElement,parse:(text:string)=>Cue[]){
    const ctrl=pending.current=new AbortController()
    prepare('import')
    importOrigin.current=input
    let rows:Cue[]
    try {
      const text=await awaitTask(file.text(),ctrl.signal)
      if(document.hidden || pending.current!==ctrl) ctrl.abort()
      ctrl.signal.throwIfAborted()
      rows=parse(text)
    } catch(e) {
      if(ctrl.signal.aborted) throw Error('Cue import cancelled. No lines were added.')
      throw e
    } finally {
      if(pending.current===ctrl) {
        pending.current=undefined
        prepare(undefined)
      }
    }
    // A committed edit is reversible with Undo. Do not detach its write.
    await install([...list,...rows])
  }
  async function install(next:Cue[]){
    next.sort((a,b)=>a.from-b.from)
    checkCues(next)
    await commit(next)
    select('');write('');name('');code('');allow(false);chooseTake('');refresh(n=>n+1)
  }
  function update(){
    if(!from.trim()||!to.trim()) throw Error('Enter both times.')
    if(current?.take&&!releasing)throw Error('Confirm that this edit clears approval.')
    return install(editCue(list,active,{speaker,language,text,
      from:Math.round(Number(from)*RATE),to:Math.round(Number(to)*RATE)}))
  }
  return <><fieldset className="grid w-full min-w-0 grid-cols-1 gap-3 text-sm [&>*]:min-w-0 [&_label]:min-w-0 [&_select]:max-w-full [&_select]:text-ellipsis" disabled={busy} data-saving={busy}>
    <p>Cues follow playback and recording. Editable projects include the text. Audio exports do not.</p>
    <label>Saved cues<select className={field+' truncate'} value={active} onChange={e=>choose(list.find(c=>c.id===e.target.value))}>
      <option value="">New cue</option>
      {list.map((c,i)=><option key={c.id} value={c.id}>{i+1} · {clock(c.from)} · {c.line&&c.line.speaker+' · '+c.line.language+' · '}{c.text.slice(0,48)}</option>)}
    </select></label>
    <div className="grid grid-cols-2 gap-2">
      <label>Start (s)<input type="number" inputMode="decimal" step="any" className={field} value={from} onChange={e=>{start(e.target.value);allow(false)}}/></label>
      <label>End (s)<input type="number" inputMode="decimal" step="any" className={field} value={to} onChange={e=>{finish(e.target.value);allow(false)}}/></label>
    </div>
    <details className="min-w-0 rounded border border-neutral-700 px-2">
      <summary className="min-h-11 cursor-pointer break-words py-2">Speaker &amp; language{speaker&&' · '+speaker+' · '+(language||'und')}</summary>
      {speakers.length>0&&<label className="mb-2 block">Reuse a speaker
        <select className={field+' truncate'} value={speakers.findIndex(s=>s.speaker===speaker&&s.language===language)}
          onChange={e=>{
            const line=speakers[+e.target.value]
            name(line?.speaker??'');code(line?.language??'');allow(false)
          }}>
          <option value={-1}>Custom or none</option>
          {speakers.map((s,i)=><option key={i} value={i}>{s.speaker} · {s.language}</option>)}
        </select>
      </label>}
      <label className="mb-2 block">Speaker name<input className={field} maxLength={200} value={speaker}
        onChange={e=>{name(e.target.value);allow(false)}}/></label>
      <label>Language code<input className={field} maxLength={40} placeholder="en, es, hi-IN" value={language}
        autoCapitalize="none" spellCheck={false} onChange={e=>{code(e.target.value);allow(false)}}/></label>
      <p className="my-2 text-xs text-neutral-300">Only this cue changes. A blank language uses und (unspecified). Clear both fields to remove the speaker.</p>
    </details>
    <label>Cue text<textarea maxLength={2000} className={field+' min-h-24 py-2'} value={text} onChange={e=>{write(e.target.value);allow(false)}}/></label>
    {dirty&&current?.take&&<label className="flex min-h-11 items-center gap-2 text-amber-200">
      <input type="checkbox" checked={releasing} onChange={e=>allow(e.currentTarget.checked)}/>
      Clear approval and alternates on save. Keep the recordings.
    </label>}
    {error&&<p className="text-amber-300" role="alert">{error}</p>}
    <div className="flex min-w-0 flex-wrap gap-2 [&_button]:max-w-full">
      <button className="action primary" disabled={!text.trim()||!dirty||!!current?.take&&!releasing} onClick={()=>void run(update)}>Save cue</button>
      <button className="action secondary" onClick={()=>choose()}>New at playhead</button>
      {current&&<>
        {guide&&!dirty&&<RecordLine key={current.id} cue={current} doc={doc} guide={guide}
          start={()=>{
            slot.current?.()
            try{guide.start(current)}
            catch(e){warn(e instanceof Error?e.message:'Check recording settings.')}
          }}/>}
        <fieldset disabled={dirty} className="w-full min-w-0 rounded border border-neutral-700 p-2">
          <legend>Dialogue take</legend>
          {current===returned&&take&&take.id===review?.clip&&<p role="status" className="text-sky-300">
            Recorded on a new muted track. Check timing and listen before approving.
          </p>}
          {current.take && !dirty && <p role="status" className="break-all">{approved?'Approved · '+approved.name:'Take changed or missing. Review again.'}</p>}
          <label>Overlapping audio<select className={field+' truncate'} value={choice} onChange={e=>chooseTake(e.target.value)}>
            <option value="">Choose a take</option>
            {candidates.map(({clip,track},i)=><option key={clip.id} value={clip.id}>{i+1} · {track} · {clip.name} · {clock(clip.start)}</option>)}
          </select></label>
          {preview&&!dirty&&<p className="my-2 text-sky-300">{takeDescription(current,preview)}</p>}
          {media&&preview&&!dirty&&!busy&&<TakeAudition media={media} cue={current} chosen={take} approved={approved} slot={slot}/>}
          {media&&approved&&!dirty&&!busy&&current.to-current.from<=previewLimit&&<BackingReview key={choice}
            doc={doc} media={media} cue={current} approved={approved} slot={slot}/>}
          <button className="choice" disabled={!take} onClick={()=>void run(()=>install(
            approveSelections(doc,[{cue:current,take:reviewTake(current,take!)}])))}>Approve take</button>
          {current.alternates?.map((alternate,index)=>{
            const source=reviewedClip(current,doc,alternate)
            return <div key={alternate.clip} className="border-t border-neutral-700 py-2">
              <p>Alternate {index+1} · {source?.name??'Changed or missing. Review again.'}</p>
              <button className="choice" disabled={!source} onClick={()=>void run(()=>install(
                approveSelections(doc,[{cue:current,take:alternate}])))}>
                Use alternate {index+1}
              </button>
              <button className="choice" onClick={()=>void run(()=>install(list.map(c=>{
                if(c!==current)return c
                const next:Cue={...c}
                next.alternates=c.alternates!.filter(a=>a!==alternate)
                if(!next.alternates.length)delete next.alternates
                return next
              })))}>Forget alternate {index+1}</button>
            </div>
          })}
          {current.take && <button className="choice" onClick={()=>void run(()=>install(list.map(c=>{
            if(c!==current) return c
            const next={...c}
            delete next.take
            delete next.alternates
            return next
          })))}>{current.alternates?'Clear approval and alternates':'Clear approval'}</button>}
          <p>Approval links the clip audio and timing. It leaves the mix unchanged. Editing the cue clears approval and all alternates.</p>
        </fieldset>
        {media&&approved&&!dirty&&!busy&&<Delivery key={JSON.stringify([deliveryRev,current.id,approved.id])}
          doc={doc} media={media} clip={approved} cue={current} slot={slot}/>}
        <button className="action secondary" disabled={dirty} onClick={()=>jump(current.from)}>Go to cue</button>
        <button className="action secondary" disabled={dirty} onClick={()=>void run(()=>{
          checkSpan(current,end(doc))
          jump(current.from,{from:current.from,to:current.to})
        })}>Set punch to cue</button>
        <button className="action secondary" disabled={dirty} onClick={()=>{
          if(!current.take || confirm('Remove this cue and all its approvals? Recordings stay in the project.'))
            void run(()=>install(list.filter(c=>c!==current)))
        }}>Remove cue</button>
        <p>Punch requires at least 250 ms within the song. Recording from the transport uses your normal input and track settings.</p>
      </>}
    </div>
    {splitStereo&&media&&current?.line&&!dirty&&<StereoDialogue slot={slot} key={current.id} doc={doc} media={media} first={current}
      submit={create=>void run(()=>splitStereo(create()))}/>}
    {list.length>0&&<DialogueBatch key={revision} doc={doc} dirty={dirty} approve={next=>void run(()=>install(next()))}/>}
    {importDialogue&&!dirty&&media&&<ReturnDialogue {...{doc,media}} stop={()=>slot.current?.()}
      submit={create=>void run(()=>importDialogue(create()))}/>}
    <label className="choice relative overflow-hidden">Append desktop dialogue CSV
      <input type="file" className="absolute inset-0 h-full w-full min-w-0 opacity-0" aria-label="Import dialogue CSV" accept=".csv,text/csv"
        disabled={dirty} onChange={e=>{
          const file=e.target.files?.[0]
          e.target.value=''
          if(file)void run(async()=>{
            if(file.size>1048576||!/[.]csv$/i.test(file.name))throw Error('Choose a dialogue CSV up to 1 MiB.')
            await append(file,e.target,desktopLines)
          })
        }}/>
    </label>
    <button className="action secondary" disabled={dirty||!list.some(c=>c.take)} onClick={()=>void run(()=>save(
      new Blob([approvedCsv(doc)],{type:'text/csv'}),doc.name+'-dialogue.csv'))}>Export approved dialogue CSV</button>
    {media&&list.some(c=>c.take)&&<details>
      <summary className="min-h-11 cursor-pointer">Send approved recordings to desktop</summary>
      <p>Approved lines · {list.filter(c=>c.take).length}. Use only recorded voices with the same rights. Exclude synthetic takes. The new desktop project keeps each approved line and its approved clip audio inside the cue. Late starts retain silence. Gain, fades and track effects stay here.</p>
      {extra>0&&<label className="my-2 flex min-h-11 items-center gap-2">
        <input className="size-5 shrink-0" type="checkbox" checked={alternates} onChange={e=>{
          declare('');note('');include(e.target.checked)
        }}/> Include all {extra} alternate recordings. Rights and provenance must cover these too.
      </label>}
      <label>Recording rights<select className={field+' truncate'} value={rights} onChange={e=>declare(e.target.value as Rights|'')}>
        <option value="">Choose for all approved lines</option>
        <option value="self">My own voice</option><option value="permission">Permission from speakers</option>
        <option value="licensed">Licensed recordings</option>
      </select></label>
      <label>Provenance note<textarea className={field} value={evidence} maxLength={4000}
        onChange={e=>note(e.target.value)}/></label>
      <p>The ZIP contains this note, the lines and their WAV files. Extract privately and open Approved-dialogue.osproj. The backup track starts muted.</p>
      <button ref={submitZip} className="choice" disabled={dirty||!rights||!evidence.trim()} onClick={()=>void run(async()=>{
        if(!rights||document.hidden)return
        const ctrl=pending.current=new AbortController()
        prepare('zip')
        let file:Blob
        try{
          // A file read or digest may still be pending after cancellation.
          // Detach preparation only. Never retire an active system chooser.
          file=await awaitTask(desktopDialogue(doc,media,rights,evidence,ctrl.signal,alternates),ctrl.signal)
          ctrl.signal.throwIfAborted()
        }catch(e){
          if(ctrl.signal.aborted)throw Error('Export cancelled. No recordings were shared.')
          throw e
        }finally{
          const active=document.activeElement
          returnToZip.current=!active || active===cancelRead.current || active===document.body ||
            active===submitZip.current?.closest('dialog')
          pending.current=undefined
          prepare(undefined)
        }
        // The system destination picker can legitimately background Studio.
        await save(file,'Approved-dialogue.zip')
      })}>Export approved voices · ZIP</button>
    </details>}
    <details>
      <summary className="min-h-11 cursor-pointer py-2">Local word drafts</summary>
      <p>After approving a take, open Word timing to mark words manually. Drafts here include timing, pronunciation notes, project and cue IDs, and a source fingerprint. They stay on this device until deleted, even when the cue or project is removed. They contain no audio and stay out of sync, project files and exports.</p>
      <button className="choice" onClick={()=>{
        try{
          const entries=localDrafts(localStorage)
          if(!entries.size){warn('There are no saved word drafts here.');return}
          if(!confirm('Forget all '+entries.size+' word drafts on this device across all projects? This cannot be undone.'))return
          forgetDrafts(localStorage,entries)
          warn('')
          retireDraft(n=>n+1)
        }catch{warn('Could not clear all local word drafts. Check storage and try again.')}
      }}>Forget all local word drafts</button>
    </details>
    <p>Desktop CSV carries script, speaker, language and timing. Translations import as separate lines. Keep an editable project ZIP for take approvals, alternates and audio.</p>
    <label className="choice relative overflow-hidden">Append SRT or LRC
      <input type="file" className="absolute inset-0 h-full w-full min-w-0 opacity-0" aria-label="Import timed text" accept=".srt,.lrc,text/plain,application/x-subrip"
        disabled={dirty} onChange={e=>{
          const file=e.target.files?.[0]
          e.target.value=''
          if(file) void run(async()=>{
            if(file.size>1048576||!/\.(srt|lrc)$/i.test(file.name)) throw Error('Choose an SRT or LRC file up to 1 MiB.')
            await append(file,e.target,text=>readCues(text,/\.lrc$/i.test(file.name)?'lrc':'srt'))
          })
        }}/>
    </label>
    <button className="action secondary" disabled={dirty||!list.length} onClick={()=>void run(()=>save(
      new Blob([subtitles(list)],{type:'application/x-subrip'}),doc.name+'.srt'))}>Export SRT</button>
  </fieldset>
  {preparing&&<button ref={cancelRead} className="action secondary sticky bottom-0 w-full"
    onClick={()=>pending.current?.abort()}>{preparing==='zip'?'Cancel ZIP preparation':'Cancel cue import'}</button>}
  </>
}

// Microphone previews and take comparisons share a single local playback
// slot. Never allow an old read, route change or selection to restart sound.
function TakeAudition({media,cue,chosen,approved,slot,excerpt}:{
  excerpt?:string
  media:Media;cue:Cue;chosen?:Clip;approved?:Clip;slot:{current:(()=>void)|undefined}
}){
  const candidate=chosen!==approved?chosen:undefined
  const active=useRef<{player:ClipComparison;stop:()=>void;controller:AbortController;voices:Map<Clip,Sound>}|undefined>(undefined)
  const [playing,show]=useState<Clip>()
  const [loading,wait]=useState(false)
  const [error,warn]=useState('')
  function stop(){
    const run=active.current
    if(!run)return
    active.current=undefined
    if(slot.current===run.stop)slot.current=undefined
    run.controller.abort()
    run.player.close()
    wait(false)
    show(undefined)
  }
  useLayoutEffect(()=>{
    warn('')
    const hidden=()=>{if(document.hidden)stop()}
    window.addEventListener('pagehide',stop)
    document.addEventListener('visibilitychange',hidden)
    return ()=>{
      window.removeEventListener('pagehide',stop)
      document.removeEventListener('visibilitychange',hidden)
      stop()
    }
  },[cue,media,chosen,approved])
  async function listen(clip:Clip){
    if(loading||document.hidden)return
    const previous=active.current
    if(previous){
      const voice=previous.voices.get(clip)
      if(voice&&previous.player.switchTo(voice))show(clip)
      return
    }
    slot.current?.()
    warn('')
    const other=clip===candidate?approved:candidate
    let player:ClipComparison|undefined
    try{
      player=new ClipComparison(()=>{
        if(active.current?.player===player){stop();warn('Output changed. Restart the preview.')}
      })
      const voices=new Map<Clip,Sound>()
      const controller=new AbortController()
      active.current={player,stop,controller,voices}
      slot.current=stop
      wait(true)
      const started=await player.beginPrepared(async()=>{
        const pair=await prepareDialogue(media,cue,clip,other,controller.signal)
        voices.set(clip,pair.sound)
        if(other&&pair.other)voices.set(other,pair.other)
        return pair
      },()=>{if(active.current?.player===player)stop()})
      if(active.current?.player!==player)return
      if(started){wait(false);show(clip)}
      else stop()
    }catch{
      if(active.current?.player===player){stop();warn('Cannot preview these takes. Check the recordings and output.')}
    }
  }
  if(cue.to-cue.from>previewLimit)return <p>Preview is available for cues up to 20 seconds.</p>
  return <div className="my-2 grid grid-cols-1 gap-2">
    <p>Preview uses clip audio inside the cue at reduced volume, before mix levels and fades.{approved&&candidate&&' Switch takes at the same point.'}</p>
    {(playing||loading)&&<p role="status" className="text-sky-300">{loading?'Preparing…':playing===approved?(excerpt?'Playing marked passage':'Playing approved take'):'Playing selected take'}</p>}
    {approved&&<button className="choice" aria-disabled={loading} aria-pressed={playing===approved} onClick={()=>void listen(approved)}>{excerpt??'Hear approved take'}</button>}
    {candidate&&<button className="choice" aria-disabled={loading} aria-pressed={playing===candidate} onClick={()=>void listen(candidate)}>Hear selected take</button>}
    {(loading||playing)&&<button className="choice" onClick={stop}>Stop take preview</button>}
    {error&&<p className="text-amber-300" role="alert">{error}</p>}
  </div>
}


function RecordLine({doc,cue,guide,start}:{doc:Session;cue:Cue;guide:GuidedCue;start:()=>void}){
  const {input,busy,armed,review}=guide
  const [open,show]=useState(false)
  const [permission,allow]=useState<{input:GuidedCue['input'];doc:Session}>()
  const granted=permission?.input===input&&permission.doc===doc
  useLayoutEffect(()=>{
    const expire=()=>allow(undefined)
    const hidden=()=>{if(document.hidden)expire()}
    window.addEventListener('pagehide',expire)
    document.addEventListener('visibilitychange',hidden)
    return ()=>{
      window.removeEventListener('pagehide',expire)
      document.removeEventListener('visibilitychange',hidden)
    }
  },[])
  const label=review?.cue===cue||cue.take?'Record another take':'Record this line'
  if(!open)return <button className="action secondary w-full" disabled={busy} onClick={()=>show(true)}>{label}</button>
  let plan:ReturnType<typeof guidedPlan>|undefined,issue=''
  try{plan=guidedPlan(doc,cue,guide)}catch(e){issue=e instanceof Error?e.message:'Check recording settings.'}
  return <fieldset className="w-full min-w-0 space-y-2 rounded border border-neutral-600 p-2">
    <legend>Record dialogue</legend>
    <p className="text-xs">Choose a line at least 250 ms long inside the existing song.</p>
    {cue.line&&<p className="[overflow-wrap:anywhere]">{cue.line.speaker} · {cue.line.language}</p>}
    <p className="max-h-24 overflow-auto whitespace-pre-wrap text-amber-100 [overflow-wrap:anywhere]">{cue.text}</p>
    <p>{clock(cue.from)} – {clock(cue.to)}</p>
    {plan?<div className="space-y-2 text-xs">
      <p className="[overflow-wrap:anywhere]">{input.deviceLabel||'Microphone'} · {inputName(input)} → New muted track · ADR take {plan.destination}</p>
      <p>Count-in · {plan.count?plan.count+(plan.count===1?' bar':' bars'):'Off'} · Lead-in · {rangeSeconds(plan.lead)} s</p>
      <p>Use headphones. Only this line records, dry, without input monitoring. Other takes and approvals stay in place. Backups and project sync include the new recording.</p>
      {armed&&<p className="text-amber-200">Starting clears the armed tracks and monitoring. Cancel to keep them.</p>}
      <label className="flex min-h-11 items-center gap-2 text-sm">
        <input type="checkbox" className="size-5 shrink-0" checked={granted} onChange={e=>allow(e.target.checked?{input,doc}:undefined)}/>
        I have permission to record this voice here.
      </label>
      <button className="action primary w-full" disabled={busy||!granted} onClick={()=>{allow(undefined);start()}}>Start dialogue recording</button>
    </div>:<p role="alert" className="text-amber-200">{issue}</p>}
    <button className="action secondary w-full" onClick={()=>{show(false);allow(undefined)}}>Cancel recording setup</button>
  </fieldset>
}

type OpenLine={source:DeliverySource;raw:string|null;marks:Marks}
function Delivery({doc,media,cue,clip,slot}:{
  doc:Session;media:Media;cue:Cue;clip:Clip;slot:{current:(()=>void)|undefined}
}){
  const [current,set]=useState<OpenLine>()
  const [rejected,pin]=useState<string>()
  const [failure,warn]=useState('')
  const [waiting,busy]=useState(false)
  const [index,choose]=useState(0)
  const history=useMemo(()=>new CommandManager(24),[doc,media,cue])
  const pending=useRef<AbortController|undefined>(undefined)
  useLayoutEffect(()=>{
    const stop=()=>{pending.current?.abort();pending.current=undefined;busy(false)}
    const hide=()=>{if(document.hidden)stop()}
    set(undefined);warn('');pin(undefined);choose(0)
    window.addEventListener('pagehide',stop)
    document.addEventListener('visibilitychange',hide)
    return ()=>{
      window.removeEventListener('pagehide',stop)
      document.removeEventListener('visibilitychange',hide)
      stop()
    }
  },[history])
  async function checked(change?:(verified:DeliverySource)=>void){
    if(pending.current||document.hidden)return
    const ctrl=pending.current=new AbortController()
    busy(true);warn('');pin(undefined)
    try{
      const source=await deliverySource(doc,cue,media,ctrl.signal)
      ctrl.signal.throwIfAborted()
      if(!change){
        const raw=localStorage.getItem(source.key)
        try{set({source,raw,marks:readMarks(source,raw)})}
        catch(error){
          if(raw!==null)pin(raw)
          throw error
        }
      }else if(source.fingerprint===current?.source.fingerprint)change(source)
      else{
        history.clear()
        set(undefined)
        warn('The recording changed. Review this source again.')
      }
    }catch(e){
      if(!ctrl.signal.aborted)warn(e instanceof Error?e.message:'Could not check this take on this device.')
    }finally{
      if(pending.current===ctrl){pending.current=undefined;busy(false)}
    }
  }
  function write(mark:WordMark|null){
    const prior=current
    if(!prior)return
    void checked(source=>{
      const marks=prior.marks.map((m,i)=>i===index?mark:m)
      const raw=serializeMarks(source,marks)
      if(prior.raw===raw)throw Error('This word already has those settings.')
      const next={source,marks,raw}
      const publish=(before:OpenLine,after:OpenLine)=>{
        replaceMarks(localStorage,source.key,before.raw,after.raw)
        set(after)
        choose(index)
      }
      publish(prior,next)
      history.push({type:'dialogue.word',description:'Edit word draft',timestamp:Date.now(),
        execute:()=>publish(prior,next),undo:()=>publish(next,prior)})
    })
  }
  function travel(redo:boolean){
    void checked(()=>{
      if(!(redo?history.redo():history.undo()))throw Error(history.getError()||'Cannot replay this draft.')
    })
  }
  function forget(){
    try{
      const key=lineKey(doc,cue)
      const raw=current?.raw??rejected
      if(raw===undefined)return
      if(!confirm('Forget this local word draft and its edit history? This cannot be undone.'))return
      replaceMarks(localStorage,key,raw,null)
      history.clear();set(undefined);warn('');pin(undefined);choose(0)
    }catch{warn('Could not remove this draft. Check storage and reopen the line.')}
  }
  return <fieldset className="w-full min-w-0 space-y-2 rounded border border-neutral-700 p-2" disabled={waiting}>
    <legend>Delivery draft</legend>
    {!current?<button className="choice" onClick={()=>void checked()}>Word timing &amp; pronunciation</button>:<>
      <p className="text-xs text-neutral-300">Manual marks for {cue.line?.speaker} · {cue.line?.language}. Enter seconds from the start of approved audio at {clock(current.source.from)}. Each save keeps a draft on this device only. It changes no audio or approvals.</p>
      {current.source.overlaps>0&&<p className="text-xs text-amber-200">Other cues overlap this line. Mark only the selected speaker. Preview plays the raw recording, including any background voices.</p>}
      <label className="block">Word to mark
        <select className={field+' truncate'} value={index} onChange={e=>{choose(+e.target.value);warn('')}}>
          {current.source.words.map((entry,i)=><option key={i} value={i}>
            {i+1} · {entry.word} · {current.marks[i]?rangeSeconds(current.marks[i]!.frame)+' s':'unmarked'}
          </option>)}
        </select>
      </label>
      <WordEdit key={index+'-'+history.getRevision()} entry={current} index={index} write={write} warn={warn}/>
      <div className="flex flex-wrap gap-1">
        <button className="action secondary grow" disabled={!history.canUndo()} onClick={()=>travel(false)}>Undo word edit</button>
        <button className="action secondary grow" disabled={!history.canRedo()} onClick={()=>travel(true)}>Redo word edit</button>
      </div>
      <p role="status">Marked {current.marks.filter(Boolean).length} / {current.marks.length} · Manual draft</p>
      {!waiting&&<WordReview {...{media,clip,cue,slot,current,index}}/>}
      <p className="text-xs">This device retains timing, spelling, phrase marks, IDs and a source fingerprint until forgotten. Use Local word drafts below to clear other lines and projects.</p>
    </>}
    {waiting&&<p role="status">Checking source audio…</p>}
    {failure&&<p role="alert" className="text-amber-200">{failure}</p>}
    {(current?.raw||rejected!==undefined)&&<button className="choice" onClick={forget}>Forget this word draft</button>}
  </fieldset>
}

function WordEdit({entry,index,write,warn}:{
  entry:OpenLine;index:number;write:(value:WordMark|null)=>void;warn:(message:string)=>void
}){
  const mark=entry.marks[index]
  const [seconds,time]=useState(mark?rangeSeconds(mark.frame):'')
  const [spelling,pronounce]=useState(mark?.spelling??'')
  const [phrase,split]=useState(mark?.phrase??false)
  return <div className="grid min-w-0 grid-cols-1 gap-2">
    <label>Word start (s)<input type="number" min={0} step="any" className={field} value={seconds} onChange={e=>time(e.target.value)}/></label>
    <label>Pronunciation spelling (optional)<input maxLength={120} className={field} value={spelling} onChange={e=>pronounce(e.target.value)}/></label>
    {index>0&&<label className="flex min-h-11 items-center gap-2">
      <input type="checkbox" className="size-5 shrink-0" checked={phrase} onChange={e=>split(e.target.checked)}/>Start a new phrase here
    </label>}
    <p className="text-xs">Only this occurrence changes. Save before choosing another word.</p>
    <button className="action primary" onClick={()=>{
      if(!seconds.trim())return warn('Enter a word start before saving.')
      write({frame:Math.round(Number(seconds)*RATE),spelling:spelling.trim(),phrase})
    }}>Save word on device</button>
    {mark&&<button className="action secondary" onClick={()=>write(null)}>Clear word mark</button>}
  </div>
}

function WordReview({media,clip,cue,slot,current,index}:{
  media:Media;clip:Clip;cue:Cue;slot:{current:(()=>void)|undefined};current:OpenLine;index:number
}){
  const {source,marks}=current
  const part=useMemo(()=>{
    const here=marks[index]
    if(!here)return
    const next=marks.slice(index+1).find(m=>m)
    return {...cue,from:source.from+here.frame,to:next?source.from+next.frame:source.to}
  },[cue,source,marks,index])
  const phrases=useMemo(()=>marks.every(Boolean)?deliveryPhrases(source,marks):[],[source,marks])
  return <>
    {part&&<TakeAudition {...{media,slot}} approved={clip} cue={part} excerpt="Hear from this mark to the next"/>}
    {!!phrases.length&&<ol className="space-y-1">
      {phrases.map((phrase,i)=><li className="rounded bg-neutral-950 p-2 [overflow-wrap:anywhere]" key={i}>
        <div className="text-xs text-zinc-400">Phrase {i+1} · {clock(phrase.start)} – {clock(phrase.end)}</div>
        <p>{phrase.text}</p>
        {phrase.spoken!==phrase.text&&<p className="text-sky-200">Read as · {phrase.spoken}</p>}
      </li>)}
    </ol>}
  </>
}

async function prepareBacking(session:Session,assets:Media,cue:Cue,clipId:string,signal:AbortSignal){
  const {doc,media:sources}=backingWindow(session,assets,cue)
  const cueId=cue.id
  const [wasm,media]=await Promise.all([loadMixer(signal),backingSources(sources,signal)])
  signal.throwIfAborted()
  const worker=new Worker(new URL('./dialogueBed.worker.ts',import.meta.url),{type:'module'})
  let cancel:(()=>void)|undefined
  let timer:number|undefined
  try{
    return await new Promise<BackingPreview>((resolve,reject)=>{
      const fail=()=>reject(Error('Could not prepare the backing. Check the project audio.'))
      cancel=()=>reject(signal.reason)
      signal.addEventListener('abort',cancel,{once:true})
      timer=window.setTimeout(fail,30000)
      worker.onerror=worker.onmessageerror=fail
      worker.onmessage=({data}:MessageEvent<BackingPreview|{error:string}>)=>{
        if('error' in data)reject(Error(data.error))
        else resolve(data)
      }
      worker.postMessage({wasm,doc,media,cueId,clipId} satisfies BackingJob)
    })
  }finally{
    worker.terminate()
    clearTimeout(timer)
    if(cancel)signal.removeEventListener('abort',cancel)
  }
}

function BackingReview({doc,media,cue,approved,slot}:{
  doc:Session;media:Media;cue:Cue;approved:Clip;slot:{current:(()=>void)|undefined}
}){
  const active=useRef<{player:ClipComparison;controller:AbortController;stop:()=>void;pair?:BackingPreview}|undefined>(undefined)
  const [status,show]=useState<'idle'|'loading'|'line'|'bed'>('idle')
  const [error,warn]=useState('')
  function stop(){
    const run=active.current
    if(!run)return
    active.current=undefined
    if(slot.current===run.stop)slot.current=undefined
    run.controller.abort()
    run.player.close()
    show('idle')
  }
  useLayoutEffect(()=>{
    const hidden=()=>{if(document.hidden)stop()}
    window.addEventListener('pagehide',stop)
    document.addEventListener('visibilitychange',hidden)
    warn('')
    return ()=>{
      window.removeEventListener('pagehide',stop)
      document.removeEventListener('visibilitychange',hidden)
      stop()
    }
  },[doc,media,cue,approved])
  async function listen(bed:boolean){
    if(document.hidden)return
    const previous=active.current
    if(previous){
      if(previous.pair&&previous.player.switchTo(bed?previous.pair.other:previous.pair.sound))show(bed?'bed':'line')
      return
    }
    if(bed)return
    slot.current?.()
    warn('')
    let player:ClipComparison|undefined
    try{
      player=new ClipComparison(()=>{
        if(player===active.current?.player){stop();warn('The output changed. Start the preview again.')}
      })
      const controller=new AbortController()
      active.current={controller,player,stop}
      slot.current=stop
      show('loading')
      const started=await player.beginPrepared(async()=>{
        const pair=await prepareBacking(doc,media,cue,approved.id,controller.signal)
        controller.signal.throwIfAborted()
        if(active.current?.controller===controller)active.current.pair=pair
        return pair
      },()=>{if(active.current?.player===player)stop()},'backing')
      if(active.current?.player!==player)return
      if(started)show('line')
      else stop()
    }catch(error){
      if(active.current?.player===player){
        stop()
        warn(error instanceof Error?error.message:'Could not play the backing.')
      }
    }
  }
  return <div className="my-2 grid min-w-0 grid-cols-1 gap-2 rounded border border-neutral-700 p-2">
    <p className="text-xs">Hear the approved voice dry over the current mix. This preview omits clips using that audio source. Other recordings and voices inside a mixed file remain audible. Both versions share the same reduced level.</p>
    <button className="choice" aria-pressed={status==='line'} disabled={status==='loading'} onClick={()=>void listen(false)}>Voice with backing</button>
    {status==='loading'&&<p role="status">Preparing the backing…</p>}
    {(status==='line'||status==='bed')&&<button className="choice" aria-pressed={status==='bed'} onClick={()=>void listen(true)}>Backing only</button>}
    {status!=='idle'&&<button className="choice" onClick={stop}>Stop backing preview</button>}
    {error&&<p role="alert" className="text-amber-200">{error}</p>}
  </div>
}
