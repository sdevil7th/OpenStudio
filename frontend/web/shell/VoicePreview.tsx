import {useEffect,useRef,useState} from 'react'
import {selectedOutput} from '../live/output'

type Props={text:string;language?:string;busy:boolean;translated:boolean}
function voices(synth:SpeechSynthesis,language?:string) {
  // Explicitly exclude network voices and ambiguous duplicates. Resolving by
  // array position is unsafe because the browser may reorder voices at runtime.
  const local=new Map<string,SpeechSynthesisVoice>()
  const all=synth.getVoices()
  const uris=new Map<string,number>()
  for(const v of all)uris.set(v.voiceURI,(uris.get(v.voiceURI)??0)+1)
  for(const v of all){
    if(v.localService!==true || !v.voiceURI || uris.get(v.voiceURI)!==1 || !v.name || !v.lang ||
        (language && v.lang.toLowerCase().split(/[-_]/)[0]!==language)) continue
    const id=JSON.stringify([v.voiceURI,v.name,v.lang])
    local.set(id,v)
  }
  return local
}

export function VoicePreview({text,language,busy,translated}:Props) {
  const [open,expand]=useState(false)
  const [choices,show]=useState(new Map<string,SpeechSynthesisVoice>())
  const [id,select]=useState('')
  const [speed,rate]=useState(1)
  const [playing,play]=useState(false)
  const [message,report]=useState('')
  const current=useRef<{voice:SpeechSynthesisUtterance;timer:number}|undefined>(undefined)
  function release(cancel=true){
    const active=current.current
    if(!active)return
    current.current=undefined
    clearTimeout(active.timer)
    active.voice.onend=active.voice.onerror=null
    if(cancel)window.speechSynthesis.cancel()
    play(false)
  }
  useEffect(()=>{
    if(!open)return
    const synth=window.speechSynthesis
    if(!synth || !window.SpeechSynthesisUtterance)return
    function refresh(){
      try {
        const items=voices(synth,language)
        show(items)
        if(id && !items.has(id)){
          release()
          select('')
          report('Voice no longer available. Choose another local voice.')
        }
      }catch{show(new Map());release();report('Voice list unavailable.')}
    }
    refresh()
    synth.addEventListener('voiceschanged',refresh)
    return ()=>synth.removeEventListener('voiceschanged',refresh)
  },[open,language,id])
  useEffect(()=>{
    function stop(){release()}
    function onHidden(){if(document.hidden)stop()}
    navigator.mediaDevices?.addEventListener('devicechange',stop)
    window.addEventListener('pagehide',stop)
    document.addEventListener('visibilitychange',onHidden)
    return ()=>{
      navigator.mediaDevices?.removeEventListener('devicechange',stop)
      window.removeEventListener('pagehide',stop)
      document.removeEventListener('visibilitychange',onHidden)
      stop()
    }
  },[open,text,language,busy,translated])
  function preview(){
    report('')
    try{
      const synth=window.speechSynthesis
      const selected=voices(synth,language).get(id)
      if(!selected || document.hidden || selectedOutput())throw Error()
      if(/<\s*[!?/a-z]|\[\[/i.test(text)){
        report('Use plain text without voice commands or markup for this preview.')
        return
      }
      if(synth.pending || synth.speaking || synth.paused){
        report('Speech is already in use. Wait for it to finish.')
        return
      }
      const voice=new SpeechSynthesisUtterance(text.trim())
      voice.voice=selected
      voice.lang=selected.lang
      voice.rate=speed
      function finish(failed:boolean){
        if(current.current?.voice!==voice)return
        release(false)
        if(failed)report('The selected voice could not read this line.')
      }
      voice.onend=()=>finish(false)
      voice.onerror=()=>finish(true)
      current.current={voice,timer:window.setTimeout(()=>{
        if(current.current?.voice===voice){release();report('Preview timed out. Try a shorter line.')}
      },120000)}
      play(true)
      synth.speak(voice)
    }catch{release();report('Preview unavailable. Check the local voice and system output.')}
  }
  return <details onToggle={e=>expand(e.currentTarget.open)}>
    <summary className="min-h-11 cursor-pointer py-3">Listen with a device voice</summary>
    {open && <div className="grid gap-2 min-w-0">
      <p>Read {translated?'the returned translation':'the current text'} through the system speaker or headphones. Only voices marked local by this browser are listed. The Mac rendering voice is selected separately. No preview audio is saved.</p>
      {selectedOutput()?<p>Choose system output to preview speech.</p>:
        !choices.size?<p>No matching local voice reported. You can still save a desktop request.</p>:<>
          <label>Device voice
            <select className="choice block min-w-0 w-full" disabled={playing} value={id} onChange={e=>{select(e.target.value);report('')}}>
              <option value="">Select a voice</option>
              {Array.from(choices,([key,v])=><option key={key} value={key}>{v.name} · {v.lang}</option>)}
            </select>
          </label>
          <label>Preview speed · {speed.toFixed(2)}×
            <input type="range" className="block w-full min-h-11" disabled={playing} min=".5" max="1.5" step=".05"
              value={speed} onChange={e=>rate(+e.target.value)}/>
          </label>
          <button className="action secondary" disabled={!playing && (!id || !text.trim() || busy)}
            onClick={()=>playing?release():preview()}>{playing?'Stop reading':'Read aloud'}</button>
        </>}
      {message && <p aria-live="polite">{message}</p>}
    </div>}
  </details>
}
