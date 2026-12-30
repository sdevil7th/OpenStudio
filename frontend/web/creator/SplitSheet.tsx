import { useEffect, useRef, useState } from 'react'
import { Download, Import } from 'lucide-react'
import { deleteDraft, distribute, emptyCredit, exportSplits, exportSplitsCsv, loadSheet, maxCredits, maxDrafts,
  newSheet, openDraft, parseSplits, percent, readSheet, rights, saveDraft, splitKey, splitLimit, totals,
  type Credit, type DraftState, type Sheet } from './splits'
import { DeliveryPanel } from './DeliveryPanel'
export { splitKey } from './splits'

interface Props {
  artist:string
  title:string
  save(payload:string):Promise<void>
  saveCsv?(payload:string):Promise<void>
  saveZip?(payload:Blob):Promise<void>
}

export function SplitSheet({artist,title,save,saveCsv,saveZip}:Props) {
  const [open,toggle] = useState(false)
  const [unsaved,preserve] = useState(false)
  return <details onToggle={e=>toggle(e.currentTarget.open)}>
    <summary>Credits, rights &amp; splits</summary>
    {(open || unsaved) && <Editor {...{artist,title,save,saveCsv,saveZip,open,preserve}}/>}
  </details>
}

function Editor({artist,title,save,saveCsv,saveZip,open,preserve}:Props & {open:boolean;preserve(value:boolean):void}) {
  const [deleting,confirmDelete] = useState(false)
  const [csv,format] = useState(false)
  const [current,set] = useState(()=>loadSheet(artist,title))
  const [pending,review] = useState<Sheet>()
  const [busy,lock] = useState(false)
  const [consent,allow] = useState(false)
  const [message,status] = useState('')
  const picker=useRef<HTMLInputElement>(null)
  const {sheet,raw,error,book}=current
  const restricted=busy || !!error || !!pending || deleting
  const full=book.sheets.length>=maxDrafts
  const sum=totals(sheet)
  let problem=''
  try { readSheet(sheet) } catch(e) { problem=e instanceof Error ? e.message : 'Check your split sheet.' }

  useEffect(()=>preserve(!!error),[error,preserve])
  useEffect(()=>{
    if (!open) { allow(false); review(undefined); confirmDelete(false) }
  },[open])

  useEffect(()=>{
    function changed(event:StorageEvent) {
      if (event.key!==null && event.key!==splitKey) return
      allow(false)
      review(undefined)
      confirmDelete(false)
      set(old=>({...old,error:'The saved draft changed in another window. Reload it or export this copy.'}))
    }
    window.addEventListener('storage',changed)
    return ()=>window.removeEventListener('storage',changed)
  },[])

  function switchTo(next:()=>DraftState,success='') {
    if (busy) return
    allow(false)
    confirmDelete(false)
    try {
      set(next())
      review(undefined)
      status(success)
    } catch(e) {
      status(e instanceof Error && !(e instanceof DOMException) ? e.message :
        'Could not update private drafts. Check available storage. Saved copies are unchanged.')
    }
  }
  function selectDraft(index:number) {
    if (restricted || !book.sheets[index]) return
    allow(false)
    try {
      set(openDraft(current,index))
      status('')
    } catch (e) {
      if (e instanceof DOMException && e.name==='QuotaExceededError') {
        // A full device must not prevent opening and exporting an existing draft.
        set({...current,book:{...book,active:index},sheet:book.sheets[index]})
        status('Draft opened. This browser could not remember the selected draft.')
      } else set({...current,error:'Cannot switch drafts. Check storage or reload the saved draft.'})
    }
  }
  function edit(patch:Partial<Sheet>) {
    const next={...sheet,...patch}
    allow(false)
    status('')
    try { set(saveDraft(current,next)) }
    catch(e) {
      set({...current,sheet:next,error:e instanceof Error && !(e instanceof DOMException) ? e.message :
        'Changes are in memory only. Retry or export before leaving My release.'})
    }
  }
  function change(index:number,patch:Partial<Credit>) {
    edit({credits:sheet.credits.map((row,i)=>index===i?{...row,...patch}:row)})
  }
  async function read(file:File) {
    lock(true)
    allow(false)
    status('')
    review(undefined)
    try {
      if(!file.size || file.size>splitLimit) throw Error()
      const raw = new TextDecoder('utf-8',{fatal:true}).decode(await file.arrayBuffer())
      review(parseSplits(raw))
    } catch { status('Cannot open this split sheet. Check its format, 64 KiB limit, credits and both totals.') }
    finally { lock(false) }
  }
  async function download() {
    lock(true)
    allow(false)
    try {
      if (!error && raw!==localStorage.getItem(splitKey)) {
        set({...current,error:'The saved draft changed. Reload it or export this copy.'})
        return
      }
      if (csv && saveCsv) await saveCsv(exportSplitsCsv(sheet,consent))
      else await save(exportSplits(sheet,consent))
      status('Private file requested. Check your chosen destination.')
    } catch { status('Could not export the sheet. Check the destination and try again.') }
    finally { lock(false) }
  }

  return <section className="artist-stack" aria-label="Private split sheet">
    <p className="artist-small">Up to {maxDrafts} private drafts in this browser. No listening link needed. Release kits, pages and project sync omit these sheets. Figures are proposals. Studio collects no signatures or payments.</p>
    {raw && <>
      <label>Private drafts
        <select disabled={restricted} value={book.active} onChange={e=>selectDraft(Number(e.target.value))}>
          {book.sheets.map((item,i)=><option key={i} value={i}>
            {i+1}. {item.title || 'Untitled'} · {item.artist || 'No artist yet'}
          </option>)}
        </select>
      </label>
      <div className="artist-row">
        <button type="button" disabled={restricted || full} onClick={()=>switchTo(()=>saveDraft(current,sheet,true),
          'Opened a separate copy. Rename it with Work title.')}>Duplicate draft</button>
        <button type="button" disabled={restricted} onClick={()=>{allow(false);confirmDelete(true);status('')}}>Delete this draft</button>
      </div>
      {full && <p className="artist-small">Draft limit reached. Export and remove a draft before adding another.</p>}
    </>}
    {deleting && <div className="artist-card artist-review artist-stack">
      <h3>Delete draft {book.active+1}?</h3>
      <p>{sheet.title || 'Untitled'} · {sheet.artist || 'No artist yet'}</p>
      <p>This permanently removes this draft from this browser. Files already exported are unaffected.</p>
      <button type="button" onClick={()=>switchTo(()=>deleteDraft(current,artist,title),'Private draft deleted.')}>Delete draft permanently</button>
      <button type="button" onClick={()=>confirmDelete(false)}>Cancel deletion</button>
    </div>}
    {error && <><p role="alert">{error}</p>
      {raw!==undefined && <button type="button" disabled={busy} onClick={()=>edit({})}>Retry saving draft</button>}
      <button type="button" disabled={busy} onClick={()=>{
        switchTo(()=>loadSheet(artist,title))
      }}>Discard edits and reload draft</button>
    </>}
    <div className="artist-row">
      <input hidden disabled={restricted} ref={picker} type="file" accept=".json,application/json" aria-label="Choose split sheet"
        onChange={e=>{
          const file=e.target.files?.[0]
          e.target.value=''
          if(file) void read(file)
        }}/>
      <button type="button" disabled={restricted} onClick={()=>picker.current?.click()}><Import size={15}/>Import splits</button>
      <button type="button" disabled={restricted} onClick={()=>{allow(false);review(newSheet(artist,title));status('')}}>New from release</button>
    </div>
    {message && <p role="status">{message}</p>}
    {pending ? <div className="artist-card artist-review artist-stack">
      <h3>Review draft</h3>
      <p>{pending.title || 'Untitled'} · {pending.artist || 'No artist yet'}</p>
      <p>{pending.rights} · {pending.notes}</p>
      {pending.credits.map((c,i)=><p key={i}>{c.name} · {c.role}<br/>Recording {c.recording}% · Composition {c.composition}%</p>)}
      <p className="artist-small">The details are unverified. Saving a new draft keeps all saved copies. Replacing overwrites only the selected draft.</p>
      <button type="button" disabled={full} onClick={()=>switchTo(()=>saveDraft(current,pending,true),
        'Saved a separate private draft.')}>Save as new draft</button>
      <button type="button" onClick={()=>switchTo(()=>saveDraft(current,pending))}>Replace private draft</button>
      <button type="button" onClick={()=>review(undefined)}>Keep current draft</button>
    </div> : <fieldset disabled={busy || deleting} className="artist-stack">
      <label>Credited artist<input maxLength={60} autoComplete="off" value={sheet.artist} onChange={e=>edit({artist:e.target.value})}/></label>
      <label>Work title<input maxLength={100} autoComplete="off" value={sheet.title} onChange={e=>edit({title:e.target.value})}/></label>
      <label>Source rights<select value={sheet.rights} onChange={e=>edit({rights:e.target.value as Sheet['rights']})}>
        {rights.map(r=><option key={r}>{r}</option>)}
      </select></label>
      <label>Restrictions or license notes<input maxLength={320} autoComplete="off" value={sheet.notes}
        onChange={e=>edit({notes:e.target.value})}/></label>
      {sheet.credits.map((c,i)=><fieldset key={i} className="artist-includes artist-stack">
        <legend>Contributor {i+1}</legend>
        <label>Name<input aria-label={'Credit name '+(i+1)} maxLength={80} autoComplete="off" value={c.name}
          onChange={e=>change(i,{name:e.target.value})}/></label>
        <label>Roles<input aria-label={'Credit roles '+(i+1)} maxLength={80} autoComplete="off" value={c.role}
          placeholder="Writer, producer…" onChange={e=>change(i,{role:e.target.value})}/></label>
        {(['recording','composition'] as const).map(key=><label key={key}>
          {key==='recording'?'Recording':'Composition'} %
          <input value={c[key]} aria-label={key+' percent '+(i+1)} maxLength={6} autoComplete="off" inputMode="decimal"
            onChange={e=>change(i,{[key]:e.target.value})}/>
        </label>)}
        {sheet.credits.length>1 && <button type="button" onClick={()=>edit({credits:sheet.credits.filter((_,j)=>i!==j)})}>
          Remove contributor {i+1}</button>}
      </fieldset>)}
      <button type="button" disabled={sheet.credits.length>=maxCredits}
        onClick={()=>edit({credits:[...sheet.credits,emptyCredit()]})}>Add contributor</button>
      <p aria-live="polite">Recording {percent(sum.recording)} · Composition {percent(sum.composition)}</p>
      <div className="artist-row">
        <button type="button" onClick={()=>edit({credits:distribute(sheet.credits,'recording')})}>Split recording equally</button>
        <button type="button" onClick={()=>edit({credits:distribute(sheet.credits,'composition')})}>Split composition equally</button>
      </div>
      {problem && <p className="artist-small">{problem}</p>}
      <p className="artist-small">{error?'Unsaved draft':raw?'Saved in this browser':'Edit to save locally'} · Files contain all names, roles, shares and notes as plain text. Keep them private.</p>
      {saveCsv && <label>Private export format
        <select value={csv?'csv':'json'} onChange={e=>{allow(false);format(e.target.value==='csv');status('')}}>
          <option value="json">OpenStudio JSON · reopens here</option>
          <option value="csv">Spreadsheet CSV · export only</option>
        </select>
      </label>}
      {csv && <p className="artist-small">CSV includes all private details from the selected draft. Formula-like cells get a leading apostrophe. Keep a JSON copy to reopen here.</p>}
      <label className="artist-consent">
        <input type="checkbox" disabled={!!problem} checked={consent} onChange={e=>allow(e.target.checked)}/>
        I have permission to export these private details.
      </label>
      <button type="button" className="artist-primary" disabled={!!problem || !consent} onClick={()=>void download()}>
        <Download size={15}/>{csv?'Export private CSV':'Export private splits'}</button>
      {saveZip && !problem && !error && <DeliveryPanel key={book.active+JSON.stringify(sheet)} sheet={sheet} save={saveZip}/>}
    </fieldset>}
  </section>
}
