import { useEffect, useRef, useState, useSyncExternalStore } from 'react'
import { Delivery, TransferRetry, type Progress } from './channel'
import { gather, localSignal, pairingCode, parseSignal, signalLimit } from './signals'

const field='mt-1 block w-full min-w-0 rounded border border-zinc-600 bg-zinc-950 p-2 font-mono text-xs select-text'
const size=(bytes:number)=>bytes<1048576 ? Math.ceil(bytes/1024)+' KiB' : (bytes/1048576).toFixed(1)+' MiB'
export const available=()=>typeof RTCPeerConnection==='function' && !!globalThis.crypto?.subtle

export function Nearby({file,receive,back}:{file?:Blob; receive(file:Blob):void; back():void}) {
  const [local,setLocal]=useState(''), [remote,setRemote]=useState('')
  const [check,setCheck]=useState(''), [hint,setHint]=useState('')
  const [busy,setBusy]=useState(false)
  const [result,show]=useState<Progress>()
  const current=useRef<{connection:RTCPeerConnection;delivery:Delivery;abort:AbortController}|undefined>(undefined)
  const [retry]=useState(()=>new TransferRetry())
  const deadline=useSyncExternalStore(retry.subscribe,retry.deadline)
  const output=useRef<HTMLTextAreaElement>(null)

  function close() {
    const active=current.current
    current.current=undefined
    if (active) {
      active.abort.abort()
      active.delivery.close()
      active.connection.close()
    }
  }
  useEffect(()=>{
    const wake=()=>{if(!document.hidden){retry.checkDeadline();current.current?.delivery.expired()}}
    window.addEventListener('pageshow',wake)
    document.addEventListener('visibilitychange',wake)
    return ()=>{
      window.removeEventListener('pageshow',wake)
      document.removeEventListener('visibilitychange',wake)
      close()
      retry.clear()
    }
  },[retry])
  function reset() {
    close()
    setLocal('')
    setRemote('')
    setCheck('')
    setBusy(false)
    setHint('')
    show(undefined)
  }
  function start() {
    const connection=new RTCPeerConnection({iceServers:[],iceCandidatePoolSize:0})
    const abort=new AbortController()
    const timer=setTimeout(()=>finish({phase:'error',message:'Connection expired. Retry or use the file.'}),180000)
    abort.signal.addEventListener('abort',()=>clearTimeout(timer),{once:true})
    function finish(next:Progress) {
      if (abort.signal.aborted) return
      clearTimeout(timer)
      show(next)
      if (['received','sent','declined','error'].includes(next.phase)) {
        connection.onconnectionstatechange=null
        // Let an ordered acknowledgement or rejection drain before closing ICE.
        if (next.phase==='error') close()
        else setTimeout(()=>{if (current.current?.connection===connection) close()},1000)
      }
    }
    try {
      const channel=connection.createDataChannel('OpenStudio package',{ordered:true,negotiated:true,id:0})
      const delivery=new Delivery(channel,finish,file,file?undefined:retry)
      connection.onconnectionstatechange=()=>{
        if (connection.connectionState==='failed' && channel.readyState!=='closed')
          delivery.interrupt()
      }
      const active={connection,delivery,abort}
      current.current=active
      return active
    } catch (error) {
      abort.abort()
      connection.close()
      throw error
    }
  }
  async function connect() {
    if (busy || result || current.current?.delivery.expired()) return
    setBusy(true)
    setHint('')
    let signal:AbortSignal|undefined
    try {
      const input=remote.trim()
      const description=!file ? parseSignal('offer',input) : local ? parseSignal('answer',input) : undefined
      const active=current.current ?? start()
      const {connection}=active
      signal=active.abort.signal
      if (local && description) {
        const value=await pairingCode(local,input)
        signal.throwIfAborted()
        setCheck(value)
        await connection.setRemoteDescription(description)
      } else {
        if (description) await connection.setRemoteDescription(description)
        signal.throwIfAborted()
        await connection.setLocalDescription(description ? await connection.createAnswer() : await connection.createOffer())
        await gather(connection,signal)
        signal.throwIfAborted()
        const value=localSignal(file?'offer':'answer',connection.localDescription!)
        if (description) {
          const digits=await pairingCode(input,value)
          signal.throwIfAborted()
          setCheck(digits)
        }
        setLocal(value)
      }
      signal.throwIfAborted()
      setRemote('')
    } catch (error) {
      if (signal?.aborted) return
      if (!signal && error instanceof Error && error.message.startsWith('Paste the complete')) {
        setHint(error.message)
      } else {
        close()
        show({phase:'error',message:'Could not connect locally. Use the same network and a fresh offer, or share the encrypted file.'})
      }
    } finally { if (!signal?.aborted) setBusy(false) }
  }

  async function copy() {
    try { await navigator.clipboard.writeText(local); setHint('Copied.') }
    catch { output.current?.select(); setHint('Copy the selected text manually.') }
  }

  const prompt=file?'answer':'offer'
  const heading=file?'offer':'answer'
  const matched=check && result && ['waiting','accept','ready'].includes(result.phase)
  return <section className="flex min-w-0 flex-col gap-3" aria-label="Local transfer">
    <h3 className="font-semibold">{file?'Send':'Receive'} over the local network</h3>
    {!result && <>
      <p>Both devices need the same trusted network. Keep Studio open. Exchange the connection texts privately. They can contain network addresses. Share the exchange code separately.</p>
      {local && !file && <p>Give this answer to the sender to finish connecting.</p>}
      {local && file && !check && <p>Have the recipient choose <strong>Receive over local network</strong> and paste your offer. Paste their answer below.</p>}
      {local && (!check || !file) ? <>
        <label>Your {heading}<textarea className={field} aria-label={'Your '+heading} rows={3} ref={output} spellCheck={false} readOnly value={local}/></label>
        <button className="action secondary" onClick={()=>void copy()}>Copy {heading}</button>
      </> : null}
      {(file ? local && !check : !local) && <label>Paste {prompt}
        <textarea className={field} rows={3} aria-label={'Paste '+prompt} autoComplete="off" spellCheck={false}
          autoCapitalize="off" value={remote} maxLength={signalLimit} onChange={e=>setRemote(e.target.value)}/>
      </label>}
      {!check && <button className="action primary" disabled={busy || (!!local || !file) && !remote.trim()}
        onClick={()=>void connect()}>{busy?'Preparing…':!file?'Create answer':local?'Connect devices':'Create offer'}</button>}
      {file && check && <p role="status">Connecting devices…</p>}
      {hint && <p role="status">{hint}</p>}
    </>}
    {matched && <p>Confirm this check code with your collaborator before continuing. <strong className="block font-mono text-lg tracking-widest" aria-label="Pairing check">{check}</strong></p>}
    {result && <div role="status">
      {result.phase==='waiting' && 'Waiting for the recipient to accept the file.'}
      {result.phase==='accept' && 'Incoming encrypted file · '+size(result.bytes)}
      {result.phase==='ready' && 'Recipient ready · '+size(result.bytes)}
      {(result.phase==='ready' || result.phase==='accept' && !!deadline) && result.at>0 &&
        <p>{size(result.at)} already received. Check the new pairing code before resuming.</p>}
      {result.phase==='receiving' && !result.at && 'Waiting for the sender to start.'}
      {(result.phase==='sending' || result.phase==='receiving' && !!result.at) && <>
        {result.phase==='sending'?'Sending':'Receiving'} · {Math.floor(100*result.at/result.bytes)}%
        <progress className="block w-full" value={result.at} max={result.bytes}/>
      </>}
      {result.phase==='verifying' && 'Checking the received file…'}
      {result.phase==='declined' && 'Transfer declined.'}
      {result.phase==='sent' && 'Encrypted file received and checked. Share the exchange code separately.'}
      {result.phase==='received' && 'Encrypted file received. Save a copy before opening if you plan to reply.'}
      {result.phase==='error' && (result.partial&&!deadline?'Partial copy removed. Start again to receive a complete file.':result.message)}
      {result.phase==='accept'&&result.at>0&&!deadline&&<p>The partial copy expired. You can still receive the whole file.</p>}
    </div>}
    {!!deadline&&!file&&(!result||result.phase==='error')&&<div className="flex flex-col gap-2">
      <p>Partial copy expires at {new Date(deadline).toLocaleTimeString()}. Keep this screen open to resume.</p>
      <button className="action secondary" onClick={()=>retry.clear()}>Discard partial copy</button>
    </div>}
    {result?.phase==='accept' && <>
      {result.at>0 && !!deadline && <button className="action primary" onClick={()=>current.current?.delivery.accept(true)}>Resume transfer</button>}
      <button className={result.at?'action secondary':'action primary'} onClick={()=>current.current?.delivery.accept()}>{result.at?'Receive from start':'Accept transfer'}</button>
      <button className="action secondary" onClick={()=>current.current?.delivery.decline()}>Decline transfer</button>
    </>}
    {result?.phase==='ready' && <button className="action primary" onClick={()=>current.current?.delivery.send()}>{result.at?'Send remaining data':'Send encrypted file'}</button>}
    {result?.phase==='received' && <button className="action primary" onClick={()=>receive(result.file)}>Continue to review</button>}
    {(result?.phase==='declined' || result?.phase==='error') && <button className="action secondary" onClick={reset}>Start again</button>}
    <button className="action secondary" onClick={()=>{close();back()}}>
      {!file && result?.phase==='error'?'Open encrypted file instead':
        result && ['sent','received','error','declined'].includes(result.phase)?'Back':'Cancel transfer'}
    </button>
  </section>
}
