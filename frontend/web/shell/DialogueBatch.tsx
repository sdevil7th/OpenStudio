import {useState} from 'react'
import {clock,type Session} from '../session'
import {reviewTake,reviewedClip,type Cue} from './cues'
import {approveSelections,overlapping,takeDescription,type Decision} from './dialogueReview'

const pageSize=6
export function DialogueBatch({doc,approve,dirty}:{
  doc:Session;approve:(next:()=>Cue[])=>void;dirty:boolean
}){
  const [open,show]=useState(false)
  const [page,turn]=useState(0)
  const [chosen,review]=useState<Decision[]>([])
  const list=doc.cues??[]
  const start=page*pageSize
  return <details open={open} onToggle={e=>show(e.currentTarget.open)}>
    <summary className="min-h-11 cursor-pointer">Batch dialogue review · {list.length} lines</summary>
    {open&&<fieldset disabled={dirty} className="grid min-w-0 gap-3">
      <p>Choose the takes you reviewed. Replacing a decision keeps the previous take as an alternate. Commit selections together before editing individual cues.</p>
      {list.slice(start,start+pageSize).map((cue,i)=>{
        const choices=overlapping(doc,cue)
        const active=chosen.find(item=>item.cue===cue)
        const approved=reviewedClip(cue,doc)
        const clip=active?reviewedClip(cue,doc,active.take):approved
        return <label key={cue.id} className="grid min-w-0 gap-1">
          <span className="break-words">{start+i+1} · {clock(cue.from)} – {clock(cue.to)} · {cue.line&&cue.line.speaker+' · '+cue.line.language}</span>
          <span className="max-h-32 overflow-auto break-words">{cue.text}</span>
          <span className="text-xs text-neutral-300">{approved?'Current take · '+approved.name:cue.take?'Take changed. Review again.':'Unreviewed'}</span>
          <select aria-label={'Take for line '+(start+i+1)} className="h-11 min-w-0 rounded bg-neutral-950 px-2"
            value={active?.take.clip??''} disabled={!choices.length} onChange={e=>{
              const clip=choices.find(entry=>entry.clip.id===e.target.value)?.clip
              const pending=chosen.filter(item=>item.cue!==cue)
              if(clip)pending.push({cue,take:reviewTake(cue,clip)})
              review(pending)
            }}>
            <option value="">{choices.length?'Leave unchanged':'No overlapping audio'}</option>
            {choices.map(({clip,track},index)=><option key={clip.id} value={clip.id}>
              {index+1} · {track} · {clip.name} · {clock(clip.start)}
            </option>)}
          </select>
          {clip&&<span className="text-xs text-sky-300">{takeDescription(cue,clip)}</span>}
        </label>
      })}
      {list.length>pageSize&&<div className="flex flex-wrap gap-2">
        <button className="action secondary" disabled={!page} onClick={()=>turn(page-1)}>Previous lines</button>
        <button className="action secondary" disabled={start+pageSize>=list.length} onClick={()=>turn(page+1)}>Next lines</button>
      </div>}
      <button className="action primary" disabled={!chosen.length}
        onClick={()=>approve(()=>approveSelections(doc,chosen))}>Approve selected takes · {chosen.length}</button>
      <button className="action secondary" disabled={!chosen.length} onClick={()=>review([])}>Clear selections</button>
    </fieldset>}
  </details>
}
