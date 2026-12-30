import { end, type Session } from '../session'
import type { Span } from '../stream/range'
import { acceptResponse, checkExcerpt, listeningCopy, verifyResponse, type Response } from './listening'

export interface ProjectComparison {stamp:string;legacy:string}
async function digest(text:string){
  const hash=await crypto.subtle.digest('SHA-256',new TextEncoder().encode(text))
  return Array.from(new Uint8Array(hash),b=>b.toString(16).padStart(2,'0')).join('')
}

// ZIP and cloud readers rebuild object fields in different orders. Only
// sort object keys: track, clip, marker and automation order is meaningful.
// Keep the old encoding for an exact comparison, never a guessed migration.
export async function compareProject(doc:Session):Promise<ProjectComparison>{
  const stamp=await digest('OpenStudio arrangement v2\n'+JSON.stringify(doc,(_key,value)=>{
    if(!value||typeof value!=='object'||Array.isArray(value))return value
    return Object.fromEntries(Object.keys(value).sort().map(k=>[k,value[k]]))
  }))
  const legacy=await digest('OpenStudio arrangement v1\n'+JSON.stringify(doc))
  return {stamp,legacy}
}

// Artist tools get a bounded excerpt operation and review actions only.
// Keep the document, source media and track names on the editor side.
export function listeningSource(doc:Session,revision:symbol,frame:number,
  render:(span:Span,signal:AbortSignal)=>Promise<Blob>,
  save:(file:Blob,name:string)=>void|Promise<void>,
  install:(next:Session)=>Promise<void>) {
  const duration=end(doc)
  async function audio({from,to}:Span,signal:AbortSignal) {
    const span={from,to}
    checkExcerpt(span,duration)
    signal.throwIfAborted()
    return render(span,signal)
  }
  return {
    revision,frame,duration,save,
    // Compute only on an explicit local comparison. Do not send track or
    // project names, IDs, notes or raw media into a public release.
    projectStamp:()=>compareProject(doc),
    async prepare(span:Span,signal:AbortSignal) {
      return listeningCopy(doc,span,await audio(span,signal))
    },
    async verify(reply:Response,signal:AbortSignal) {
      const mix=await audio(reply.ref,signal)
      await verifyResponse(doc,reply,mix)
      signal.throwIfAborted()
      return {
        revision,audio:mix,
        exists:(id:string)=>doc.markers?.some(m=>m.id===id),
        accept:(ids:ReadonlySet<string>)=>install(acceptResponse(doc,reply,ids)),
      }
    },
  }
}

export type ListeningSource=ReturnType<typeof listeningSource>
