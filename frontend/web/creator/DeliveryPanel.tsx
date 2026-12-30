import {useEffect,useRef,useState} from 'react'
import {delivery} from './delivery'
import type {Sheet} from './splits'

export function DeliveryPanel({sheet,save}:{sheet:Sheet;save(blob:Blob):Promise<void>}) {
  const [phase,setPhase]=useState<'idle'|'checking'|'saving'>('idle')
  const busy=phase!=='idle'
  const [message,report]=useState('')
  const job=useRef<AbortController|null>(null)
  const approval=useRef<HTMLInputElement>(null)
  useEffect(()=>()=>job.current?.abort(),[])
  function reset(){
    if(approval.current)approval.current.checked=false
    report('')
  }
  return <details>
    <summary>Prepare a delivery ZIP</summary>
    <p className="artist-small">For private review. Contains the original files with their metadata, contributor details, shares and license notes. Check the distributor’s requirements before sending.</p>
    <form className="artist-stack" onSubmit={async e=>{
      e.preventDefault()
      if(job.current)return
      const data=new FormData(e.currentTarget)
      const audio=data.get('audio'),art=data.get('cover')
      if(!(audio instanceof File)||!(art instanceof File))return
      const controller=job.current=new AbortController()
      setPhase('checking')
      report('Checking files…')
      try {
        const zip=await delivery(sheet,audio,art,String(data.get('advisory')),!!approval.current?.checked,controller.signal)
        controller.signal.throwIfAborted()
        setPhase('saving')
        report('Saving the ZIP…')
        await save(zip)
        report('Delivery ZIP prepared. Nothing was published.')
      } catch(error) {
        report(controller.signal.aborted?'Cancelled.':error instanceof Error?error.message:'Could not prepare this delivery.')
      } finally {
        job.current=null
        if(approval.current)approval.current.checked=false
        setPhase('idle')
      }
    }}>
      <fieldset disabled={busy} className="artist-stack">
        <label>Stereo master WAV<input type="file" name="audio" required accept=".wav,audio/wav" onChange={reset}/></label>
        <p className="artist-small">16 or 24 bit PCM · 44.1 or 48 kHz · up to 30 minutes</p>
        <label>Square cover PNG<input type="file" name="cover" required accept=".png,image/png" onChange={reset}/></label>
        <p className="artist-small">1,400 to 4,000 pixels · up to 12 MiB</p>
        <label>Content rating<select name="advisory" required onChange={reset}>
          <option value="">Choose a rating</option><option>No explicit content</option><option>Clean</option><option>Explicit</option>
        </select></label>
        <label className="artist-consent"><input type="checkbox" required ref={approval}/>
          I can include these files, all credits and private notes.</label>
        <button type="submit">Check and save ZIP</button>
      </fieldset>
      {phase==='checking'&&<button type="button" onClick={()=>job.current?.abort()}>Cancel preparation</button>}
      <p role="status">{message}</p>
    </form>
  </details>
}
