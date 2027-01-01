import { useState } from 'react'
import { FileDown, FileUp } from 'lucide-react'
import { pairing, models, type Model } from './pair'
import { clock } from './session'
import { excerpt, readStems, type StemReview } from './stems'
import type { Snapshot } from './library'
import type { Clip } from './session'

export function PairJob({ current, clip, ready, nc, budget, review, save, run, progress }: {
  progress(message:string):void
  current: Snapshot; clip: Clip; ready: boolean; nc: boolean; budget?: number
  save(blob: Blob, name: string): void | Promise<void>
  review(result: StemReview): void
  run(fn:(signal:AbortSignal)=>Promise<void>):Promise<void>
}) {
  const [example,chooseExample] = useState<Model>('bs-roformer-sw')
  const [individual,separate] = useState(false)
  const [code,setCode] = useState('')
  const [status,report] = useState('')
  const [approved,allow] = useState(false)
  const model = models.find(m=>code.trim().startsWith('os1.'+m+'.'))
  const eligible = ready && !!model && (model === 'bs-roformer-sw' || nc)
  function forget() { setCode(''); allow(false); report('') }
  async function execute(fn: (signal:AbortSignal)=>Promise<void>) {
    report('')
    await run(fn)
  }

  return <details className="mt-3 text-sm">
    <summary className="cursor-pointer py-3 text-sky-300">Pair a desktop for one encrypted job</summary>
    <p>On your trusted desktop, open a private terminal in OpenStudio. Use Node 26 LTS and existing folders for encrypted files and private scratch space.</p>
    <label className="mt-2 block">Desktop command for
      <select value={example} className="block min-h-11 w-full rounded border border-neutral-700 bg-neutral-950 px-2"
        onChange={e=>{const model=models.find(m=>m===e.target.value);if(model){forget();chooseExample(model)}}}>
        <option value="bs-roformer-sw">BS-RoFormer SW</option>
        <option value="deformer-s">DeFormer S · noncommercial</option>
        <option value="deformer-m">DeFormer M · noncommercial</option>
      </select>
    </label>
    {example!=='bs-roformer-sw' && <p className="text-amber-200">Meta DeFormer · Noncommercial use only · CC BY-NC 4.0. Confirm use above and replace both example paths with your existing local model pack and adapter.</p>}
    {example!=='bs-roformer-sw' && <label className="mt-2 block">DeFormer output on desktop
      <select value={individual?'twelve':'six'} disabled={!!code}
        className="block min-h-11 w-full rounded border border-neutral-700 bg-neutral-950 px-2"
        onChange={e=>separate(e.target.value==='twelve')}>
        <option value="six">Six groups</option>
        <option value="twelve">Twelve separate tracks</option>
      </select>
      {individual && <span className="mt-1 block text-xs">Includes separate guitars, wind, pitched percussion, keys, sitar, sound effects and strings. The result uses twice the space. Choose tracks before adding.</span>}
    </label>}
    <code className="my-2 block select-text break-words rounded bg-zinc-950 p-2 text-xs">node tools/platform/pair.mjs --exchange ./exchange --scratch ./private --model {example} {example==='bs-roformer-sw'?'--model-rights':'--noncommercial --models-dir /path/to/pack --deformer-adapter /path/to/deformer_adapter.py'}{example!=='bs-roformer-sw' && individual?' --individual':''}</code>
    <p>The desktop command sets the number of tracks. Use only authorized local models. Keep the code separate from the files. Approve on the desktop within 15 minutes. Press Ctrl+C there to stop before delivery.</p>
    <label className="mt-2 block">One-time desktop code
      <input type="password" autoComplete="off" spellCheck={false} autoCapitalize="none" maxLength={96}
        className="mt-1 w-full min-w-0 rounded border border-zinc-600 bg-zinc-950 p-3" value={code} onChange={e=>{
          const value=e.target.value
          const issued=models.find(m=>value.trim().startsWith('os1.'+m+'.'))
          if (issued) chooseExample(issued)
          forget(); setCode(value)
        }}/>
    </label>
    {code && <p className="my-2 text-amber-200">{model ? 'Job · '+model : 'Paste the entire code, starting with os1.'}
      {model && model !== 'bs-roformer-sw' && !nc && ' · Confirm noncommercial use under Desktop helper & optional model.'}</p>}
    {ready && <p className="my-2 text-xs text-sky-300">Send {clock(clip.length)} at {clock(clip.start)}. The code determines the model. Changing the source or range clears this code and approval.</p>}
    <label className="flex min-h-11 items-center gap-3"><input type="checkbox" checked={approved} className="size-5 shrink-0"
      onChange={e=>allow(e.target.checked)}/> I approve sending only this selection to my desktop for this job.</label>
    <button className="choice" disabled={!eligible || !approved} onClick={()=>void execute(async signal=>{
      const pair = await pairing(code)
      const audio = await excerpt(current,clip,{budget,signal,partial:true,
        progress:p=>progress('Preparing selection · '+Math.round(p*100)+'%')})
      signal.throwIfAborted()
      progress('Encrypting selection…')
      const job = await pair.pack('request',audio,signal)
      signal.throwIfAborted()
      await save(job,pair.request)
      allow(false)
      report('Move the .osjob file into the exchange folder with its original name. Approve on the desktop, then return the .osreply file. Keep your code until the result is added.')
    })}><FileDown size={17}/> Save encrypted request</button>
    {status && <p className="my-2 text-sky-300" role="status">{status}</p>}
    <label className="choice cursor-pointer"><FileUp size={17}/> Open encrypted reply
      <input type="file" className="sr-only" aria-label="Open encrypted reply" disabled={!eligible} onChange={e=>{
        const file = e.target.files?.[0]
        e.target.value = ''
        if (file) void execute(async signal=>{
          const pair = await pairing(code)
          progress('Opening encrypted reply…')
          const data = await pair.unpack('result',file,signal)
          const next = await readStems(current,clip,data,nc,{budget,signal,partial:true,expectedModel:pair.model,
            progress:p=>progress('Checking stems · '+Math.round(p*100)+'%')})
          signal.throwIfAborted()
          review(next)
        })
      }}/>
    </label>
    <button className="choice" disabled={!code} onClick={forget}>Forget code on this device</button>
    <p className="mt-2 text-xs text-zinc-400">Closing this screen clears the code here. You can re-enter it with the same selection. Delete both encrypted files after use. Copies and previously sent audio cannot be recalled.</p>
  </details>
}
