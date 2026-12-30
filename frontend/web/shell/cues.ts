import {isDialogueLanguage} from '../../src/utils/dialogue'
import {exportSubtitles,parseTimedLyrics} from '../../src/utils/productionDocument'
import {RATE,FRAME_LIMIT,uid,type Clip,type Session} from '../session'
import type {Span} from '../stream/range'
export interface TakeReview {clip:string;asset:string;offset:number;length:number;start:number;from:number;to:number}
export interface Cue extends Span {
  id:string;text:string;take?:TakeReview;alternates?:TakeReview[]
  line?:{speaker:string;language:string}
}

export function editCue(list:readonly Cue[],active:string,fields:Span&{text:string;speaker:string;language:string}) {
  const old=list.find(c=>c.id===active)
  if(active && !old)throw Error('The selected cue changed. Open it again.')
  const speaker=fields.speaker.trim(),language=fields.language.trim()
  if(!speaker && language)throw Error('Enter a speaker or clear the language code.')
  if(language && !isDialogueLanguage(language))throw Error('Use a language code such as en, es or hi-IN.')
  // A new decision is required for changed wording, language, character
  // or timing. The original source clips are deliberately untouched.
  const cue:Cue={id:active||uid(),text:fields.text.trim(),from:fields.from,to:fields.to,
    ...(speaker&&{line:{speaker,language:language||'und'}})}
  checkCues([cue])
  if(old && old.text===cue.text && old.from===cue.from && old.to===cue.to &&
    old.line?.speaker===cue.line?.speaker && old.line?.language===cue.line?.language)
    throw Error('The saved cue already has those values.')
  const next=(old?list.map(c=>c===old?cue:c):[...list,cue]).sort((a,b)=>a.from-b.from)
  checkCues(next)
  return next
}

export function takeWindow(cue:Cue,clip:Clip) {
  const from=Math.max(clip.start,cue.from),to=Math.min(cue.to,clip.start+clip.length)
  if(from>=to)throw Error('Choose an overlapping take.')
  return {from,to,start:clip.offset+from-clip.start,lead:from-cue.from,tail:cue.to-to}
}

// Editorial sign-off is for the raw line at its reviewed position. A trim,
// replace or cue move requires a new decision. The reference owns no media.
export function reviewTake(cue:Cue,clip:Clip):TakeReview {
  if (clip.start>=cue.to || clip.start+clip.length<=cue.from) throw Error('Choose an overlapping take.')
  return {clip:clip.id,asset:clip.asset,offset:clip.offset,length:clip.length,start:clip.start,from:cue.from,to:cue.to}
}
export function reviewedClip(cue:Cue,doc:Session,take=cue.take) {
  if (!take || take.from!==cue.from || take.to!==cue.to) return
  for(const track of doc.tracks){
    if(track.id===doc.desktop?.trackId)continue
    const found=track.clips.find(c=>c.id===take.clip && c.asset===take.asset && c.offset===take.offset &&
      c.length===take.length && c.start===take.start)
    if(found)return found
  }
}
function checkTake(t:TakeReview) {
  if (!t || typeof t!=='object' || Array.isArray(t) || Object.keys(t).length!==7 ||
      ![t.clip,t.asset].every(id=>typeof id==='string' && /^[a-zA-Z0-9_-]{1,128}$/.test(id)) ||
      ![t.start,t.from,t.to,t.offset,t.length].every(x=>Number.isSafeInteger(x)&&x>=0&&x<=FRAME_LIMIT) ||
      t.length<1 || t.to-t.from<48 || t.start+t.length>FRAME_LIMIT || t.offset+t.length>FRAME_LIMIT ||
      t.start>=t.to || t.start+t.length<=t.from) throw Error('Invalid dialogue review.')
}

export function checkCues(value:unknown):asserts value is Cue[]{
  if(!Array.isArray(value)||value.length>512) throw Error('Use up to 512 timed cues.')
  const ids=new Set<string>()
  let last=-1,chars=0
  for(const item of value){
    if(!item||typeof item!=='object'||Array.isArray(item)||Object.keys(item).some(k=>!['id','text','from','to','take','alternates','line'].includes(k))||
       !Number.isSafeInteger(item.from)||!Number.isSafeInteger(item.to)||item.from<0||item.from<last||
       item.to-item.from<48||item.to>FRAME_LIMIT||typeof item.text!=='string'||!item.text.trim()||
       item.text.length>2000||/[\x00-\x08\x0b-\x1f\x7f]|\n[ \t]*\n/.test(item.text)||
       typeof item.id!=='string'||!/^[a-zA-Z0-9_-]{1,128}$/.test(item.id)||ids.has(item.id))
      throw Error('Check cue times and text. Use up to 2,000 characters per cue without blank lines.')
    if ('take' in item) checkTake(item.take)
    if ('line' in item) {
      const line=item.line
      if(!line||typeof line!=='object'||Object.keys(line).length!==2||typeof line.speaker!=='string'||
          !line.speaker.trim()||line.speaker.length>200||/[\x00-\x1f\x7f]/.test(line.speaker)||!isDialogueLanguage(line.language))
        throw Error('Invalid dialogue speaker or language.')
    }
    if ('alternates' in item) {
      if(!item.take||!Array.isArray(item.alternates)||!item.alternates.length||item.alternates.length>7)
        throw Error('Use up to seven alternate approvals per cue.')
      const clips=new Set([item.take.clip])
      for(const alternate of item.alternates){
        checkTake(alternate)
        if(clips.has(alternate.clip))throw Error('Duplicate alternate take.')
        clips.add(alternate.clip)
      }
    }
    chars+=item.text.length
    if(chars>96000) throw Error('Use up to 96,000 characters across the project.')
    last=item.from
    ids.add(item.id)
  }
}
export function readCues(text:string,type:'srt'|'lrc'){
  const cues=parseTimedLyrics(text,type).map(c=>({id:c.id,text:c.text,from:Math.round(c.start*RATE),to:Math.round(c.end*RATE)}))
  cues.sort((a,b)=>a.from-b.from)
  checkCues(cues)
  return cues
}
export function subtitles(cues:Cue[]){
  checkCues(cues)
  if(!cues.length) throw Error('No cues to export.')
  return exportSubtitles(cues.map(c=>({id:c.id,text:c.text,start:c.from/RATE,end:c.to/RATE,voiceId:'',kind:'lyric'})))
}
export function currentCue(cues:readonly Cue[],frame:number){
  return cues.filter(c=>c.from<=frame&&c.to>frame).map(c=>c.text).join(' · ')
}
