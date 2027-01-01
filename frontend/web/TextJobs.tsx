import {useEffect,useMemo,useRef,useState} from 'react'
import {aceModel,languages,modelName,type Language,openRequest,requestJob,reviewReply,verifySource,bindSource,linkedLanguageIssue,type Brief,type JobKind} from './textJob'
import {translationCue} from './translationCue'
import {validate} from './textJob'
import {deviceModel,nativeJob,renderPort,type DeviceVoice,type Pack} from './deviceRender'
import {keepAwake} from './live/input'
import {VoicePreview} from './shell/VoicePreview'
import {JobHistory} from './JobHistoryPanel'
import {assertReviewCurrent,reviseHistory,type Entry,type Envelope} from './jobHistory'
import {awaitTask} from './awaitTask'
import {jobAudio} from './jobAudio'
import {PreviewOutput} from './live/previewOutput'
import {jobPlacement,musicTarget,musicTempos,reviewTrim} from './jobPlacement'
import type {TimelineRange} from './stream/range'
import {clock,RATE,uid,type Session,type Sound} from './session'

const durations=[10,15,30,45,60]
const gap=(frames:number)=>frames<RATE/1000?frames+' fr':clock(frames)
const size=(bytes:number)=>Math.ceil(bytes/1024).toLocaleString()+' KiB'
type Result={brief:Brief;local?:string;text?:string;sound?:Sound;trimEnd?:number}
export function TextJobs({doc,frame,range,save,insert,done}:{
  range?:TimelineRange
  doc:Session;frame:number;save:(file:Blob,name:string)=>void|Promise<void>;insert:(result:Result)=>Promise<string>;done:(warning?:string)=>void
}){
  const [busy,working]=useState(false)
  const port=renderPort()
  const [pack,setPack]=useState<Pack|'unavailable'>()
  const [packCheck,recheckPack]=useState(0)
  const [local,status]=useState('')
  const picking=useRef(false)
  const feedback=useRef<HTMLParagraphElement>(null)
  const failure=useRef<HTMLParagraphElement>(null)
  const [mode,kind]=useState<JobKind>('speech')
  const [text,write]=useState('')
  const [original,restore]=useState<Brief>()
  const [seconds,duration]=useState(10)
  const [source,from]=useState<Language>('en')
  const [target,to]=useState<Language>('es')
  const [voice,speak]=useState<Language|''>('')
  const [voices,setVoices]=useState<DeviceVoice[]>()
  const [voiceName,selectVoice]=useState('')
  const [speed,setSpeed]=useState(1)
  const selectedVoice=voices?.find(v=>v.name===voiceName)
  useEffect(()=>{setVoices(undefined);selectVoice('')},[mode,voice])
  const [checked,check]=useState(false)
  const pair=mode==='translation'?{source,target}:mode==='speech'&&voice?{source:voice}:{}
  const options=Object.entries(languages).map(([key,name])=><option key={key} value={key}>{name}</option>)
  const [seed,seedValue]=useState('')
  const [code,setCode]=useState('')
  const [reveal,show]=useState(false)
  const [error,warn]=useState('')
  const [current,change]=useState<Envelope>()
  const [reply,review]=useState<Result&{previewGain?:number}>()
  useEffect(()=>{
    if(!port||busy)return
    const el=error?failure.current:reply?.local?feedback.current:null
    el?.focus({preventScroll:true})
    el?.scrollIntoView({block:'start'})
  },[busy,error,port,reply])
  const [reading,readingReply]=useState(false)
  // Each run owns this guard before JobHistory starts its IndexedDB read.
  // A pagehide followed by a quick resume must still retire the old read.
  const reader=useRef<AbortController|undefined>(undefined)
  const [revision,revise]=useState<string>()
  const [previewId]=useState(uid)
  const wording=revision??reply?.text
  const translation=useMemo(()=>{
    if(!reply?.text)return
    try{return {cue:translationCue(doc,reply.brief,wording??'',previewId).cue}}
    catch(error){return {issue:error instanceof Error?error.message:'Check the translated cue.'}}
  },[doc,reply,wording,previewId])
  const [playing,play]=useState(false)
  const preview=useRef<PreviewOutput|undefined>(undefined)
  const [cueId,pickCue]=useState('')
  const [override,setTempo]=useState('')
  const available=doc.cues?.filter(c=>c.from<=frame&&c.to>frame)??[]
  const cue=available.find(c=>c.id===cueId)??available[0]
  const linked=original?.cue
  const script=linked?doc.cues?.find(c=>c.id===linked.id):cue
  const tag=script?.line?.language.toLowerCase().split('-')[0]
  const cueLanguage=tag&&Object.hasOwn(languages,tag)?tag as Language:undefined
  const linkedIssue=original?.cue?linkedLanguageIssue(original,script):''
  // Position is a draft choice. Restored music jobs keep their saved frame
  // when editing settings, even if the playhead has moved since the request.
  const [position,place]=useState<{from:number;to?:number}>()
  const selection=range&&musicTarget(range)
  const begin=original?.start??(mode==='music'?position?.from:undefined)??frame
  const requested=jobPlacement(doc,begin,seconds*RATE,2)
  const localTempo=requested.tempo
  const [trimEnd,trim]=useState<number>()
  const full=reply?.sound?.[0].length??0
  const boundary=reply?.sound?reviewTrim(reply.brief,full,range):undefined
  const trimmed=boundary!==undefined && trimEnd===boundary
  const frames=trimmed&&reply?boundary-reply.brief.start:full
  const returned=reply?.sound&&jobPlacement(doc,reply.brief.start,frames,reply.sound.length)
  const baseTempo=Math.round(localTempo)
  const tempo=mode==='music'?(override&&/^\d+$/.test(override)?Number(override):baseTempo):Math.min(300,Math.max(20,baseTempo))
  const issue=mode!=='music'?'':seed!==''&&(!/^\d+$/.test(seed)||Number(seed)>2147483647)?
    'Use a whole seed from 0 to 2147483647, or leave it blank.':
    (override!==''&&!/^\d+$/.test(override))||!Number.isInteger(tempo)||tempo<20||tempo>300?'Use a whole request tempo from 20 to 300 BPM.':
    requested.outside?'Move the playhead earlier or shorten this request to fit the project.':''
  const player=useRef<AudioBufferSourceNode|undefined>(undefined)
  function release(){
    const node=player.current
    player.current=undefined
    if(node){
      node.onended=null
      node.disconnect()
      try{node.stop()}catch{/* The source may never have started. */}
    }
    preview.current?.close(!!node)
    preview.current=undefined
  }
  function stop(){release();play(false)}
  useEffect(()=>{
    if(!port||mode!=='music')return
    const controller=new AbortController()
    setPack(undefined)
    function checkVisible(){
      if(document.hidden||!port)return
      document.removeEventListener('visibilitychange',checkVisible)
      nativeJob(port,'status',{},controller.signal).then(data=>{
        if(!controller.signal.aborted)setPack(data.pack)
      }).catch(()=>{if(!controller.signal.aborted)setPack('unavailable')})
    }
    document.addEventListener('visibilitychange',checkVisible)
    checkVisible()
    return ()=>{
      document.removeEventListener('visibilitychange',checkVisible)
      controller.abort()
    }
  },[port,mode,packCheck])
  useEffect(()=>{
    const leave=()=>{if(!picking.current)reader.current?.abort();show(false);stop()}
    const hide=()=>{if(document.hidden)leave()}
    document.addEventListener('visibilitychange',hide)
    window.addEventListener('pagehide',leave)
    return ()=>{
      document.removeEventListener('visibilitychange',hide)
      window.removeEventListener('pagehide',leave)
      reader.current?.abort()
      release()
    }
  },[])
  async function run(task:(signal:AbortSignal)=>Promise<void>,local=false){
    stop()
    warn('')
    working(true)
    reader.current=new AbortController()
    try{await task(reader.current.signal)}
    catch(e){
      if (local && reader.current.signal.aborted) warn('Local render cancelled. No track was added.')
      else warn(e instanceof Error&&!(e instanceof DOMException)?e.message:
        local?'Local render failed. Check device storage and try again.':'Check the file and one-time code.')
    }
    finally{reader.current?.abort();reader.current=undefined;working(false);status('');picking.current=false}
  }
  function clear(){
    stop()
    trim(undefined)
    check(false)
    revise(undefined)
    review(undefined)
    change(undefined)
    restore(undefined)
  }
  function language(next:Pick<Brief,'source'|'target'>){
    clear()
    if(original?.cue){
      const linked={...original}
      delete linked.source
      delete linked.target
      restore({...linked,...next})
    }
  }
  async function updateModels(action:'install'|'remove'){
    if(!port)return
    if(action==='install'){
      picking.current=true
      status('Choose all three files. Keep Studio open while it verifies them.')
    }
    try {
      const result=await nativeJob(port,action,{},readSignal())
      setPack(result.installed?'installed':result.pack)
    } catch(error) {
      // A verified file can move successfully before a later file fails.
      // Refresh after returning from Files, even on a cancelled selection.
      setPack(undefined)
      recheckPack(n=>n+1)
      throw error
    }
  }
  function draftBrief():Brief{
    return original??{kind:mode,project:doc.id,start:begin,text:text.trim(),seconds,tempo,...pair,
      ...(mode==='music' && seed!=='' && {seed:Number(seed)})}
  }
  function resetLocalReview(){
    stop()
    warn('')
    if(reply?.local){check(false);trim(undefined);review(undefined)}
  }
  async function loadVoices(){
    if(!port)return
    resetLocalReview()
    selectVoice('')
    setVoices(undefined)
    status('Looking for installed Android voices…')
    const {voices}=await nativeJob(port,'voices',{language:voice},readSignal())
    setVoices(voices)
    if(voices?.length===1)selectVoice(voices[0].name)
  }
  async function renderHere(){
    if(!port||issue||linkedIssue||mode==='translation')return
    if(mode==='speech'&&!selectedVoice)return
    const signal=readSignal('Local render cancelled. No track was added.')
    status('Preparing local render…')
    const brief={...await awaitTask(bindSource(draftBrief(),doc),signal)}
    if(mode==='music'&&brief.seed===undefined)brief.seed=crypto.getRandomValues(new Uint32Array(1))[0]>>>1
    validate(brief)
    signal.throwIfAborted()
    keepAwake(signal)
    const speech=mode==='speech'?selectedVoice:undefined
    status(speech?'Rendering speech with Android. Keep Studio visible.':
      'Generating on this device. Keep Studio visible. This can take several minutes.')
    const {audio}=speech
      ?await nativeJob(port,'speech',{...speech,text:brief.text,language:voice,speed},signal)
      :await nativeJob(port,'music',{text:brief.text,seconds:brief.seconds,tempo:brief.tempo,seed:brief.seed},signal)
    if(!audio)throw Error('No audio was returned.')
    const result=await jobAudio(audio,signal)
    signal.throwIfAborted()
    clear()
    restoreFields(brief)
    review({brief,...result,local:speech?`Android · ${speech.tag} · ${speech.name} · ${speed}×`:deviceModel})
  }
  async function send(){
    if(issue)throw Error(issue)
    if(code&&!confirm('Replace this one-time code? Save it separately to open the previous reply.')) return
    const draft=draftBrief()
    const check=()=>readSignal('Request cancelled. Keep Studio visible while preparing a file.')
    check()
    const brief=await bindSource(draft,doc)
    check()
    const {file,code:next}=await requestJob(brief)
    check()
    // A native destination picker may hide the page after handoff.
    await save(file,'studio-'+mode+'.osjob')
    change({file,brief,stage:'request'})
    setCode(next)
    show(false)
    review(undefined)
  }
  function restoreFields(brief:Brief){
    if(brief.kind==='translation'){from(brief.source??'en');to(brief.target??'es')}
    if(brief.kind==='speech')speak(brief.source??'')
    if(brief.cue)pickCue(brief.cue.id)
    place(brief.kind==='music'?(position?.from===brief.start?position:{from:brief.start}):undefined)
    setTempo(brief.kind==='music'?String(brief.tempo):'')
    kind(brief.kind);write(brief.text);duration(brief.seconds);seedValue(String(brief.seed??''));restore(brief)
  }
  function readSignal(message='Import cancelled. Reopen the file to review it.'){
    if(!reader.current||reader.current.signal.aborted||document.hidden)throw Error(message)
    return reader.current.signal
  }
  async function reopen(file:Blob,entry?:Entry){
    const signal=readSignal()
    clear()
    const brief=await openRequest(file,code.trim(),signal)
    signal.throwIfAborted()
    await verifySource(brief,doc)
    readSignal()
    restoreFields(brief)
    change({file,brief,stage:'request',entry})
  }
  async function load(file:Blob,entry?:Entry){
    const signal=readSignal()
    clear()
    readingReply(true)
    try{
      const result=await reviewReply(file,code.trim(),doc.id,signal)
      signal.throwIfAborted()
      await verifySource(result.brief,doc)
      signal.throwIfAborted()
      const payload=result.audio?await jobAudio(result.audio,signal):{text:result.text}
      signal.throwIfAborted()
      review({brief:result.brief,...payload})
      restoreFields(result.brief)
      change({file,brief:result.brief,stage:'candidate',entry})
    }catch(error){
      if(signal.aborted)throw Error('Reply import cancelled. No track or cue was added.')
      throw error
    }finally{readingReply(false)}
  }
  async function accept(result:Result){
    if(result.brief.kind!=='music'&&!checked)throw Error('Review the language and timing first.')
    if(returned?.issue)throw Error(returned.issue)
    if(translation?.issue)throw Error(translation.issue)
    const signal=readSignal()
    if(current?.entry)await assertReviewCurrent(current.entry)
    if(signal.aborted||reader.current?.signal!==signal||document.hidden)
      throw Error('Insertion cancelled. Review the reply again before adding it.')
    const proposed=translation?.cue?{...result,text:translation.cue.text}:result
    const reference=await insert(trimmed?{...proposed,trimEnd}:proposed)
    if(current?.entry){
      try{await reviseHistory(current.entry,'accepted',reference)}
      catch{return done('Inserted. The local job history could not be updated.')}
    }
    done()
  }
  async function listen(sound:Sound,previewGain:number){
    const output=preview.current=new PreviewOutput(stop)
    try{
      play(true)
      const context=await output.resume()
      if(!context||preview.current!==output) return
      const buffer=context.createBuffer(sound.length,frames,RATE)
      sound.forEach((channel,i)=>buffer.getChannelData(i).set(channel.subarray(0,frames)))
      const node=context.createBufferSource(),gain=context.createGain()
      gain.gain.value=previewGain
      player.current=node
      node.buffer=buffer
      node.connect(gain).connect(context.destination)
      node.onended=()=>{if(preview.current===output) stop()}
      if(output.active()) node.start()
    }catch{if(preview.current===output){stop();warn('Audio preview unavailable.')}}
  }
  const field='mt-1 block min-h-11 w-full min-w-0 rounded border border-neutral-600 bg-neutral-950 px-2 select-text'
  return <><fieldset className="grid min-w-0 grid-cols-1 gap-3 text-sm [&>*]:min-w-0" data-saving={busy} disabled={busy}>
    {!port&&<p>Optional offline desktop handoff. The encrypted request includes text, project ID, start time, job settings and the selected cue ID and end time if linked. Named lines include a speaker and language fingerprint for review. Use the current desktop helper for these lines. No upload. Use your own trusted computer.</p>}
    <select className={field} aria-label={port?"Render task":"Desktop task"} value={mode} onChange={e=>{clear();place(undefined);kind(e.target.value as JobKind)}}>
      <option value="speech">{port?'Speech · Android or Mac':'Speech · Mac system voice'}</option>
      <option value="translation">Translation · offline models</option>
      <option value="music">{port?'Instrumental · ACE-Step':'Instrumental · desktop ACE-Step'}</option>
    </select>
    {mode==='speech'&&<label>Voice language
      <select className={field} value={voice} onChange={e=>{const lang=e.target.value as Language|'';language(lang?{source:lang}:{});speak(lang)}}>
        <option value="">{port?'All Android voices · Mac default':'Mac system default'}</option>{options}
      </select>
      {!port&&<span className="text-xs">Only a matching installed Mac voice can render a selected language.</span>}
    </label>}
    {mode==='translation'&&<>
      <label>Source language
        <select className={field} value={source} onChange={e=>{const lang=e.target.value as Language;language({source:lang,target});from(lang)}}>{options}</select>
      </label>
      <label>Target language
        <select className={field} value={target} onChange={e=>{const lang=e.target.value as Language;language({source,target:lang});to(lang)}}>{options}</select>
      </label>
      <p role="status">{source===target?'Choose a different target.':source==='en'&&target==='es'
        ?'Requires OPUS at OPENSTUDIO_TRANSLATION_ROOT.'
        :'Requires M2M100 418M at OPENSTUDIO_M2M100_ROOT and its local tokenizer.'} Split long lines into shorter phrases.</p>
      <p className="text-xs">Use Python 3.12 or newer for the desktop translation helper. M2M100 uses the bundled Windows tokenizer or SentencePiece 0.2.1 on Mac and Linux.</p>
    </>}
    {mode==='music'&&<>
    {(selection || position) && <div className="space-y-2 rounded border border-neutral-700 p-2">
      {selection && <>
        <p>{range?.mode==='loop'?'Loop':range?.mode==='punch'?'Punch':'Selection'} · {clock(selection.from)} – {clock(selection.to)}</p>
        {selection.issue?<p className="text-xs text-amber-200">{selection.issue}</p>:<>
          <button className="action secondary w-full" onClick={()=>{
            clear()
            place({from:selection.from,to:selection.to})
            duration(selection.seconds)
            setTempo('')
          }}>Use selection · {selection.seconds} s</button>
          <p className="text-xs">Start at the selection and use its project tempo. Duration rounds up to whole seconds, at least 10 s. The return adds a track without trimming.</p>
        </>}
      </>}
      {position && <button className="action secondary w-full" onClick={()=>{clear();place(undefined);setTempo('')}}>Use playhead · {clock(frame)}</button>}
      {position?.to!==undefined && requested.end!==position.to &&
        <p className="text-xs text-amber-200">Request ends {gap(Math.abs(requested.end-position.to))} {requested.end>position.to?'after':'before'} the selection.</p>}
    </div>}
    <label>Duration · {original?.tempo??tempo} BPM
      <select className={field} value={seconds} onChange={e=>{clear();duration(+e.target.value)}}>
        {!durations.includes(seconds)&&<option value={seconds}>{seconds} seconds</option>}
        {durations.map(n=><option key={n} value={n}>{n} seconds</option>)}
      </select>
    </label>
    <label>Request tempo · BPM
      <input className={field} type="text" inputMode="numeric" maxLength={4} value={override}
        placeholder={'Project · '+Math.round(localTempo)} onChange={e=>{clear();setTempo(e.target.value)}}/>
    </label>
    <div className="flex flex-wrap gap-2">
      {musicTempos(localTempo).map(({name,bpm,allowed})=><button key={name} disabled={!allowed}
        className="action secondary grow" onClick={()=>{clear();setTempo(String(bpm))}}>{name} · {bpm} BPM</button>)}
    </div>
    <p className="text-xs">Project at start · {localTempo} BPM · {requested.meter}. This request uses one whole BPM. Meter is not sent. The project clock stays unchanged.
      {requested.tempoChange&&' There are tempo changes in this range.'}
      {requested.meterChange&&' The time signature changes in this range.'}</p>
    <label>Seed · optional
      <input type="text" inputMode="numeric" className={field} value={seed} maxLength={10} placeholder="Random"
        onChange={e=>{clear();seedValue(e.target.value)}}/>
    </label>
    <button className="action secondary" onClick={()=>{
      clear()
      seedValue(String(crypto.getRandomValues(new Uint32Array(1))[0]>>>1))
    }}>Pick repeatable seed</button>
    <button className="action secondary" disabled={!seed} onClick={()=>{clear();seedValue('')}}>Clear seed</button>
    {issue?<p role="alert" className="text-amber-200">{issue}</p>:<p>Requested range · {clock(begin)} – {clock(requested.end)}<br/>Estimated audio · {size(requested.bytes)} at 48 kHz stereo, 32-bit float</p>}
    {!issue&&!returned&&requested.issue&&<p role="status">{requested.issue} You can still save the request.</p>}
    <p className="text-xs text-neutral-300">Instrumental only. This helper receives no lyrics, audio, key, chords or time signature. The request carries the description and fixed settings.</p>
    <p className="text-xs text-neutral-300">{aceModel} runs only on your chosen desktop with the local model and runtime installed. A seed helps repeat settings. Output can still vary by device and runtime. Stop with Ctrl+C on the desktop.</p>
    </>}
    <label>{mode==='music'?'Original instrumental description':port&&mode==='speech'?'Text to speak':'Text for desktop'}
      <textarea maxLength={600} className={field+' py-2'} value={text} onChange={e=>{clear();write(e.target.value)}}/>
    </label>
    {mode!=='music'&&available.length>1&&<label>Cue at playhead
      <select className={field+' truncate'} value={cue.id} onChange={e=>{if(original?.cue){clear();write('')}pickCue(e.target.value)}}>
        {available.map((c,i)=><option key={c.id} value={c.id}>{i+1} · {c.line?.speaker} {c.line?.language} {c.text.slice(0,48)}</option>)}
      </select>
    </label>}
    {mode!=='music'&&script?.line&&<p className="my-2 break-words">
      {script.line.speaker} · Script language {script.line.language}
      {cueLanguage&&cueLanguage!==(mode==='speech'?voice:source)&&
        <button className="choice" onClick={()=>{
          if(mode==='speech'){language({source:cueLanguage});speak(cueLanguage)}
          else{language({source:cueLanguage,target});from(cueLanguage)}
        }}>Use {languages[cueLanguage]} for {mode==='speech'?'voice':'source'}</button>}
    </p>}
    {mode!=='music'&&cue&&<button className="action secondary" disabled={cue.text.length>600} onClick={()=>{
      clear()
      write(cue.text)
      restore({kind:mode,project:doc.id,start:cue.from,cue:{id:cue.id,to:cue.to},text:cue.text,seconds,tempo,...pair})
    }}>Use cue at playhead</button>}
    {port&&mode==='speech'&&<>
      <p>Your Android speech engine receives this text. Use an engine you trust. Only installed voices marked for offline use appear here.</p>
      <button className="action secondary" onClick={()=>void run(loadVoices)}>{voices?'Reload Android voices':'Load Android voices'}</button>
      {voices?.length===0&&<p role="status">No offline voices found for this selection. Try another language or install voice data in Android text-to-speech settings.</p>}
      {voices&&voices.length>0&&<>
        <label>Device voice
          <select className={field+' truncate'} value={voiceName} onChange={e=>{resetLocalReview();selectVoice(e.target.value)}}>
            <option value="">Choose a voice</option>
            {voices.map(v=><option value={v.name} key={v.name}>{v.tag} · {v.name}</option>)}
          </select>
        </label>
        {selectedVoice&&<p className="text-xs [overflow-wrap:anywhere]">{selectedVoice.tag} · {selectedVoice.name}<br/>Default engine · {selectedVoice.engine}</p>}
        <label>Speech speed
          <select className={field} value={speed} onChange={e=>{resetLocalReview();setSpeed(Number(e.target.value))}}>
            {[.5,.75,.9,1,1.1,1.25,1.5,2].map(n=><option key={n} value={n}>{n}×{n===1?' · Normal':''}</option>)}
          </select>
        </label>
        <button className="action primary" disabled={!selectedVoice||!text.trim()||!!linkedIssue}
          onClick={()=>void run(renderHere,true)}>Render speech on device</button>
      </>}
    </>}
    {mode!=='music' && !(port&&mode==='speech') && <VoicePreview key={mode} busy={busy || playing} translated={mode==='translation' && !!reply?.text && revision===undefined}
      text={mode==='translation' && reply?.text ? translation?.cue?.text??'' : text}
      language={mode==='speech'?voice||undefined:reply?.text?target:source}/>}
    {port&&mode==='music'&&<>
      {!pack?<p role="status">Checking model files…</p>:pack==='unavailable'?
        <button className="action secondary" onClick={()=>recheckPack(n=>n+1)}>Retry model check</button>:
        pack==='unsupported'||pack==='inactive'?<p>Local music requires an Android 9+ arm64 build with the ACE-Step engine. Desktop handoff remains available.</p>:<>
        <p>{deviceModel} · {pack==='installed'?'Model files present. Verified before every render.':'Select all three GGUF files together. Keep 3 GB free for a private copy.'}</p>
        {pack==='installed'&&<button className="action primary" disabled={!text.trim()||!!issue} onClick={()=>void run(renderHere,true)}>Generate on this device</button>}
        <details open={pack==='missing'||pack==='partial'}>
          <summary className="min-h-11 cursor-pointer py-3">Install or replace local model files</summary>
          <p className="break-all">Serveurperso/ACE-Step-1.5-GGUF · 2.57 GB</p>
          <ul className="break-all py-2">{['vae-BF16.gguf','Qwen3-Embedding-0.6B-Q8_0.gguf','acestep-v15-turbo-Q4_K_M.gguf'].map(name=><li key={name}>{name}</li>)}</ul>
          <button className="action secondary" onClick={()=>void run(()=>updateModels('install'))}>Select three model files</button>
        </details>
      </>}
      {pack==='partial'&&<p>Model installation is incomplete. Replace or remove the remaining files.</p>}
      {(pack==='installed'||pack==='partial'||pack==='inactive')&&<button className="action secondary" onClick={()=>void run(()=>updateModels('remove'))}>Remove model files</button>}
    </>}
    {original && !reply?.local && <p role="status">{original.cue?'Linked cue':current?'Saved request':'Current settings'} · {clock(original.start)} · {original.tempo} BPM. {original.cue?'Changing the language keeps this link. Editing the source text detaches it.':original.kind==='music'?'Editing settings keeps the saved start until you choose another position.':'Editing settings starts a new request at the playhead.'}</p>}
    {linkedIssue&&<p role="alert" className="text-amber-300">{linkedIssue}</p>}
    {port&&<p>Optional desktop handoff includes your text, project ID, timing and any linked cue. No automatic upload.{mode==='speech'&&' Android voice and speed stay on this device.'}</p>}
    <button className="action primary" disabled={!text.trim()||!!issue||!!linkedIssue||(mode==='translation'&&source===target)} onClick={()=>void run(send)}>Save encrypted request</button>
    <p>Save the code separately before closing. It is never stored here. Transfer the file and code separately. On Mac Debug, use Project Manager → Local jobs to review the request and save the encrypted reply. Import it here with the same code. The terminal helper is also available.</p>
    <code className="min-w-0 [overflow-wrap:anywhere] select-text">node tools/platform/render-text.mjs {mode} studio-{mode}.osjob reply.osjob</code>
    <label>Job code<input className={field} type={reveal?'text':'password'} autoComplete="off" spellCheck={false} value={code}
      onChange={e=>{clear();setCode(e.target.value)}}/></label>
    <button className="action secondary" onClick={()=>show(!reveal)}>{reveal?'Hide code':'Show code'}</button>
    <label className="choice relative">Reopen saved request
      <input aria-label="Reopen saved request" type="file" className="absolute inset-0 h-full w-full opacity-0"
        accept=".osjob,application/octet-stream" disabled={!code.trim()} onChange={e=>{
          const file=e.target.files?.[0];e.target.value=''
          if(file)void run(()=>reopen(file))
        }}/>
    </label>
    <label className="choice relative">Review encrypted reply
      <input aria-label="Review encrypted reply" type="file" className="absolute inset-0 h-full w-full opacity-0"
        accept=".osjob,application/octet-stream" disabled={!code.trim()} onChange={e=>{
          const file=e.target.files?.[0];e.target.value=''
          if(file)void run(()=>load(file))
        }}/>
    </label>
    {reply&&<>
      {reply.local&&<p ref={feedback} role="status" tabIndex={-1}>Local render ready. Preview it and insert it before closing to keep it.</p>}
      {!reply.text&&<p className="[overflow-wrap:anywhere]">{reply.brief.kind} · {clock(reply.brief.start)} · {reply.brief.text}</p>}
      {reply.brief.kind==='music'&&<p>{reply.local??aceModel} request · {reply.brief.seconds} s · {reply.brief.tempo} BPM · Seed {reply.brief.seed??'random'}</p>}
      {reply.brief.kind==='music'&&reply.sound&&<p>Returned audio · {(reply.sound[0].length/RATE).toFixed(2)} s. {trimmed?'The full source stays available in Clip properties.':'Insert uses its actual duration.'}</p>}
      {boundary!==undefined&&<>
        {reply.brief.kind==='speech'&&<p className="text-amber-200">
          The recording extends {gap(full+reply.brief.start-boundary)} beyond the cue. Trimming can cut off words. The full source stays available in Clip properties.
        </p>}
        <label className="flex min-h-11 items-center gap-2">
          <input type="checkbox" checked={trimmed} onChange={e=>{stop();check(false);trim(e.target.checked?boundary:undefined)}}/>
          Trim clip to {reply.brief.kind==='speech'?'cue':'selection'} end · {clock(boundary)}
        </label>
      </>}
      {returned&&<p>Insertion · {clock(reply.brief.start)} – {clock(returned.end)} · {size(full*(reply.sound?.length??0)*Float32Array.BYTES_PER_ELEMENT)} decoded
        {returned.tempoChange&&' · Crosses a tempo change'}
        {returned.meterChange&&' · Crosses a time signature change'}</p>}
      {!trimmed && position?.to!==undefined && returned && returned.end!==position.to && <p className="text-amber-200">Returned audio ends {gap(Math.abs(returned.end-position.to))} {returned.end>position.to?'after':'before'} the selection. No trimming.</p>}
      {returned?.issue&&<p role="alert" className="text-amber-200">{returned.issue} Preview is still available.</p>}
      {reply.text&&<>
        <div className="grid min-w-0 gap-2 sm:grid-cols-2">
          <div className="min-w-0 rounded border border-neutral-700 p-2">
            Original · {languages[reply.brief.source??'en']}
            <p dir="auto" className="whitespace-pre-wrap [overflow-wrap:anywhere]">{reply.brief.text}</p>
          </div>
          <div className="min-w-0 rounded border border-sky-900 p-2">
            Translation · {languages[reply.brief.target??'es']}
            <p dir="auto" className="text-sky-200 [overflow-wrap:anywhere]">{reply.text}</p>
          </div>
        </div>
        {revision===undefined?
          <button className="action secondary" onClick={()=>{check(false);revise(reply.text)}}>Edit translated cue</button>:
          <>
            <label>Translated wording
              <textarea className={field+' py-2'} dir="auto" rows={3} maxLength={2001} value={revision}
                onChange={e=>{check(false);revise(e.target.value)}}/>
            </label>
            <p className="text-xs">{revision.length} / 2,000 · Preview and insert use this wording. The encrypted reply stays unchanged.</p>
            <button className="action secondary" onClick={()=>{check(false);revise(undefined)}}>Use returned wording</button>
          </>}
        {translation?.issue&&<p role="alert" className="text-amber-200">{translation.issue}</p>}
        {translation?.cue&&!linked&&<p>Separate cue · {clock(translation.cue.from)} to {clock(translation.cue.to)}. Uses the saved start without matching other lines.</p>}
        {linked&&<p className="[overflow-wrap:anywhere]">Adds a separate cue{script?.line&&<> for <bdi>{script.line.speaker}</bdi> · {reply.brief.target??'es'}</>}. Original wording, timing and take approvals stay unchanged.</p>}
      </>}
      {reply.previewGain!==undefined&&reply.previewGain<.4&&<p className="text-amber-200">
        High peaks. Preview volume is reduced. Insertion keeps the original level, which could clip. Lower the track before playback.
      </p>}
      {reply.sound&&<button className="action secondary" onClick={()=>playing?stop():void listen(reply.sound!,reply.previewGain!)}>
        {playing?'Stop preview':trimmed?'Preview trimmed clip':'Preview returned audio'}</button>}
      {reply.brief.kind!=='music'&&<>
        <p className="[overflow-wrap:anywhere]">{reply.local??modelName(reply.brief)} · {clock(reply.brief.start)}{reply.brief.cue&&<> to {clock(reply.brief.cue.to)}</>}</p>
        {reply.sound&&<p>Audio · {(reply.sound[0].length/RATE).toFixed(2)} s
          {trimmed?' · Trimmed to the linked cue for preview and insertion.':' · Insert the full recording.'}</p>}
        <label className="flex min-h-11 items-center gap-2">
          <input type="checkbox" disabled={!!translation?.issue} checked={checked} onChange={e=>check(e.target.checked)}/>I reviewed the language and timing
        </label>
      </>}
      <button className="action primary" disabled={!!returned?.issue||!!translation?.issue||current?.entry?.stage==='rejected'||(reply.brief.kind!=='music'&&!checked)} onClick={()=>void run(()=>accept(reply))}>
        {current?.entry?.stage==='accepted'?'Insert another copy':reply.text?'Add translated cue':'Insert on new track'}</button>
    </>}
    <JobHistory doc={doc} ready={!!code.trim()} current={current} run={run}
      change={entry=>entry?change(entry):clear()} open={(file,entry)=>entry.stage==='request'?reopen(file,entry):load(file,entry)}/>
    {error&&<p ref={failure} tabIndex={-1} role="alert" className="text-amber-300">{error}</p>}
  </fieldset>
  {local&&<div className="sticky bottom-0 z-10 grid gap-1 bg-neutral-950 p-2 text-sm">
    <span role="status">{local}</span>
    <button className="action secondary" onClick={()=>reader.current?.abort()}>Cancel local render</button>
  </div>}
  {reading&&<div className="sticky bottom-0 z-10 grid gap-1 bg-neutral-950 p-2 text-sm">
    <span role="status">Checking reply on this device…</span>
    <button className="action secondary" onClick={()=>reader.current?.abort()}>Cancel reply import</button>
  </div>}</>
}
