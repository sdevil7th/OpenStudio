import {useEffect,useRef,useState} from 'react'
import type {Snapshot} from '../library'
import {PreviewOutput} from '../live/previewOutput'
import {RATE} from '../session'
import {hits,sampleKey,sources,type PadBank} from './padBank'
import {pitchName} from './pattern'
import {Controller} from './Controller'
import {checkKeyboard,SampleInput} from './sampleInput'

const bindings='AWSEDFTGYHUJ'
interface Voice {source:AudioBufferSourceNode;volume:GainNode;note:number}

// Load each mapped pad once. The audio clock handles pitch and looping.
// Keep a separate gesture ID for every touch, including two on the same note.
export function LiveKeys({state,bank,note,velocity,stop}:{
  state:Snapshot;bank:PadBank;note:number;velocity:number;stop():void
}){
  const dialog=useRef<HTMLDialogElement>(null)
  const controller=useRef<AbortController|undefined>(undefined)
  const buffers=useRef(new Map<number,{buffer:AudioBuffer;start:number}>())
  const voices=useRef(new Map<string,Voice>())
  const midi=useRef<SampleInput|undefined>(undefined)
  const [strike,report]=useState('')
  const [held,light]=useState<number[]>([])
  const [context,ready]=useState<AudioContext>()
  const [error,warn]=useState('')
  const first=Math.max(0,Math.min(116,note-5))
  const keys=Array.from(bindings,(_,i)=>sampleKey(bank,first+i,velocity))
  useEffect(()=>()=>controller.current?.abort(),[])
  function close(){
    controller.current?.abort()
    controller.current=undefined
    dialog.current?.close()
    ready(undefined)
    light([])
  }
  async function load(ctx:AudioContext,indexes:Set<number>,signal:AbortSignal){
    checkKeyboard(bank,sources(state.doc),indexes)
    for(const index of indexes){
      if(buffers.current.has(index)) continue
      const [hit]=await hits(state,[{...bank[index]!,shift:0,gain:1}],signal)
      signal.throwIfAborted()
      const buffer=ctx.createBuffer(hit.sound.length,hit.sound[0].length,RATE)
      hit.sound.forEach((p,i)=>buffer.getChannelData(i).set(p))
      buffers.current.set(index,{buffer,start:(hit.loopStart??0)/RATE})
    }
  }
  async function begin(){
    stop()
    warn('')
    report('')
    const {signal}=controller.current=new AbortController()
    const fail=(message:string)=>{if(!signal.aborted){close();warn(message)}}
    try{
      dialog.current?.showModal()
      const output=new PreviewOutput(()=>fail('Output changed. Restart the keyboard.'))
      signal.addEventListener('abort',()=>{
        for(const {source} of voices.current.values())source.onended=null
        voices.current.clear()
        midi.current=undefined
        buffers.current.clear()
        output.close()
      },{once:true})
      document.addEventListener('visibilitychange',()=>{if(document.hidden)close()},{signal})
      window.addEventListener('blur',()=>releaseAll(),{signal})
      window.addEventListener('pagehide',()=>close(),{signal})
      const ctx=await output.resume()
      if(!ctx||signal.aborted)return
      await load(ctx,new Set(keys.flatMap(k=>k?[k.index]:[])),signal)
      if(output.active()&&!signal.aborted)ready(ctx)
    }catch(e){fail(e instanceof Error?e.message:'Could not play the keyboard.')}
  }
  function show(){light(Array.from(voices.current.values(),v=>v.note))}
  function release(id:string){
    const voice=voices.current.get(id)
    if(!voice)return
    const {source,volume}=voice,now=source.context.currentTime
    source.onended=null
    volume.gain.setTargetAtTime(0,now,.004)
    source.stop(now+.025)
    voices.current.delete(id)
    show()
  }
  function releaseAll(){
    midi.current?.panic()
    for(const id of voices.current.keys())release(id)
  }
  function trigger(i:number,id:string,tap=false){
    play(keys[i],first+i,id,tap)
  }
  function play(key:ReturnType<typeof sampleKey>,note:number,id:string,tap=false){
    const loaded=key&&buffers.current.get(key.index)
    if(!context||controller.current?.signal.aborted!==false||!key||!loaded||voices.current.has(id)||voices.current.size>=4)return false
    const source=context.createBufferSource(),volume=context.createGain()
    source.buffer=loaded.buffer
    source.loop=key.pad.loop
    source.loopStart=loaded.start
    if(key.pad.loop) source.loopEnd=loaded.buffer.duration
    source.playbackRate.value=2**(key.pad.shift/12)
    volume.gain.value=.2*key.pad.gain
    source.connect(volume).connect(context.destination)
    source.onended=()=>{
      if(voices.current.get(id)?.source===source){
        midi.current?.finished(id)
        voices.current.delete(id)
        show()
      }
    }
    source.start()
    if(tap)source.stop(context.currentTime+.4)
    voices.current.set(id,{source,volume,note})
    show()
    return true
  }
  async function prepareInput(signal:AbortSignal){
    if(!context) throw Error('Restart the sample keyboard.')
    await load(context,new Set(bank.flatMap((pad,i)=>pad?.keys?[i]:[])),signal)
    signal.throwIfAborted()
    if(controller.current?.signal.aborted!==false || context.state!=='running') throw Error('Restart the sample keyboard.')
    midi.current=new SampleInput(bank,(key,note,id)=>{
      const played=play(key,note,id)
      report(played?'MIDI '+note+' · Pad '+(key.index+1):'All four voices are in use.')
      return played
    },release)
  }
  return <>
    <button className="choice" disabled={!bank.some(pad=>pad?.keys)} onClick={()=>void begin()}>Play sample keyboard</button>
    {error&&<p role="alert">{error}</p>}
    <dialog ref={dialog} className="sheet m-auto rounded-lg border border-neutral-700 bg-neutral-900 p-4 text-zinc-100"
      aria-label="Play sample keyboard" onCancel={e=>{e.preventDefault();e.stopPropagation();close()}}
      onKeyDown={e=>{
        if(e.altKey||e.metaKey||e.ctrlKey||e.key.length!==1||e.target instanceof HTMLSelectElement)return
        const i=bindings.indexOf(e.key.toUpperCase())
        if(i<0)return
        e.stopPropagation();e.preventDefault()
        if(!e.repeat)trigger(i,'k'+i)
      }} onKeyUp={e=>release('k'+bindings.indexOf(e.key.toUpperCase()))}>
      <h2 className="font-semibold">Live keys · velocity {velocity}</h2>
      <p className="my-2">Hold up to four keys together. Preview volume is reduced. Change the keyboard note outside this window to move the range.</p>
      <p role="status">{context?held.length+' / 4 voices':'Preparing samples…'}</p>
      <div className="my-3 grid grid-cols-4 gap-1">
        {keys.map((key,i)=>{
          const name=pitchName(first+i,false),down=held.includes(first+i)
          return <button key={i} disabled={!context||!key} aria-pressed={down} aria-label={'Play '+name}
            className={'min-h-14 touch-none select-none rounded disabled:opacity-40 '+(down?'bg-sky-600':name.includes('♯')?'bg-black':'bg-neutral-700')}
            onPointerDown={e=>{
              if(e.button!==0)return
              e.currentTarget.setPointerCapture(e.pointerId)
              trigger(i,'p'+e.pointerId)
            }}
            onLostPointerCapture={e=>release('p'+e.pointerId)}
            onPointerUp={e=>release('p'+e.pointerId)}
            onPointerCancel={e=>release('p'+e.pointerId)}
            onClick={e=>{if(e.detail===0)trigger(i,'tap'+i,true)}}>
            {name}<small className="block">{bindings[i]}</small></button>
        })}
      </div>
      <button className="action secondary" onClick={releaseAll}>Release all</button>
      <button className="action" onClick={close}>Close keyboard</button>
      {!keys.some(Boolean)&&<p>No mapped samples for these screen keys and velocity. Change the note or velocity outside this window.</p>}
      {context && <>
        {strike && <p className="my-2 text-sky-200">{strike}</p>}
        <Controller sampler voice="keys" disabled={false} enter={false} prepare={prepareInput}
          note={()=>{}} capture={data=>midi.current?.receive(data)} onActive={connected=>{
            if(!connected){ midi.current?.panic();midi.current=undefined;report('') }
          }}/>
      </>}
    </dialog>
  </>
}
