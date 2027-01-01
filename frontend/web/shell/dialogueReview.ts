import {parseDialogueCsv} from '../../src/utils/dialogueCsv'
import {RATE,readFrames,channelsOf,uid,type Clip,type Session,type Media} from '../session'
import {rangeSeconds} from '../stream/range'
import {checkCues,takeWindow,reviewTake,reviewedClip,type Cue,type TakeReview} from './cues'

export function overlapping(doc:Session,cue:Cue){
  return doc.tracks.flatMap(t=>t.id===doc.desktop?.trackId?[]:t.clips
    .filter(c=>c.start<cue.to&&c.start+c.length>cue.from)
    .map(clip=>({clip,track:t.name})))
}

export function takeDescription(cue:Cue,clip:Clip) {
  const {from,to,start,lead,tail}=takeWindow(cue,clip)
  return 'Source '+rangeSeconds(start)+'–'+rangeSeconds(start+to-from)+' s'+
    (lead?' · Leading silence '+rangeSeconds(lead)+' s':'')+
    (tail?' · Ends '+rangeSeconds(tail)+' s early':'')
}

export const previewLimit=20*RATE

// Read exactly the exported cue intersection. A partial take gets silence
// at either end, never samples from a neighbouring line. Keep relative levels
// intact by applying one conservative gain to both voices. No project writes.
export async function prepareDialogue(media:Media,cue:Cue,first:Clip,second?:Clip,signal?:AbortSignal){
  const frames=cue.to-cue.from
  if(!Number.isSafeInteger(frames)||frames<1||frames>previewLimit)
    throw Error('Preview a cue up to 20 seconds long.')
  let peak=1
  async function voice(clip:Clip){
    signal?.throwIfAborted()
    const source=media.get(clip.asset)
    if(!source||![1,2].includes(channelsOf(source)))throw Error('Missing or unsupported recording.')
    const {from,to,start,lead}=takeWindow(cue,clip)
    const pcm=await readFrames(source,start,to-from)
    signal?.throwIfAborted()
    return pcm.map(channel=>{
      if(channel.length!==to-from)throw Error('Incomplete recording.')
      for(let i=0;i<channel.length;i++)peak=Math.max(peak,Math.abs(channel[i]))
      if(!Number.isFinite(peak))throw Error('Invalid dialogue audio.')
      if(channel.length===frames)return channel
      const padded=new Float32Array(frames)
      padded.set(channel,lead)
      return padded
    })
  }
  const sound=await voice(first)
  const other=second&&second!==first?await voice(second):undefined
  const gain=.35/peak
  for(const channel of [...sound,...other??[]])
    for(let i=0;i<channel.length;i++)channel[i]*=gain
  return {sound,other}
}

export type Decision={cue:Cue;take:TakeReview}
export function approveSelections(doc:Session,decisions:Decision[]){
  if(!decisions.length)throw Error('Choose a take before approving.')
  const proposed=new Map(decisions.map(row=>[row.cue.id,row]))
  if(proposed.size!==decisions.length)throw Error('Choose only one take per line.')
  const changed=(doc.cues??[]).map(cue=>{
    const row=proposed.get(cue.id)
    if(!row)return cue
    proposed.delete(cue.id)
    const clip=reviewedClip(cue,doc,row.take)
    if(!clip||cue!==row.cue)throw Error('A selected cue or take changed. Refresh the selection.')
    const take=reviewTake(cue,clip)
    const alternates=[...(cue.take?[cue.take]:[]),...cue.alternates??[]].filter(t=>t.clip!==take.clip)
    if(alternates.length>7)throw Error('Clear an alternate before approving another take for this line.')
    const next={...cue,take}
    if(alternates.length)next.alternates=alternates
    else delete next.alternates
    return next
  })
  if(proposed.size)throw Error('A selected cue is missing. Refresh the selection.')
  checkCues(changed)
  return changed
}

export function desktopLines(text:string):Cue[]{
  const cues=parseDialogueCsv(text).flatMap(row=>{
    const from=Math.round(row.start*RATE),to=Math.round(row.end*RATE)
    const line=(text:string,language:string)=>({id:uid(),text,from,to,line:{speaker:row.speaker,language}})
    const source=line(row.source,row.language)
    return row.target?[source,line(row.target,row.targetLanguage)]:[source]
  }).sort((a,b)=>a.from-b.from)
  checkCues(cues)
  return cues
}
function quote(value:string){
  // The desktop importer reads literal script lines. Avoid spreadsheet
  // formulas without inserting apostrophes into the spoken text.
  if(/^[=+@-]/.test(value.trimStart()))throw Error('A line or speaker starts with a spreadsheet operator. Edit it or use SRT.')
  return '"'+value.replaceAll('"','""')+'"'
}
export function approvedCsv(doc:Session){
  const approved=(doc.cues??[]).filter(c=>c.take)
  if(!approved.length)throw Error('Approve dialogue takes first.')
  const rows=approved.map(c=>{
    if(!reviewedClip(c,doc))throw Error('Review changed or missing takes before exporting.')
    return [quote(c.line?.speaker??'Dialogue'),rangeSeconds(c.from),rangeSeconds(c.to),
      quote(c.text),quote(c.line?.language??'und')].join(',')
  })
  const csv=['speaker,start,end,source,language',...rows].join('\r\n')
  parseDialogueCsv(csv)
  return csv
}
