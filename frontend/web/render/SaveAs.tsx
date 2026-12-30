import {useEffect,useLayoutEffect,useRef,useState} from 'react'
import {Share2,Download} from 'lucide-react'
import {android,androidExport} from '../android'
import type {Host} from '../host'
import type {Snapshot} from '../library'
import type {Track} from '../session'
import {CodecUnavailable,availableCompression,prepareCompression,compressMix,coverArt,coverPng} from './shareMedia'
import {pictureTimeline,picturePackage} from './picturePackage'
import type {PictureLink} from '../shell/pictureSync'
import {end} from '../session'
import {InspectFile} from './InspectFile'
import {isolatedTrack} from '../shell/trackActions'

function shareable(file:File) {
  if(android) return !file.name.endsWith('.zip')
  try { return typeof navigator.share==='function' && !!navigator.canShare?.({files:[file]}) }
  catch { return false }
}

const formats={wav:'Audio · WAV',flac:'Audio · FLAC',aiff:'Audio · AIFF',m4a:'Audio · M4A',mp4:'Cover video · MP4',png:'Cover image · PNG',zip:'Picture handoff · ZIP',audioZip:'MP3 / Ogg handoff · ZIP'}
export function SaveAs({host,state,track,save,picture}:{host:Host;picture?:PictureLink;state:Snapshot;track?:Track;save:(blob:Blob,name:string)=>void|Promise<void>}){
  const job=useRef<AbortController|null>(null)
  const [busy,wait]=useState(false)
  const [progress,report]=useState(0)
  const [error,warn]=useState('')
  const [file,show]=useState<File>()
  const [notice,notify]=useState('')
  const [sending,send]=useState(false)
  const controls=useRef<HTMLFieldSetElement>(null)
  const keyboard=useRef<keyof typeof formats|'save'|'share'|null>(null)
  useLayoutEffect(()=>{
    const container=controls.current,source=keyboard.current
    if(!container || !source || sending)return
    const active=container.ownerDocument.activeElement
    // A keyboard-activated format is replaced by Cancel while rendering.
    // Leave explicit navigation to Close (or another dialog) alone.
    if(!busy)keyboard.current=null
    if(active && active!==container.ownerDocument.body && active!==container.closest('dialog') &&
       !container.contains(active))return
    const target=busy?'cancel':source==='share'?'share':file?'save':source
    const find=(id:string)=>container.querySelector<HTMLButtonElement>('button[data-export="'+id+'"]:enabled')
    const next=find(target)??find(file?'save':'wav')
    next?.focus()
  },[busy,file,sending,error])
  const title=track?.name??state.doc.name
  const [codecs,configure]=useState<Awaited<ReturnType<typeof availableCompression>>>()
  useEffect(()=>{
    const probe=new AbortController()
    void availableCompression(probe.signal).then(found=>{if(!probe.signal.aborted)configure(found)})
    return ()=>{probe.abort();job.current?.abort()}
  },[])
  async function prepare(ext:keyof typeof formats){
    if(job.current || sending)return
    const archive=ext==='zip'||ext==='audioZip'
    const abort=job.current=new AbortController()
    const {signal}=abort
    wait(true);show(undefined);warn('');notify('');report(0)
    try {
      if(ext==='zip'){
        if(!picture||track)throw Error('Link a reference picture and export the whole mix.')
        pictureTimeline(picture,end(state.doc))
      }
      const art=ext==='mp4'||ext==='png'?coverArt(title,track?.color??'#0066b7'):undefined
      let blob:Blob
      if(ext==='png') {
        blob=coverPng(art!)
      }else{
        const encoded=ext==='mp4'||ext==='m4a'?await prepareCompression(signal,art):undefined
        signal.throwIfAborted()
        const isolated=track&&isolatedTrack(state,track)
        const mix=await host.render(isolated?.snapshot??state,signal,n=>report(encoded?n*.5:archive?n*.8:n),isolated?.range,
          ext==='flac'||ext==='aiff'?{source:'master',codec:ext,channels:2,depth:24}:undefined)
        signal.throwIfAborted()
        blob=archive?await picturePackage(ext==='zip'?picture:undefined,mix,signal,n=>report(.8+n*.2)):
          encoded?await compressMix(mix,signal,n=>report(.5+n*.5),encoded):mix
      }
      signal.throwIfAborted()
      const name=title.replace(/[^a-z0-9 _-]/ig,'_').trim().slice(0,95)||'OpenStudio'
      show(new File([blob],name+(ext==='zip'?'-picture.zip':ext==='audioZip'?'-audio.zip':'.'+ext),{type:blob.type}))
    }catch(e){
      if(!signal.aborted){
        // Capability can change after opening the sheet. Never keep
        // advertising an encoder that just failed its timing or cover test.
        if(e instanceof CodecUnavailable)configure({aac:e.format==='mp4',mp4:false})
        warn(e instanceof Error?e.message:'Cannot prepare this file.')
      }
    }
    finally{if(job.current===abort){job.current=null;wait(false)}}
  }
  async function deliver(share:boolean){
    if(!file || sending || job.current)return
    warn('');notify('');send(true)
    try{
      if(!share) await save(file,file.name)
      else if(android) await androidExport(file,file.name,true)
      else await navigator.share({files:[file]})
    }catch(e){
      if(e instanceof DOMException && e.name==='AbortError'){
        notify(share?'Sharing stopped. Your file is ready to save or share again.':'Save cancelled. Your file is ready to save again.')
      }else warn(share?'Could not share this file. Try saving it locally.':'Could not save this file. Check the destination and try again.')
    }
    finally{send(false)}
  }
  return <fieldset ref={controls} className="grid min-w-0 grid-cols-1 gap-3 text-sm" disabled={sending} data-saving={sending}>
    <p className="font-semibold [overflow-wrap:anywhere]">{title}</p>
    <p>{track?'Just this track with its FX, pan and routing. Includes silence from project start. Ignores track mute and solo.':'The current stereo mix with audible tracks and mixer settings.'} Video uses a still cover. Nothing leaves this device until you save or share.</p>
    <p className="text-xs text-neutral-300" role="status">{!codecs?'Checking local encoders…':!codecs.aac?
      'M4A and cover MP4 unavailable. Use WAV or FLAC and PNG.':!codecs.mp4?
      'M4A encoder detected. Cover MP4 unavailable. Save PNG and audio separately.':
      'M4A and cover MP4 encoders detected. Timing is checked before export.'}</p>
    {busy?<><progress className="w-full" aria-label="Preparing file" max={1} value={progress}/>
      <button className="action secondary" data-export="cancel" onClick={()=>job.current?.abort()}>Cancel preparation</button></>:
      <div className="grid gap-2">{(Object.keys(formats) as (keyof typeof formats)[]).filter(ext=>ext!=='zip'||(picture&&!track)).map(ext=>
        <button className="action secondary" disabled={ext==='m4a'?!codecs?.aac:ext==='mp4'?!codecs?.mp4:false} key={ext}
          data-export={ext} onClick={event=>{
            keyboard.current=event.detail===0 ? ext : null
            void prepare(ext)
          }}>{formats[ext]}</button>)}</div>}
    <p className="text-xs text-neutral-300">MP3 / Ogg handoff contains a WAV and instructions for local conversion on desktop with FFmpeg.</p>
    {picture&&!track&&<p className="text-xs text-neutral-300">Picture handoff includes the full WAV mix, {picture.segments?picture.segments.length+' picture segments':'applied trim'}, timing and desktop instructions. Supply the original video separately. The cover MP4 contains no linked footage.</p>}
    {file&&<>
      <p role="status" className="break-all">{file.name} · {(file.size/1048576).toFixed(2)} MiB{notice&&<span className="block break-normal">{notice}</span>}</p>
      <button className="action primary" data-export="save" onClick={event=>{
        keyboard.current=event.detail===0?'save':null
        void deliver(false)
      }}><Download size={18}/>Save file</button>
      {file.type!=='application/zip'&&<InspectFile key={file.name} file={file}/>}
      {android&&file.name.endsWith('.zip')&&<p>Save the ZIP, then share it from Files.</p>}
      {shareable(file)&&<button className="action secondary" data-export="share" onClick={event=>{
        keyboard.current=event.detail===0?'share':null
        void deliver(true)
      }}>
        <Share2 size={18}/>Share file</button>}
    </>}
    <p className="text-xs text-neutral-400">WAV is 16-bit. FLAC and AIFF are 24-bit. M4A needs an AAC encoder. MP4 also needs AVC. Device sharing depends on your browser.</p>
    {error&&<p role="alert">{error}</p>}
  </fieldset>
}
