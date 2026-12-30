import {createAudioProject,readPortableProject,type AudioClipInput} from '../../src/platform/project/portableProject'
import {parseProductionDocument,type ProductionDocument,type VocalSource} from '../../src/utils/productionDocument'
import {BYTE_LIMIT,channelsOf,framesOf,isDisk,RATE,uid,type Media,type Session,type Source} from '../session'
import {reviewedClip,takeWindow} from './cues'

export type Rights=Exclude<VocalSource['rights'],'synthetic'>

function windowOf(source:Source,start:number,length:number,lead:number):Source{
  if(start<0 || length<1 || start+length>framesOf(source))throw Error('The approved audio changed. Review this take again.')
  // Only the approved overlap travels. Preserve a late entrance without
  // exporting an earlier line or disclosing the rest of the source file.
  const parts=isDisk(source)?source.planes.map(p=>p.slice(4*start,4*(start+length))):
    source.map(p=>new Blob([p.subarray(start,start+length) as Float32Array<ArrayBuffer>]))
  if(!lead)return {kind:'pcm-f32',frames:length,planes:parts}
  const silence=new Blob([new Uint8Array(65536)])
  const blocks=Array.from({length:Math.floor(lead/16384)},()=>silence)
  blocks.push(silence.slice(0,4*(lead%16384)))
  return {kind:'pcm-f32',frames:length+lead,planes:parts.map(p=>new Blob([...blocks,p]))}
}

// Stable editorial identities survive a reorder, moving the former primary
// to an alternate, and a repeat export. A unique projectPersistentId still
// binds an edited descriptor to the precise archive that left this device.
export async function exchangeIdentities(doc:Session,alternates:boolean,signal?:AbortSignal){
  const ids=new Map<string,string>()
  const bytes=new TextEncoder()
  const add=async(...fields:string[])=>{
    signal?.throwIfAborted()
    const key=JSON.stringify(fields)
    if(ids.has(key))return
    const data=bytes.encode(JSON.stringify(['dialogue-v1',doc.id,...fields]))
    const hash=new Uint8Array(await crypto.subtle.digest('SHA-256',data))
    hash[6]=(hash[6]&15)|128
    hash[8]=(hash[8]&63)|128
    const h=Array.from(hash.slice(0,16),n=>n.toString(16).padStart(2,'0')).join('')
    ids.set(key,[h.slice(0,8),h.slice(8,12),h.slice(12,16),h.slice(16,20),h.slice(20)].join('-'))
  }
  for(const cue of doc.cues??[]){
    if(!cue.take)continue
    const {speaker,language}=cue.line??{speaker:'Dialogue',language:'und'}
    await add('character',speaker,language)
    await add('cue',cue.id)
    for(const take of [cue.take,...(alternates?cue.alternates??[]:[])]){
      await add('take',cue.id,take.clip)
      await add('voice',cue.id,take.clip,take.asset)
    }
  }
  signal?.throwIfAborted()
  return (...fields:string[])=>{
    const id=ids.get(JSON.stringify(fields))
    if(!id)throw Error('The selected dialogue changed. Review the takes again.')
    return id
  }
}

export function dialogueCopy(doc:Session,media:Media,rights:Rights,evidence:string,includeAlternates=false,
    identity:(...fields:string[])=>string=uid){
  if(!['self','permission','licensed'].includes(rights)||!evidence.trim()||evidence.length>4000)
    throw Error('Choose the source rights and enter a provenance note for the approved recordings.')
  const files:Media=new Map()
  const characters:NonNullable<ProductionDocument['characters']>=[]
  const voices:VocalSource[]=[]
  const cues:ProductionDocument['cues']=[]
  const clips:AudioClipInput[]=[]
  let bytes=0
  for(const cue of doc.cues??[]){
    if(!cue.take)continue
    const start=cue.from/RATE,end=cue.to/RATE
    const {speaker,language}=cue.line??{speaker:'Dialogue',language:'und'}
    let character=characters.find(c=>c.name===speaker && c.language===language)
    if(!character){character={id:identity('character',speaker,language),name:speaker,language};characters.push(character)}
    const characterId=character.id
    const selected=includeAlternates?[cue.take,...cue.alternates??[]]:[cue.take]
    const takes=selected.map((take,i)=>{
      const clip=reviewedClip(cue,doc,take)
      const source=clip&&media.get(clip.asset)
      if(!clip||!source)throw Error('Review changed or missing takes before exporting.')
      const {from,to,start:offset,lead}=takeWindow(cue,clip)
      bytes+=(to-cue.from)*4*channelsOf(source)
      if(bytes>BYTE_LIMIT||files.size>=512)throw Error('Keep the dialogue within 64 MiB and 512 recordings. Try excluding alternates.')
      const voiceId=identity('voice',cue.id,take.clip,take.asset),filePath='media/take-'+voiceId+'.wav'
      const name='Line '+(cues.length+1)+(i?' · Alternate '+i:'')
      const duration=(to-cue.from)/RATE
      voices.push({id:voiceId,name,filePath,rights,evidence:evidence.trim()})
      // The muted safety track mirrors only the approved performance.
      if(!i)clips.push({id:uid(),name,filePath,startTime:start,duration,offset:0,sampleRate:RATE})
      files.set(filePath,windowOf(source,offset,to-from,lead))
      return {id:identity('take',cue.id,take.clip),voiceId,label:name,offset:0,duration}
    })
    cues.push({id:identity('cue',cue.id),start,end,text:cue.text,kind:'speech',voiceId:takes[0].voiceId,
      dialogue:{characterId,language,status:'approved',notes:'',takes,
        accepted:{takeId:takes[0].id,text:cue.text,start,end,characterId,language}}})
  }
  if(!clips.length)throw Error('Approve at least one dialogue take first.')
  const productionDocument=parseProductionDocument({version:2,cues,voices,characters,reviews:[],video:null})
  const plain=createAudioProject({id:uid(),name:'Approved dialogue',sampleRate:RATE,
    tracks:[{id:uid(),name:'Approved audio backup',muted:true,clips}]})
  const project=readPortableProject(JSON.stringify({...plain.data,productionDocument}))
  return {project,files}
}
