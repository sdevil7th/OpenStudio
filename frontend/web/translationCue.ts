import {FRAME_LIMIT,RATE,type Session} from './session'
import {checkCues,type Cue} from './shell/cues'
import type {Brief} from './textJob'

// Plan from the encrypted timing, never by matching words. Two actors can
// say the same thing, and a detached job deliberately carries no cue link.
// The caller also verifies the encrypted speaker stamp before committing.
export function translationCue(doc:Pick<Session,'cues'|'id'>,brief:Brief,text:string,id:string) {
  if(brief.kind!=='translation'||brief.project!==doc.id)throw Error('Review a translation for this project.')
  if(text.length>2000)throw Error('Use up to 2,000 characters per cue.')
  const from=brief.start
  const to=brief.cue?.to??Math.min(FRAME_LIMIT,from+4*RATE)
  if(to-from<48)throw Error('A cue needs at least 1 ms. Make a new request earlier in the project.')
  const source=brief.cue&&doc.cues?.find(c=>c.id===brief.cue!.id)
  if(brief.cue&&(!source||source.from!==from||source.to!==to||source.text!==brief.text))
    throw Error('The source cue changed. Make a new request from the current cue.')
  const line=source?.line&&{speaker:source.line.speaker,language:brief.target??'es'}
  const cue:Cue={id,text:text.trim(),from,to,...(line&&{line})}
  if(!cue.text)throw Error('Enter wording for the translated cue.')
  const cues=[...doc.cues??[],cue].sort((a,b)=>a.from-b.from)
  checkCues(cues)
  return {cue,cues}
}
