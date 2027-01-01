import {parseSpeechPreparation,validatePhraseAnchors} from '../../src/utils/speechPreparation'
import {alignmentLanguage,alignmentWords,parseReviewedStarts} from '../../src/utils/speechWordTiming'
import {channelsOf,readFrames,RATE,type Media,type Session} from '../session'
import {reviewedClip,takeWindow,type Cue} from './cues'

export interface WordMark {frame:number;spelling:string;phrase:boolean}
export type Marks=(WordMark|null)[]
export const deliveryKey='openstudio.delivery.v1.'
export const lineKey=(doc:Session,cue:Cue)=>deliveryKey+JSON.stringify([doc.id,cue.id])

async function digest(data:BufferSource){
  const bytes=await crypto.subtle.digest('SHA-256',data)
  return Array.from(new Uint8Array(bytes),n=>n.toString(16).padStart(2,'0')).join('')
}

// Only the approved raw overlap belongs to this line. File timestamps, asset
// IDs and the presence of a take approval do not establish what it sounds like.
export async function deliverySource(doc:Session,cue:Cue,media:Media,signal:AbortSignal){
  signal.throwIfAborted()
  const clip=reviewedClip(cue,doc)
  const source=clip&&media.get(clip.asset)
  if(!clip||!source||!doc.cues?.includes(cue)||![1,2].includes(channelsOf(source)))
    throw Error('Review the changed or missing source take again.')
  const language=alignmentLanguage(cue.line?.language)
  if(!language)throw Error('Set the speaker language to English, Spanish or German for manual word marks.')
  const {start,from,to}=takeWindow(cue,clip)
  if(to-from<RATE/2||to-from>20*RATE)throw Error('Use an approved passage of 0.5 to 20 seconds.')
  const text=cue.text.normalize('NFC')
  const counts=new Map<string,number>()
  let next=0
  const words=alignmentWords(text,language).map(word=>{
    const index=text.indexOf(word,next)
    if(index<0)throw Error('Review the wording of this cue.')
    next=index+word.length
    const occurrence=(counts.get(word)??0)+1
    counts.set(word,occurrence)
    return {word,index,occurrence}
  })
  const hashes:string[]=[]
  for(const channel of await readFrames(source,start,to-from)){
    signal.throwIfAborted()
    if(channel.length!==to-from||!channel.every(Number.isFinite))throw Error('Invalid dialogue audio.')
    hashes.push(await digest(channel as Float32Array<ArrayBuffer>))
  }
  const bytes=new TextEncoder().encode(JSON.stringify([doc.id,cue.id,cue.text,cue.from,cue.to,
    cue.line?.speaker,cue.line?.language,clip.id,clip.asset,clip.start,clip.offset,clip.length,start,from,to,RATE,hashes]))
  const fingerprint=await digest(bytes)
  signal.throwIfAborted()
  const overlaps=doc.cues.filter(c=>c!==cue&&c.from<to&&c.to>from).length
  return {key:lineKey(doc,cue),words,language,text,from,to,fingerprint,overlaps}
}

export type DeliverySource=Awaited<ReturnType<typeof deliverySource>>

// Partial drafts are useful while listening. A missing word cannot supply
// a phrase boundary or a guessed onset, and never produces an approval.
export function checkMarks(line:DeliverySource,marks:Marks){
  const invalid=()=>Error('Invalid word draft. Forget it and mark the original line again.')
  if(!Array.isArray(marks)||marks.length!==line.words.length)throw invalid()
  const dictionary=[]
  const starts:number[]=[]
  let phrases=1
  for(const [i,mark] of marks.entries()){
    if(mark===null)continue
    if(!mark||typeof mark!=='object'||Object.keys(mark).length!==3||!Number.isSafeInteger(mark.frame)||
        typeof mark.spelling!=='string'||mark.spelling.length>120||typeof mark.phrase!=='boolean'||(!i&&mark.phrase))throw invalid()
    starts.push(mark.frame/RATE)
    if(mark.phrase&&++phrases>32)throw Error('Use up to 32 phrases per line.')
    if(mark.spelling){
      const {word,occurrence}=line.words[i]
      dictionary.push({language:line.language,from:word,occurrence,to:mark.spelling})
    }
  }
  parseReviewedStarts(starts,starts,(line.to-line.from)/RATE)
  parseSpeechPreparation({version:1,dictionary})
  return starts.length
}

export function deliveryPhrases(line:DeliverySource,marks:Marks){
  if(checkMarks(line,marks)!==marks.length)throw Error('Mark each word before reviewing phrases.')
  const starts=line.words.map((_,i)=>i).filter(i=>!i||marks[i]!.phrase)
  const phrases=starts.map((first,n)=>{
    const end=starts[n+1]??marks.length
    const at=first===0?0:line.words[first].index
    const until=line.words[end]?.index??line.text.length
    let spoken=line.text.slice(at,until)
    // Exact token spans keep repeated names distinct, even inside a longer name.
    for(let i=end-1;i>=first;i--){
      const replacement=marks[i]!.spelling
      if(!replacement)continue
      const {word,index}=line.words[i]
      spoken=spoken.slice(0,index-at)+replacement+spoken.slice(index-at+word.length)
    }
    return {start:line.from+marks[first]!.frame,end:end<marks.length?line.from+marks[end]!.frame:line.to,
      text:line.text.slice(at,until).trim(),spoken:spoken.trim()}
  })
  validatePhraseAnchors(phrases,{text:line.text,start:line.from,end:line.to})
  return phrases
}

export function readMarks(line:DeliverySource,raw:string|null):Marks{
  if(raw===null)return line.words.map(()=>null)
  if(raw.length>24576)throw Error('Oversized draft. Forget it before editing.')
  let payload
  try{payload=JSON.parse(raw)}catch{throw Error('Unreadable word draft. Forget it before editing.')}
  if(!payload||Object.keys(payload).length!==2||payload.fingerprint!==line.fingerprint)
    throw Error('The line or approved audio changed. Forget the stale draft before editing.')
  checkMarks(line,payload.marks)
  return payload.marks
}

export function serializeMarks(line:DeliverySource,marks:Marks){
  const count=checkMarks(line,marks)
  return count?JSON.stringify({fingerprint:line.fingerprint,marks}):null
}

// The workspace holds an exclusive Web Lock. Still compare the exact row
// before Save, Undo, Redo and Forget so external changes are never restored.
export function replaceMarks(store:Storage,key:string,expected:string|null,next:string|null){
  if(!key.startsWith(deliveryKey)||store.getItem(key)!==expected)
    throw Error('The word draft changed. Reopen this line before editing.')
  if(next===null)store.removeItem(key)
  else store.setItem(key,next)
}

export function localDrafts(store:Storage) {
  const entries=new Map<string,string>()
  for(let i=0;i<store.length;i++){
    const key=store.key(i)
    if(key?.startsWith(deliveryKey)){
      const raw=store.getItem(key)
      if(raw!==null)entries.set(key,raw)
    }
  }
  return entries
}

export function forgetDrafts(store:Storage,expected:Map<string,string>){
  const current=localDrafts(store)
  if(current.size!==expected.size||[...current].some(([key,raw])=>expected.get(key)!==raw))
    throw Error('The draft list changed. Review the number of local drafts again.')
  for(const key of current.keys())store.removeItem(key)
}
