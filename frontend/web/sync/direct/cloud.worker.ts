import { drive } from './drive'
import type { Grant } from '../folder'
import { provision } from './provision'
import { huggingface } from './huggingface'
import { listMirror, saveMirror, maintainMirror, successorFrom, resolveMirror, restoreMirror,
  MirrorFull, ReviewChanged, type Mirror } from '../mirror'
import { type Authorization, tokens } from './auth'
import type { CloudTask } from './client'
import { checkpointLink, CloudFiles, type Link } from './files'
import { Pause, Retry, Reconnect, type ProviderAPI } from './transport'

async function api(auth:Authorization, saving=false):Promise<ProviderAPI> {
  const token=tokens(auth)
  // Long uploads and verification passes may run for many minutes. No
  // identifiers or credentials are sent to the scheduler with this pulse.
  const report=saving?activityPulse():undefined
  const activeToken:typeof token=async renew=>{
    const value=await token(renew)
    report?.()
    return value
  }
  if (auth.provider==='google') return drive(activeToken)
  if (auth.provider==='huggingface') return huggingface(activeToken)
  throw new Pause('Invalid storage provider.')
}
function activityPulse() {
  let last=-Infinity
  return ()=>{
    const now=performance.now()
    if (now-last>=15000) {
      self.postMessage({activity:true})
      last=now
    }
  }
}
async function locationFor(link:Link,key:CryptoKey,mode:'save'|'open'|'resolve'|'advance') {
  const provider=await api(link.auth,mode==='save')
  const progress=mode==='open' || mode==='resolve' ? activityPulse():undefined
  return {directory:new CloudFiles(provider.open(link.destination),link,progress),key}
}
function commit(direct:Link,mirror:Mirror,latest?:number) {
  return persist({direct,mirror,...(latest===undefined?{}:{latest})})
}
function persist(value:Partial<Grant>) {
  return new Promise<void>((resolve,reject)=>{
    self.onmessage=e=>e.data==='committed'?resolve():reject(Error('Local checkpoint failed.'))
    self.postMessage({persist:value})
  })
}
async function run(task:CloudTask) {
  if (task.mode==='discover') return {projects:await (await api(task.auth)).discover()}
  if (task.mode==='join') {
    const {auth,key,destination}=task
    const provider=await api(auth)
    const link:Link={auth,destination,pins:task.pins ?? new Map()}
    const where={directory:new CloudFiles(provider.open(destination),link,activityPulse()),key}
    return {index:await listMirror(where),link}
  }
  if (task.mode==='open'||task.mode==='resolve') {
    const where=await locationFor(task.link,task.key,task.mode)
    if (task.mode==='open') return {snapshot:await restoreMirror(where,task.space,task.id,task.reviewed),link:task.link}
    return {...await resolveMirror(where,task.space,task.base,task.heads),link:task.link}
  }
  if (task.mode==='save' && task.grant.enroll)
    task.grant=await provision(task.grant,await api(task.grant.enroll.auth,true),persist)
  const {direct,mirror,key,latest,project}=task.grant
  if (!direct || !mirror || !direct.pins?.has('OpenStudio.osmirror') ||
      (mirror.base && !direct.pins.has(mirror.base+'.osrevision')))
    throw new Pause('Missing verification record. Reopen the cloud project before syncing.')
  const where=await locationFor(direct,key,task.mode)
  if (task.mode==='advance') {
    if (!task.grant.follow || !mirror.base || mirror.pending) return {}
    // No names, page identifiers, or unchecked network bytes on the splash screen.
    const result=await successorFrom(where,mirror.space,mirror.base,{project},(checked,total)=>{
      self.postMessage({verifiedParts:{checked,total}})
    })
    return result?{...result,link:direct}:{}
  }
  if (!task.snapshot && (!mirror.base || latest!==task.revision || mirror.pending))
    throw new Pause('Local edits waiting. Open Studio to retry.')
  const previous=direct.pins.size
  const checkpoint=checkpointLink(direct,mirror.base)
  let base=mirror
  // Avoid flashing progress on fast saves or posting a message per file.
  // Reused parts also count, but only after their bytes have been verified.
  let lastReport=performance.now(),reported=false
  const verified=(checked:number,total:number)=>{
    const now=performance.now()
    if(now-lastReport<3000 && !(reported && checked===total))return
    // Headless jobs already ignore activity and must never treat progress
    // as a request to persist a grant.
    self.postMessage({activity:true,verifiedParts:{checked,total}})
    lastReport=now
    reported=true
  }
  let index=task.snapshot ? await saveMirror(where,mirror,task.snapshot,task.revision,latest,
    async (value,revision)=>{
      base=value
      // Only the verified manifest + pages checkpoint carries a revision.
      // Reservations, index scans and history cleanup are never uploads.
      const link=checkpoint(value.base)
      if (revision!==undefined && value.base && !value.pending)
        await persist({direct:link,mirror:value,latest:revision,hold:undefined,uploaded:{base:value.base,revision,at:Date.now()}})
      else await commit(link,value,revision)
    },undefined,verified,task.scheduled?'scheduled':'interactive') : await listMirror(where)
  const retired=base.base && where.directory.managed?.history.parents.has(base.base)
  if (index.space!==mirror.space || index.project!==project || !retired && !index.rows.some(r=>r.id===base.base))
    throw new Pause('The cloud project changed. Your local copy is safe.')
  const priorIndex=index
  index=await maintainMirror(where,base,index)
  // A successful retry of an unchanged project renews its verification,
  // never the original upload timestamp. Persist this before returning done.
  if (priorIndex!==index || !task.snapshot && (task.grant.hold?.kind==='wait' ||
      direct.pins.size!==previous || where.directory.revalidated))
    await persist({direct:checkpoint(base.base),mirror:base,latest:task.snapshot ? task.revision : latest,
      ...(task.grant.hold?.kind==='wait'?{hold:undefined}:{})})
  return {done:true,index}
}
self.onmessage=event=>{
  void run(event.data).then(value=>self.postMessage(value)).catch(error=>{
    const blocked=error instanceof Pause || error instanceof MirrorFull || error instanceof ReviewChanged
    self.postMessage({blocked,reconnect:error instanceof Reconnect,
      providerRetry:error instanceof Retry, delay:error instanceof Retry?error.delayMs:60000,
      error:blocked || error instanceof Retry ? error.message :
        error?.name==='OperationError'?'Incorrect recovery code or damaged project.':
        error?.name==='QuotaExceededError'?'Local storage full. Free space before syncing.':
        'Unable to verify cloud data. Check the recovery code, connection and storage.'})
  })
}
