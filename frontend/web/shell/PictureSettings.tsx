import {useLayoutEffect,useRef,useState} from 'react'
import {AudioLines} from 'lucide-react'
import {rangeSeconds} from '../stream/range'
import {RATE} from '../session'
import type {CommandManager} from '../../src/store/commands/CommandManager'
import {readStills,type CutStill} from './pictureStills'
import {pictureIdentity,rememberEdit,splitPicture} from './pictureSegments'
import {validSegments,type PictureSegment} from './pictureSync'
import {alignPicture,pictureStep,pictureGrids,linkMetadata,matches,pictureOffset,recall,remember,sourceTrim,validTrim,type PictureLink} from './pictureSync'

// Only replace a working reference after this device has read the new
// file's metadata. Never attach this temporary decoder to a media output.
async function checkReplacement(file:File,signal:AbortSignal){
  const video=document.createElement('video')
  const url=URL.createObjectURL(file)
  try{
    return await new Promise<number>((resolve,reject)=>{
      const fail=()=>reject(Error('Cannot read that video here. The previous link was kept.'))
      const timer=setTimeout(fail,12000)
      signal.addEventListener('abort',()=>{clearTimeout(timer);fail()},{once:true})
      video.onloadedmetadata=()=>{
        clearTimeout(timer)
        const length=Math.round(video.duration*RATE)
        if(video.videoWidth>0&&video.videoHeight>0&&Number.isSafeInteger(length)&&length>0) resolve(length)
        else fail()
      }
      video.onerror=()=>{clearTimeout(timer);fail()}
      video.preload='metadata'
      video.muted=true
      video.src=url
    })
  }finally{
    video.onloadedmetadata=video.onerror=null
    video.removeAttribute('src')
    video.load()
    URL.revokeObjectURL(url)
  }
}

const field='block h-11 w-full min-w-0 rounded bg-neutral-950 px-2'
export function PictureSettings({project,frame,link,set,close,history,selectedCount,moveGroup}:{
  selectedCount:number;moveGroup:(delta:number)=>Promise<void>
  history:CommandManager
  project:string;frame:number;link?:PictureLink;set:(link?:PictureLink)=>void;close:()=>void
}){
  const [hint,update]=useState(()=>recall(project))
  const [offset,write]=useState(()=>rangeSeconds(link?.at??hint?.at??frame))
  const [from,begin]=useState(()=>rangeSeconds(link?.trim?.from??0))
  const [to,end]=useState(()=>link?.trim?rangeSeconds(link.trim.to):undefined)
  const [grid,choose]=useState('24')
  const [groupShift,shiftGroup]=useState('')
  const [source,mark]=useState('')
  const [shift,adjust]=useState<{anchor:number;count:number}>()
  const [error,warn]=useState('')
  const [checking,check]=useState(false)
  const [percent,progress]=useState<number>()
  const pending=useRef<AbortController|undefined>(undefined)
  useLayoutEffect(()=>{
    const cancel=()=>pending.current?.abort()
    const hidden=()=>{if(document.hidden)cancel()}
    window.addEventListener('pagehide',cancel)
    document.addEventListener('visibilitychange',hidden)
    return ()=>{
      window.removeEventListener('pagehide',cancel)
      document.removeEventListener('visibilitychange',hidden)
      cancel()
    }
  },[])
  function persist(next?:PictureLink){
    try{
      if(hint&&link&&JSON.stringify(hint)!==JSON.stringify(linkMetadata(link))&&
        !confirm(next?'The saved picture differs from the open reference. Replace the saved link and edits?':
          'The saved picture differs from the open reference. Forget the saved link and edits?'))return false
      if(!remember(project,next,{expected:hint})){
        warn('The saved picture link changed. Close and reopen picture settings to review it.')
        return false
      }
      update(recall(project))
      warn('')
      return true
    }catch{warn('Could not update the device link. Check local storage permissions.');return false}
  }
  function apply(next:PictureLink){
    if(hint&&!persist(next))return
    if(link)rememberEdit(history,project,link,next,set)
    set(next)
    close()
  }
  async function load(file:File){
    if(pending.current)return
    if(!file.size||file.name.length>512||!/[.](mp4|mov|m4v|webm)$/i.test(file.name))
      return warn('Choose a local MP4, MOV, M4V or WebM video.')
    const previous=link?linkMetadata(link):hint
    const changed=previous&&!matches(file,previous)
    const compareCuts=previous?.segments&&file.size===previous.size
    const replace=()=>confirm('The file changed. Replace this device link, keep the saved picture start and clear any source trim or segments?')
    if(changed&&!compareCuts&&!replace())return
    const next:PictureLink={file,at:previous?.at??frame,...(!changed&&previous?.trim&&{trim:previous.trim})}
    if(!link&&!changed&&!previous?.segments)return apply(next)
    const ctl=pending.current=new AbortController()
    progress(undefined)
    check(true)
    warn('')
    try{
      const length=await checkReplacement(file,ctl.signal)
      if(ctl.signal.aborted)return
      if(next.trim&&!validTrim(next.trim,length))throw Error('Saved trim exceeds this file. Reset the source trim before replacing.')
      if(compareCuts&&previous?.segments){
        const fingerprint=await pictureIdentity(file,ctl.signal,progress)
        if(ctl.signal.aborted)return
        if(fingerprint===previous.fingerprint&&validSegments(previous.segments,length)){
          next.segments=previous.segments
          next.fingerprint=fingerprint
        }else if(!changed)throw Error('The video does not match these edits. Relink the original or forget this device link.')
        else if(!replace())return
      }
      if(!ctl.signal.aborted)apply({...next,length})
    }catch(e){
      if(!ctl.signal.aborted) warn(e instanceof Error?e.message:'Could not check the replacement.')
    }finally{
      pending.current=undefined
      check(false)
    }
  }
  async function commitCuts(rows:PictureSegment[]){
    if(!link?.length||pending.current)return
    const {file,length}=link
    if(!validSegments(rows,length))return warn('Check segment durations and remove any overlaps.')
    const ctl=pending.current=new AbortController()
    progress(undefined)
    check(true)
    warn('')
    try{
      const {at,trim}=rows[0]
      if(rows.length===1){
        apply({file,length,at,...(trim.from||trim.to!==length?{trim}:{})})
        return
      }
      const fingerprint=link.fingerprint??await pictureIdentity(file,ctl.signal,progress)
      if(!ctl.signal.aborted)apply({file,length,at,segments:rows,fingerprint})
    }catch(e){
      if(!ctl.signal.aborted)warn(e instanceof Error?e.message:'Could not verify the local video.')
    }finally{pending.current=undefined;check(false)}
  }
  function travel(redo:boolean){
    if(redo?history.redo():history.undo())close()
    else warn(history.getError()||'This picture edit is unavailable.')
  }
  function nudge(by:-1|1){
    try{
      const anchor=shift?.anchor??pictureOffset(offset)
      const count=(shift?.count??0)+by
      write(rangeSeconds(pictureStep(anchor,count,grid)))
      adjust({anchor,count})
      warn('')
    }catch(e){warn(e instanceof Error?e.message:'Check the picture start.')}
  }
  function align(length:number){
    try{
      const trim=sourceTrim(from,to??rangeSeconds(length),length)
      write(rangeSeconds(alignPicture(frame,source,length,trim)))
      adjust(undefined)
      warn('')
    }catch(e){warn(e instanceof Error?e.message:'Check the source time and trim.')}
  }
  function move(at?:number){
    if(!link)return
    try{
      const next={...link,at:at??pictureOffset(offset)}
      if(link.length){
        const trim=sourceTrim(from,to??rangeSeconds(link.length),link.length)
        if(trim)next.trim=trim
        else delete next.trim
      }
      apply(next)
    }catch(e){warn(e instanceof Error?e.message:'Check the start time and source trim.')}
  }
  const title=link?'Replace video file':hint?'Relink picture':'Link video at playhead'
  const picker=<label className="choice relative min-w-0"><AudioLines size={18}/> {title}
    <input className="absolute inset-0 h-full w-full opacity-0" aria-label={title} type="file" disabled={checking}
      accept="video/mp4,video/webm,video/quicktime,.m4v" onChange={e=>{
        const file=e.target.files?.[0]
        e.target.value=''
        if(file)void load(file)
      }}/>
  </label>
  return <div className="grid min-w-0 grid-cols-1 gap-2">
    {!link?<>{hint&&<p className="break-all px-2 text-sm">{hint.name} · {rangeSeconds(hint.at)} s · Select the file again.
      {hint.segments&&<> {hint.segments.length} saved segments.</>}
      {hint.trim&&<> Source {rangeSeconds(hint.trim.from)}–{rangeSeconds(hint.trim.to)} s.</>}</p>}
      {picker}
      {hint&&<button className="choice" disabled={checking} onClick={()=>persist()}>Forget picture link</button>}
    </>:<fieldset disabled={checking} className="grid min-w-0 grid-cols-1 gap-2 rounded border border-neutral-700 p-2">
      <legend>Muted reference picture</legend>
      {(history.canUndo()||history.canRedo())&&<div className="flex flex-wrap gap-2">
        <button className="action secondary grow" disabled={!history.canUndo()} onClick={()=>travel(false)}>Undo picture edit</button>
        <button className="action secondary grow" disabled={!history.canRedo()} onClick={()=>travel(true)}>Redo picture edit</button>
      </div>}
      {!!link.length&&<details>
        <summary className="min-h-11 cursor-pointer py-3">Move picture with selected clips ({selectedCount})</summary>
        {selectedCount?<div className="grid gap-2">
          <label>Shift by seconds
            <input className={field} type="number" step="any" value={groupShift} onChange={e=>shiftGroup(e.target.value)}/>
          </label>
          <p className="text-xs">Moves all applied picture cuts and selected clips together. Negative moves earlier. Use project Undo while this picture is linked. This starts a new picture edit history.</p>
          <button className="action secondary" disabled={!groupShift.trim()||!Math.round(Number(groupShift)*RATE)}
            onClick={()=>void moveGroup(Math.round(Number(groupShift)*RATE)).catch(e=>warn(e instanceof Error?e.message:'Check the shift.'))}>
            Move clips and picture
          </button>
        </div>:<p>Select one or more audio clips on the timeline first.</p>}
      </details>}
      {!link.segments&&<>
      <label>Picture start (s)
        <input className={field} type="number" step="any" value={offset} onChange={e=>{write(e.target.value);adjust(undefined)}}/>
      </label>
      <p className="text-xs">A negative start skips ahead from the source in point.</p>
      {!!link.length&&<details>
        <summary className="min-h-11 cursor-pointer">Source trim · {rangeSeconds(link.length)} s video</summary>
        <div className="grid grid-cols-2 gap-2">
          <label className="min-w-0">Source in (s)<input className={field} type="number" min="0" step="any" value={from} onChange={e=>begin(e.target.value)}/></label>
          <label className="min-w-0">Source out (s)<input className={field} type="number" min="0" step="any" value={to??rangeSeconds(link.length)} onChange={e=>end(e.target.value)}/></label>
        </div>
        <p className="mt-2 text-xs">The in point aligns with picture start. Playback holds at the edges. Setting the start also applies these trims. The file stays unchanged.</p>
        <button className="choice" onClick={()=>{begin('0');end(undefined);warn('')}}>Reset trim fields</button>
        <button className="choice" onClick={()=>move()}>Apply trim and start</button>
      </details>}
      {!!link.length&&<details>
        <summary className="min-h-11 cursor-pointer py-2">Align picture to audio</summary>
        <div className="grid min-w-0 grid-cols-1 gap-2">
          <p className="text-xs">Match a moment in the original video to the playhead at {rangeSeconds(frame)} s. The trim stays intact.</p>
          <label>Source time to align (s)
            <input className={field} type="number" min="0" step="any" value={source} onChange={e=>mark(e.target.value)}/>
          </label>
          <button className="choice" onClick={()=>align(link.length!)}>Align to playhead</button>
          <label>Timing grid (fps)
            <select className={field} value={grid} onChange={e=>{choose(e.target.value);adjust(undefined)}}>
              {pictureGrids.map(([rate])=><option key={rate}>{rate}</option>)}
            </select>
          </label>
          <div className="grid grid-cols-2 gap-2">
            <button className="choice" onClick={()=>nudge(-1)}>1 frame earlier</button>
            <button className="choice" onClick={()=>nudge(1)}>1 frame later</button>
          </div>
          <p className="text-xs">Choose the rate yourself. Steps shift timing, without identifying individual video frames. Set picture start to apply the new start and trim.</p>
          <p role="status">Draft start · {offset||'—'} s</p>
        </div>
      </details>}
      <button className="choice" onClick={()=>move()}>Set picture start</button>
      <button className="choice" onClick={()=>move(frame)}>Start picture at playhead</button>
      </>}
      {!!link.length&&<SegmentEditor disabled={checking} link={link} length={link.length} frame={frame} submit={rows=>void commitCuts(rows)}/>}
      <label className="flex min-h-11 items-center gap-2 text-sm">
        <input type="checkbox" checked={!!hint} onChange={e=>persist(e.target.checked?link:undefined)}/>
        Remember picture link on this device
      </label>
      <p className="text-xs">Saves filename, size, modified time, timing and edits here. Segment lists also save a local video fingerprint. Relink the file from Session options when reopening.</p>
      {picker}
    </fieldset>}
    {checking&&<div>
      <p role="status">Checking local video… {percent!==undefined&&percent+'%'}</p>
      <button className="choice" onClick={()=>pending.current?.abort()}>Cancel video check</button>
    </div>}
    <p className="px-2 text-xs text-zinc-400">Muted video stays out of projects, backups and exports.</p>
    {error&&<p role="alert" className="px-2 text-sm text-amber-300">{error}</p>}
  </div>
}

const fieldsFor=({at,trim}:PictureSegment)=>({
  at:rangeSeconds(at),from:rangeSeconds(trim.from),to:rangeSeconds(trim.to),
})
function SegmentEditor({link,length,frame,submit,disabled}:{
  disabled:boolean
  link:PictureLink;length:number;frame:number;submit:(rows:PictureSegment[])=>void
}){
  const [rows,edit]=useState(()=>(link.segments??[{at:link.at,trim:link.trim??{from:0,to:length}}]).map(fieldsFor))
  const [index,select]=useState(0)
  const [point,splitAt]=useState(rangeSeconds(frame))
  const [expanded,toggle]=useState(false)
  const [problem,warn]=useState('')
  function fieldAt(key:'at'|'from'|'to',title:string){
    return <label className="min-w-0">{title}
      <input className={field} type="number" step="any" value={rows[index][key]} onChange={e=>{
        const value=e.target.value
        edit(rows.map((row,i)=>i===index?{...row,[key]:value}:row))
        warn('')
      }}/>
    </label>
  }
  function commit(split=false){
    try{
      const segments=rows.map(row=>({at:pictureOffset(row.at),trim:sourceTrim(row.from,row.to,length)??{from:0,to:length}}))
      if(!validSegments(segments,length))throw Error('Keep segments in time order without overlapping.')
      if(!split){submit(segments);return}
      const next=splitPicture(segments,index,pictureOffset(point),length)
      edit(next.map(fieldsFor))
      select(index+1)
      warn('')
    }catch(e){warn(e instanceof Error?e.message:'Check these picture segments.')}
  }
  return <details className="min-w-0" onToggle={e=>toggle(e.currentTarget.open)}>
    <summary className="min-h-11 cursor-pointer py-2">Edit picture segments · {rows.length}</summary>
    <p className="text-xs">Starts from the applied picture. Add gaps by moving a segment later. Only this muted reference changes. Audio stays in place.</p>
    <label className="block min-w-0">Selected segment
      <select className="choice w-full" value={index} onChange={e=>select(Number(e.target.value))}>
        {rows.map((row,i)=><option key={i} value={i}>{i+1} · Start {row.at} s</option>)}
      </select>
    </label>
    {fieldAt('at','Segment start (s)')}
    <div className="mt-1 grid min-w-0 grid-cols-2 gap-2">
      {fieldAt('from','Segment in (s)')}
      {fieldAt('to','Segment out (s)')}
    </div>
    <label className="mt-2 block">Split at project time (s)
      <input className={field} type="number" step="any" value={point} onChange={e=>splitAt(e.target.value)}/>
    </label>
    <div className="my-2 flex flex-wrap gap-1">
      <button className="action secondary grow" disabled={rows.length>=32} onClick={()=>commit(true)}>Split segment</button>
      <button className="action secondary grow" disabled={rows.length===1} onClick={()=>{
        edit(rows.filter((_,i)=>i!==index));select(Math.max(0,index-1));warn('')
      }}>Remove segment</button>
    </div>
    {expanded&&!disabled&&<CutPreview file={link.file} length={length} row={rows[index]} point={point}/>}
    {problem&&<p role="alert" className="text-xs text-amber-300">{problem}</p>}
    <p className="text-xs">Up to 32 segments, no overlaps or speed changes. Checks the local video before saving cuts. Undo picture edits here until you relink or close the project.</p>
    <button className="choice" onClick={()=>commit()}>Apply picture segments</button>
  </details>
}


function CutPreview({file,length,row,point}:{
  file:File;length:number;row:ReturnType<typeof fieldsFor>;point:string
}){
  const pending=useRef<AbortController|undefined>(undefined)
  const [working,work]=useState(false)
  const [error,warn]=useState('')
  const [stills,show]=useState<CutStill[]>([])
  function release(){
    pending.current?.abort()
    pending.current=undefined
  }
  function reset(){
    release()
    show([])
    warn('')
    work(false)
  }
  useLayoutEffect(()=>{
    reset()
    const hidden=()=>{if(document.hidden)reset()}
    window.addEventListener('pagehide',reset)
    document.addEventListener('visibilitychange',hidden)
    return ()=>{
      release()
      window.removeEventListener('pagehide',reset)
      document.removeEventListener('visibilitychange',hidden)
    }
  },[file,length,row,point])
  async function preview(){
    if(pending.current||document.hidden)return
    warn('')
    work(true)
    const ctl=pending.current=new AbortController()
    try{
      const at=pictureOffset(row.at)
      const trim=sourceTrim(row.from,row.to,length)??{from:0,to:length}
      const split=point.trim()?pictureOffset(point):undefined
      const cuts=await readStills(file,{at,trim},length,split,ctl.signal)
      if(!ctl.signal.aborted)show(cuts)
    }catch(e){
      if(!ctl.signal.aborted)warn(e instanceof Error?e.message:'Could not preview these cuts.')
    }finally{
      if(pending.current===ctl){pending.current=undefined;work(false)}
    }
  }
  return <div className="my-2 grid min-w-0 grid-cols-1 gap-2">
    {working||stills.length>0
      ? <button className="choice" onClick={reset}>{working?'Cancel cut preview':'Hide cut preview'}</button>
      : <button className="choice" onClick={()=>void preview()}>Preview segment cuts</button>}
    {working&&<p className="text-xs" role="status">Reading local video…</p>}
    {error&&<p className="text-xs text-amber-300" role="alert">{error}</p>}
    {stills.length>0&&<>
      <p className="text-xs" role="status">Approximate browser images at source times. Split appears only inside the selected segment.</p>
      <div className="grid grid-cols-2 gap-2">
        {stills.map(({label,frame,image})=><figure key={label} className="min-w-0">
          <canvas width={image.width} height={image.height} className="w-full rounded bg-black"
            aria-label={label+' preview'} role="img" ref={el=>{el?.getContext('2d')?.putImageData(image,0,0)}}/>
          <figcaption className="break-words text-xs">{label} · {rangeSeconds(frame)} s</figcaption>
        </figure>)}
      </div>
    </>}
  </div>
}
