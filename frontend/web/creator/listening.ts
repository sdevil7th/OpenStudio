import { end, FRAME_LIMIT, RATE, uid, type Session } from '../session'
import { addReviewNotes, checkNote, type Proposal } from '../collaboration/review'
import { checkSpan, type Span } from '../stream/range'
import { waveHeader } from '../stream/containers'
import { importCode, seal, sealedSize, unseal } from '../sync/private'

export const maxExcerpt=60*RATE
export const maxReplies=16
const metaLimit=12*1024
const fileLimit=sealedSize(metaLimit+1+44+4*maxExcerpt)
const format='openstudio-listening-v1'

type Reference=Span & {nonce:string; fingerprint:string}
export type ListeningCopy={ref:Reference; audio:Blob}
export type Response={ref:Reference; notes:Proposal[]}

export function checkExcerpt(span:Span,length:number) {
  checkSpan(span,length)
  if(span.to-span.from>maxExcerpt) throw Error('Choose up to 60 seconds.')
}

function check(value:unknown,reason='Invalid listening file.'):asserts value {
  if(!value) throw Error(reason)
}

// A copy can only contain a plain stereo mix with no tags or extra chunks.
async function checkAudio(span:Span,audio:Blob) {
  const frames=span.to-span.from
  const header=waveHeader(2,frames,16)
  check(audio.size===header.length+frames*4,'The excerpt has an unexpected duration.')
  const bytes=new Uint8Array(await audio.slice(0,header.length).arrayBuffer())
  check(header.every((n,i)=>bytes[i]===n),'Choose a Studio listening copy with a 48 kHz stereo mix.')
}

// Bind to the exact rendered excerpt and project without exporting project IDs.
// A fresh nonce prevents unrelated copies of the same passage from sharing a reference.
async function stamp(id:string,nonce:string,{from,to}:Span,audio:Blob) {
  const source=new Blob([JSON.stringify([format,id,nonce,from,to]),audio])
  const hash=await crypto.subtle.digest('SHA-256',await source.arrayBuffer())
  return Array.from(new Uint8Array(hash),n=>n.toString(16).padStart(2,'0')).join('')
}

export async function listeningCopy(doc:Session,{from,to}:Span,audio:Blob):Promise<ListeningCopy> {
  checkExcerpt({from,to},end(doc))
  await checkAudio({from,to},audio)
  const nonce=uid()
  return {ref:{from,to,nonce,fingerprint:await stamp(doc.id,nonce,{from,to},audio)},audio}
}

function reference(value:unknown):asserts value is Reference {
  const r=value as Reference
  check(r && typeof r==='object' && Object.keys(r).length===4 &&
    typeof r.nonce==='string' && /^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/.test(r.nonce) &&
    typeof r.fingerprint==='string' && /^[0-9a-f]{64}$/.test(r.fingerprint))
  checkExcerpt(r,FRAME_LIMIT)
}

export function checkReplies(ref:Span,notes:unknown):asserts notes is Proposal[] {
  check(Array.isArray(notes) && notes.length && notes.length<=maxReplies,'Include 1–16 notes.')
  for(const item of notes) {
    checkNote(item,ref.to)
    check(item.from>=ref.from && item.from<ref.to,'Start each note inside the excerpt.')
  }
  check(new Set(notes.map(n=>n.id)).size===notes.length,'Duplicate note.')
}

export async function encryptListening(content:ListeningCopy|Response,key:CryptoKey,signal?:AbortSignal) {
  reference(content.ref)
  const {from,to,nonce,fingerprint}=content.ref
  const ref={from,to,nonce,fingerprint}
  const parts:BlobPart[]=[]
  if('audio' in content) {
    await checkAudio(ref,content.audio)
    parts.push(content.audio)
  } else checkReplies(ref,content.notes)
  const metadata=JSON.stringify({format,ref,...('audio' in content?{}:{notes:content.notes})})
  check(new Blob([metadata]).size<=metaLimit)
  return seal(new Blob([metadata,'\n',...parts]),key,signal)
}

export async function openListening(file:Blob,code:string,signal?:AbortSignal) {
  check(file.size<=fileLimit,'This file is too large for a listening copy.')
  const key=await importCode(code.trim())
  const plain=await unseal(file,key,signal)
  const header=new Uint8Array(await plain.slice(0,metaLimit+1).arrayBuffer())
  const length=header.indexOf(10)
  check(length>0,'Choose a listening copy or reply.')
  let data
  try {data=JSON.parse(new TextDecoder('utf-8',{fatal:true}).decode(header.subarray(0,length)))}
  catch {throw Error('Invalid listening file.')}
  check(data?.format===format,'Choose a listening copy or reply.')
  const {ref,notes}=data
  reference(ref)
  if(notes!==undefined) {
    check(Object.keys(data).length===3 && plain.size===length+1)
    checkReplies(ref,notes)
    return {content:{ref,notes} as Response,key}
  }
  check(Object.keys(data).length===2)
  const audio=plain.slice(length+1,undefined,'audio/wav')
  await checkAudio(ref,audio)
  return {content:{ref,audio} as ListeningCopy,key}
}

export async function verifyResponse(doc:Session,{ref,notes}:Response,audio:Blob) {
  reference(ref)
  checkExcerpt(ref,end(doc))
  checkReplies(ref,notes)
  await checkAudio(ref,audio)
  check(await stamp(doc.id,ref.nonce,ref,audio)===ref.fingerprint,
    'This reply belongs to a different project or mix. Restore the original mix before adding notes.')
}

export function acceptResponse(doc:Session,{ref,notes}:Response,selected:ReadonlySet<string>) {
  checkReplies(ref,notes)
  return addReviewNotes(doc,notes.map(item=>({item,state:'received'})),selected)
}
