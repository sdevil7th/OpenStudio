import {defaults} from './metronome/preferences'
import type {Brief} from './textJob'
import type {Span} from './stream/range'
import {FRAME_LIMIT,TRACK_LIMIT,RATE,type Session} from './session'

// Desktop jobs have fixed timing. An imported request can start far from today's playhead.
export function jobPlacement(doc:Session,start:number,frames:number,channels:number){
  const end=start+frames
  let tempo=doc.tempo??120
  let meter:Pick<typeof defaults,'numerator'|'denominator'>=doc.metronome??defaults
  let tempoChange=false,meterChange=false
  for(const m of doc.tempoMarkers??[]){
    if(m.frame>=end) break
    if(m.frame<=start) tempo=m.tempo
    else if(m.tempo!==tempo) tempoChange=true
  }
  for(const m of doc.meterMarkers??[]){
    if(m.frame>=end) break
    if(m.frame<=start) meter=m
    else if(m.numerator!==meter.numerator||m.denominator!==meter.denominator) meterChange=true
  }
  const outside=!Number.isSafeInteger(start)||start<0||!Number.isSafeInteger(frames)||frames<1||end>FRAME_LIMIT
  const issue=outside?'The returned audio does not fit the 30-minute timeline. Start earlier or request a shorter result.':
    doc.tracks.length>=TRACK_LIMIT?'Free a track to insert this audio.':
    doc.tracks.reduce((n,t)=>n+t.clips.length,0)>=512?'Free a clip slot to insert this audio.':''
  return {end,tempo,meter:meter.numerator+'/'+meter.denominator,tempoChange,meterChange,outside,issue,
    bytes:frames*channels*Float32Array.BYTES_PER_ELEMENT}
}


// The installed ACE-Step helper accepts only whole seconds and integer BPM.
// Use the actual target frame, never a rounded clock display or a bar guess.
export function musicTarget({from,to}:Span){
  const length=to-from
  const seconds=Math.max(10,Math.ceil(length/RATE))
  const issue=!Number.isSafeInteger(from)||!Number.isSafeInteger(to)||from<0||to<=from||to>FRAME_LIMIT?
    'Choose a time selection within the project.':seconds>60?'Choose a selection up to 60 seconds.':
    from+seconds*RATE>FRAME_LIMIT?'The whole-second request would extend beyond 30 minutes. Move the start earlier.':''
  return {from,to,seconds,issue}
}

export function musicTempos(tempo:number){
  return [{name:'Half',scale:.5},{name:'Project',scale:1},{name:'Double',scale:2}].map(({name,scale})=>{
    const bpm=Math.round(tempo*scale)
    return {name,bpm,allowed:Number.isInteger(bpm)&&bpm>=20&&bpm<=300}
  })
}

// Only a selection at the saved request's exact starting frame can trim
// the return. Never reinterpret a later playhead position as a new start.
export function musicTrim(start:number,frames:number,selection?:Span){
  if(!selection||selection.from!==start||!Number.isSafeInteger(selection.to)||
     selection.to>FRAME_LIMIT||selection.to<=start||selection.to>=start+frames)return
  return selection.to-start
}


// Speech always follows the verified source line, never the current edit
// selection. verifySource checks the cue identity, text, timing and speaker.
export function reviewTrim(brief:Pick<Brief,'kind'|'start'|'cue'>,frames:number,selection?:Span){
  const {start,cue,kind}=brief
  if(!Number.isSafeInteger(start)||start<0||!Number.isSafeInteger(frames)||frames<=0)return
  const target=kind==='music'?selection:kind==='speech'&&cue&&cue.to-start>=48?{from:start,to:cue.to}:undefined
  const length=musicTrim(start,frames,target)
  if(length!==undefined)return start+length
}
