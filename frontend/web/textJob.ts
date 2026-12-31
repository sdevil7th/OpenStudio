import {readBytes} from './longfiles/io.ts'
import {importCode,newCode,seal,unseal} from './sync/private.ts'

export type JobKind='speech'|'translation'|'music'
export const aceModel='ACE-Step 1.5 XL Turbo'
export const languages={en:'English',es:'Spanish',bn:'Bengali',hi:'Hindi',ta:'Tamil',fr:'French',de:'German',it:'Italian',pt:'Portuguese',ja:'Japanese',ko:'Korean',zh:'Chinese',ar:'Arabic'}
export type Language=keyof typeof languages
export interface Brief {source?:Language;target?:Language;seed?:number;kind:JobKind;text:string;seconds:number;tempo:number;project:string;start:number;cue?:{id:string;to:number;script?:string}}
const maxAudio=32*1024*1024
const maxHead=8192
const marker='OpenStudio.TextJob.1'
const format=new TextDecoder('utf-8',{fatal:true})
export function modelName(brief:Brief){
  if(brief.kind==='music')return aceModel
  if(brief.kind==='speech')return brief.source?'Mac voice · '+languages[brief.source]:'Mac system voice'
  const {source='en',target='es'}=brief
  return (source==='en'&&target==='es'?'OPUS en → es':'M2M100 418M · '+source+' → '+target)
}
export function validate(input:unknown):asserts input is Brief{
  const b=input as Brief
  if(!b||typeof b!=='object'||Object.keys(b).length!==6+Number(b.source!==undefined)+Number(b.target!==undefined)+Number(b.cue!==undefined)+Number(b.seed!==undefined)||!['speech','translation','music'].includes(b.kind)||
     typeof b.text!=='string'||!b.text.trim()||b.text.length>600||/[\x00-\x09\x0b-\x1f]|\[\[/.test(b.text)||
     typeof b.project!=='string'||!b.project||b.project.length>128||!Number.isInteger(b.start)||b.start<0||b.start>86400000||
     !Number.isInteger(b.seconds)||b.seconds<10||b.seconds>60||!Number.isInteger(b.tempo)||b.tempo<20||b.tempo>300)
    throw Error('Use 1–600 plain text characters, 10–60 seconds and a tempo of 20–300 BPM.')
  if((b.source!==undefined&&(typeof b.source!=='string'||!Object.hasOwn(languages,b.source)||b.kind==='music')) ||
      (b.target!==undefined&&(typeof b.target!=='string'||!Object.hasOwn(languages,b.target)||b.kind!=='translation')) ||
      (b.kind==='translation'&&((b.source!==undefined)!==(b.target!==undefined)||(b.source!==undefined && b.source===b.target))))
    throw Error('Choose supported languages and a different translation target.')
  if (b.seed!==undefined && (b.kind!=='music' || !Number.isInteger(b.seed) || b.seed<0 || b.seed>2147483647))
    throw Error('Enter a whole seed from 0 to 2147483647 or leave blank.')
  if(b.cue!==undefined && (!b.cue || b.kind==='music' || typeof b.cue!=='object' || Object.keys(b.cue).length!==2+Number(b.cue.script!==undefined) ||
      (b.cue.script!==undefined && (typeof b.cue.script!=='string' || !/^[a-f0-9]{64}$/.test(b.cue.script))) ||
      typeof b.cue.id!=='string' || !/^[a-zA-Z0-9_-]{1,128}$/.test(b.cue.id) ||
      !Number.isSafeInteger(b.cue.to) || b.cue.to-b.start<48 || b.cue.to>86400000))
    throw Error('Invalid source cue.')
}

interface ScriptCue {id:string;from:number;to:number;text:string;line?:{speaker:string;language:string}}
interface Script {id:string;cues?:ScriptCue[]}
function sourceCue(brief:Brief,doc:Script) {
  if (brief.project!==doc.id) throw Error('This result belongs to a different project.')
  if (!brief.cue) return
  const cue=doc.cues?.find(c=>c.id===brief.cue!.id)
  if (!cue || cue.from!==brief.start || cue.to!==brief.cue.to || cue.text!==brief.text)
    throw Error('The source cue was removed or changed. Create a new request from the current cue.')
  return cue
}
// The helper needs the words, not the actor's name. A revision check
// inside the encrypted request prevents assigning an older reply to a
// changed speaker, including identical text and timing in another language.
async function scriptStamp(project:string,cue:ScriptCue){
  if(!cue.line)return
  const data=JSON.stringify([project,cue.id,cue.line.speaker,cue.line.language])
  const hash=await crypto.subtle.digest('SHA-256',new TextEncoder().encode(data))
  return Array.from(new Uint8Array(hash),n=>n.toString(16).padStart(2,'0')).join('')
}

export function linkedLanguageIssue(brief:Brief,cue?:ScriptCue){
  const tag=cue?.line?.language.toLowerCase().split('-')[0]
  if(!tag || tag==='und')return ''
  if(!Object.hasOwn(languages,tag))return 'This script language is unavailable. Choose a supported cue or edit the text to detach it.'
  return tag===brief.source?'':'Match the '+(brief.kind==='speech'?'voice':'source')+' language to the linked script first.'
}

export async function bindSource(brief:Brief,doc:Script):Promise<Brief>{
  const cue=sourceCue(brief,doc)
  if(!cue || !brief.cue)return brief
  const script=await scriptStamp(doc.id,cue)
  if(brief.cue.script && script!==brief.cue.script)throw Error('The speaker or language changed. Create a new request.')
  const issue=linkedLanguageIssue(brief,cue)
  if(issue)throw Error(issue)
  return script?{...brief,cue:{...brief.cue,script}}:brief
}

export async function verifySource(brief:Brief,doc:Script){
  const cue=sourceCue(brief,doc)
  if(!cue)return
  if(cue.line && !brief.cue?.script)throw Error('This older job cannot verify the speaker. Create a new request from the current cue.')
  if(await scriptStamp(doc.id,cue)!==brief.cue?.script)
    throw Error('The speaker or language changed. Create a new request from the current cue.')
  const issue=linkedLanguageIssue(brief,cue)
  if(issue)throw Error(issue)
  return cue
}

export async function requestJob(brief:Brief){
  validate(brief)
  const code=newCode()
  const file=await seal(new Blob([JSON.stringify([marker,'request',brief])]),await importCode(code))
  return {code,file}
}
async function decode(file:Blob,code:string,reply:boolean,signal?:AbortSignal){
  if(file.size>(reply?maxAudio:0)+maxHead+1024) throw Error('Job file exceeds the size limit.')
  const plain=await unseal(file,await importCode(code),signal)
  const lead=await readBytes(plain,0,Math.min(plain.size,maxHead),signal)
  const n=reply?lead.indexOf(10):lead.length
  if(n<1||n>=maxHead) throw Error('Incomplete text job.')
  const value=JSON.parse(format.decode(lead.subarray(0,n)))
  if(!Array.isArray(value)||value.length!==3||value[0]!==marker||value[1]!== (reply?'reply':'request'))
    throw Error('Choose the corresponding encrypted text job.')
  const brief:unknown=value[2]
  validate(brief)
  return {brief,payload:plain.slice(n+1)}
}
export async function openRequest(file:Blob,code:string,signal?:AbortSignal){
  return (await decode(file,code,false,signal)).brief
}
export async function respond(brief:Brief,result:Blob,code:string){
  validate(brief)
  if(!result.size||result.size>(brief.kind==='translation'?8192:maxAudio)) throw Error('Empty or oversized result.')
  return seal(new Blob([JSON.stringify([marker,'reply',brief])+'\n',result]),await importCode(code))
}
export async function reviewReply(file:Blob,code:string,project:string,signal?:AbortSignal){
  const {brief,payload}=await decode(file,code,true,signal)
  if(brief.project!==project) throw Error('This result belongs to a different project.')
  if(!payload.size||payload.size>(brief.kind==='translation'?8192:maxAudio)) throw Error('Empty or oversized reply.')
  if(brief.kind!=='translation') return {brief,audio:payload}
  const text=format.decode(await readBytes(payload,0,payload.size,signal)).trim()
  if(!text||text.length>2000||/[\x00-\x1f]/.test(text)) throw Error('Invalid returned cue.')
  return {brief,text}
}
